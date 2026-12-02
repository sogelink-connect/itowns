import {
    AlwaysDepth,
    type Camera,
    type Scene,
    type TextureDataType,
    Color,
    DepthTexture,
    FloatType,
    HalfFloatType,
    NearestFilter,
    Vector2,
} from 'three';
import {
    NodeMaterial,
    QuadMesh,
    RenderTarget,
    type Renderer,
} from 'three/webgpu';
import { screenUV, texture, uniform, vec4 } from 'three/tsl';
import { generateKernel } from 'Renderer/Nodes/postprocessing/edl';
import { hqNormalize } from 'Renderer/Nodes/postprocessing/hqSplats';
import {
    createHQSplatMaterials,
    syncHQSplatMaterial,
    setPointCloudLayerMaterial,
    type HQSplatMaterials,
} from './HQSplatsMaterials';
import type { EDLPass } from './EDLPass';
import type { PointCloudLayerLike } from '../PointCloudRenderer';

const BLACK = new Color(0, 0, 0);

interface BackendLike {
    isWebGPUBackend?: boolean;
    extensions?: { has(name: string): boolean; get(name: string): unknown };
}

/**
 * Whether additive blending into 32-bit float render targets is supported.
 * @param renderer - The renderer.
 * @returns `true` when `FloatType` targets can be blended into.
 */
export function supportsFloatBlending(renderer: Renderer): boolean {
    const backend = renderer.backend as unknown as BackendLike;
    if (backend.isWebGPUBackend) {
        return Boolean(renderer.hasFeature('float32-blendable'));
    }
    const extensions = backend.extensions;
    return Boolean(extensions?.has('EXT_color_buffer_float') && extensions.has('EXT_float_blend'));
}

function supportsHalfFloatTargets(renderer: Renderer): boolean {
    const backend = renderer.backend as unknown as BackendLike;
    if (backend.isWebGPUBackend) {
        return true;
    }
    const extensions = backend.extensions;
    return Boolean(extensions?.has('EXT_color_buffer_float') || extensions?.has('EXT_color_buffer_half_float'));
}

/**
 * Potree/Schuetz's "High-Quality Splats" pass for octree-based
 * (`PNTS_SIZE_MODE.ADAPTIVE`) point clouds: a depth pre-pass with inflated
 * splats, an additive weighted attribute pass, then a normalization,
 * optionally shaded with the eye-dome lighting of the companion `EDLPass`.
 */
class HQSplatsPass {
    enabled = false;

    private _edlPass: EDLPass;
    private _target: RenderTarget;
    private _supported: boolean | undefined;
    private _materialCache = new WeakMap<object, HQSplatMaterials>();
    private _savedClearColor = new Color() as Parameters<Renderer['getClearColor']>[0];

    private _depthCopyMaterial: NodeMaterial;
    private _depthCopy: QuadMesh;
    private _normalizeMaterial: NodeMaterial;
    private _normalize: QuadMesh;

    private _strength = uniform(0.7);
    private _kernelRadius = uniform(1.5);
    private _edlEnabled = uniform(0);
    private _resolution = uniform(new Vector2());
    private _cameraNear = uniform(0.1);
    private _cameraFar = uniform(1000);
    private _perspective = uniform(1);
    private _reversedDepth = uniform(0);
    private _sceneColor = texture();
    private _sceneDepth = texture(new DepthTexture(1, 1), screenUV);

    constructor(edlPass: EDLPass, width = 256, height = 256, kernelSize = 8) {
        this._edlPass = edlPass;
        this._target = new RenderTarget(width, height, {
            type: HalfFloatType,
            minFilter: NearestFilter,
            magFilter: NearestFilter,
        });
        this._target.depthTexture = new DepthTexture(width, height);
        this._resolution.value.set(width, height);

        this._depthCopyMaterial = new NodeMaterial();
        this._depthCopyMaterial.name = 'HQSplatsDepthCopy';
        this._depthCopyMaterial.fragmentNode = vec4(0);
        this._depthCopyMaterial.depthNode = this._sceneDepth.x;
        this._depthCopyMaterial.colorWrite = false;
        this._depthCopyMaterial.depthTest = true;
        this._depthCopyMaterial.depthFunc = AlwaysDepth;
        this._depthCopyMaterial.depthWrite = true;
        this._depthCopy = new QuadMesh(this._depthCopyMaterial);

        const { colorNode, depthNode } = hqNormalize({
            depth: texture(this._target.depthTexture),
            weighted: texture(this._target.texture),
            sceneColor: this._sceneColor,
            edlEnabled: this._edlEnabled,
            resolution: this._resolution,
            cameraNear: this._cameraNear,
            cameraFar: this._cameraFar,
            perspective: this._perspective,
            reversedDepth: this._reversedDepth,
            kernelRadius: this._kernelRadius,
            strength: this._strength,
        }, generateKernel(kernelSize));

        this._normalizeMaterial = new NodeMaterial();
        this._normalizeMaterial.name = 'HQSplatsNormalize';
        this._normalizeMaterial.fragmentNode = colorNode;
        this._normalizeMaterial.depthNode = depthNode;
        this._normalizeMaterial.depthTest = false;
        this._normalizeMaterial.depthWrite = true;
        this._normalize = new QuadMesh(this._normalizeMaterial);
    }

    /**
     * The type of the weighted attribute target.
     * @returns `FloatType`, or `HalfFloatType` without float blending.
     */
    get attributeType(): TextureDataType {
        return this._target.texture.type;
    }

    /**
     * On the first call, chooses the attribute target type for `renderer`.
     * Disables the pass, with a single warning, when the renderer cannot
     * render into half-float targets.
     * @param renderer - The renderer.
     * @returns Whether the pass is still enabled.
     */
    prepare(renderer: Renderer): boolean {
        if (this._supported === undefined) {
            this._supported = supportsHalfFloatTargets(renderer);
            if (!this._supported) {
                console.warn('HQSplatsPass: float render targets are not supported, high-quality splats are disabled.');
            } else {
                const floatBlending = supportsFloatBlending(renderer);
                if (floatBlending) {
                    (renderer.backend as unknown as BackendLike).extensions?.get('EXT_float_blend');
                }
                const type = floatBlending ? FloatType : HalfFloatType;
                if (this._target.texture.type !== type) {
                    this._target.texture.type = type;
                    this._target.dispose();
                }
            }
        }
        if (!this._supported) {
            this.enabled = false;
        }
        return this.enabled;
    }

    /**
     * @param width - Width in physical pixels.
     * @param height - Height in physical pixels.
     */
    setSize(width: number, height: number) {
        this._target.setSize(width, height);
        this._resolution.value.set(width, height);
    }

    private _materials(layer: PointCloudLayerLike): HQSplatMaterials {
        let materials = this._materialCache.get(layer);
        if (!materials) {
            materials = createHQSplatMaterials();
            this._materialCache.set(layer, materials);
        }
        return materials;
    }

    /**
     * Renders the visible objects of `scene` (the point clouds) as
     * high-quality splats, composited over `sceneTarget`, into `output`.
     * @param renderer - The renderer.
     * @param scene - The scene, with only the point clouds visible.
     * @param camera - The camera.
     * @param layers - The point cloud layers.
     * @param sceneTarget - The scene rendered without point clouds.
     * @param output - The destination, `null` for the canvas.
     */
    render(renderer: Renderer, scene: Scene, camera: Camera, layers: PointCloudLayerLike[],
        sceneTarget: RenderTarget, output: RenderTarget | null) {
        if (!this.prepare(renderer)) {
            return;
        }

        renderer.getClearColor(this._savedClearColor);
        const savedClearAlpha = renderer.getClearAlpha();
        try {
            layers.forEach((layer) => {
                const { depthMaterial } = this._materials(layer);
                syncHQSplatMaterial(depthMaterial, layer.material);
                setPointCloudLayerMaterial(layer, depthMaterial);
            });
            renderer.setClearColor(BLACK, 0);
            renderer.setRenderTarget(this._target);
            renderer.clear();
            this._sceneDepth.value = sceneTarget.depthTexture as DepthTexture;
            this._depthCopy.render(renderer);
            renderer.render(scene, camera);

            layers.forEach((layer) => {
                const { attributeMaterial } = this._materials(layer);
                syncHQSplatMaterial(attributeMaterial, layer.material);
                setPointCloudLayerMaterial(layer, attributeMaterial);
            });
            renderer.render(scene, camera);
        } finally {
            layers.forEach((layer) => {
                setPointCloudLayerMaterial(layer, layer.material);
            });
            renderer.setClearColor(this._savedClearColor, savedClearAlpha);
        }

        const perspective = (camera as Camera & { isPerspectiveCamera?: boolean }).isPerspectiveCamera === true;
        const { near, far } = camera as Camera & { near: number; far: number };
        this._cameraNear.value = near;
        this._cameraFar.value = far;
        this._perspective.value = perspective ? 1 : 0;
        this._reversedDepth.value = camera.reversedDepth ? 1 : 0;
        this._edlEnabled.value = this._edlPass.enabled ? 1 : 0;
        this._strength.value = this._edlPass.strength;
        this._kernelRadius.value = this._edlPass.kernelRadius;
        this._sceneColor.value = sceneTarget.texture;

        renderer.setRenderTarget(output);
        this._normalize.render(renderer);
    }

    dispose() {
        this._target.dispose();
        this._depthCopyMaterial.dispose();
        this._normalizeMaterial.dispose();
    }
}

export { HQSplatsPass };
