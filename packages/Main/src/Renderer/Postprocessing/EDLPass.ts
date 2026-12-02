import {
    type Camera,
    type Scene,
    Color,
    DepthTexture,
    HalfFloatType,
    Vector2,
} from 'three';
import {
    NodeMaterial,
    QuadMesh,
    RenderTarget,
    type Renderer,
} from 'three/webgpu';
import { texture, uniform } from 'three/tsl';
import { edlComposite, generateKernel } from 'Renderer/Nodes/postprocessing/edl';

const BLACK = new Color(0, 0, 0);

/**
 * A post-processing pass that applies Eye-Dome Lighting (EDL) to enhance
 * depth perception in point cloud rendering.
 */
class EDLPass {
    enabled = false;

    private _target: RenderTarget;
    private _material: NodeMaterial;
    private _quad: QuadMesh;
    private _savedClearColor = new Color() as Parameters<Renderer['getClearColor']>[0];

    private _strength = uniform(0.7);
    private _shade = uniform(1);
    private _kernelRadius = uniform(1.5);
    private _resolution = uniform(new Vector2());
    private _cameraNear = uniform(0.1);
    private _cameraFar = uniform(1000);
    private _perspective = uniform(1);
    private _reversedDepth = uniform(0);
    private _sceneColor = texture();
    private _sceneDepth = texture(new DepthTexture(1, 1));

    constructor(width = 256, height = 256, kernelSize = 8) {
        this._target = new RenderTarget(width, height, { type: HalfFloatType });
        this._target.depthTexture = new DepthTexture(width, height);
        this._resolution.value.set(width, height);

        const { colorNode, depthNode } = edlComposite({
            color: texture(this._target.texture),
            depth: texture(this._target.depthTexture),
            sceneColor: this._sceneColor,
            sceneDepth: this._sceneDepth,
            resolution: this._resolution,
            cameraNear: this._cameraNear,
            cameraFar: this._cameraFar,
            perspective: this._perspective,
            reversedDepth: this._reversedDepth,
            kernelRadius: this._kernelRadius,
            strength: this._strength.mul(this._shade),
        }, generateKernel(kernelSize));

        this._material = new NodeMaterial();
        this._material.name = 'EDLComposite';
        this._material.fragmentNode = colorNode;
        this._material.depthNode = depthNode;
        this._material.depthTest = false;
        this._material.depthWrite = true;
        this._quad = new QuadMesh(this._material);
    }

    get strength(): number {
        return this._strength.value;
    }

    set strength(value: number) {
        this._strength.value = value;
    }

    get kernelRadius(): number {
        return this._kernelRadius.value;
    }

    set kernelRadius(value: number) {
        this._kernelRadius.value = value;
    }

    /**
     * @param width - Width in physical pixels.
     * @param height - Height in physical pixels.
     */
    setSize(width: number, height: number) {
        this._target.setSize(width, height);
        this._resolution.value.set(width, height);
    }

    /**
     * Renders the visible objects of `scene` (the point clouds) with EDL
     * shading, composited over `sceneTarget`, into `output`.
     * @param renderer - The renderer.
     * @param scene - The scene, with only the point clouds visible.
     * @param camera - The camera.
     * @param sceneTarget - The scene rendered without point clouds.
     * @param output - The destination, `null` for the canvas.
     * @param shade - Whether to apply the EDL shading, otherwise the point
     * clouds are composited unshaded.
     */
    render(renderer: Renderer, scene: Scene, camera: Camera,
        sceneTarget: RenderTarget, output: RenderTarget | null, shade = true) {
        renderer.getClearColor(this._savedClearColor);
        const savedClearAlpha = renderer.getClearAlpha();
        try {
            renderer.setClearColor(BLACK, 0);
            renderer.setRenderTarget(this._target);
            renderer.clear();
            renderer.render(scene, camera);
        } finally {
            renderer.setClearColor(this._savedClearColor, savedClearAlpha);
        }

        const perspective = (camera as Camera & { isPerspectiveCamera?: boolean }).isPerspectiveCamera === true;
        const { near, far } = camera as Camera & { near: number; far: number };
        this._cameraNear.value = near;
        this._cameraFar.value = far;
        this._perspective.value = perspective ? 1 : 0;
        this._reversedDepth.value = camera.reversedDepth ? 1 : 0;
        this._shade.value = shade ? 1 : 0;
        this._sceneColor.value = sceneTarget.texture;
        this._sceneDepth.value = sceneTarget.depthTexture as DepthTexture;

        renderer.setRenderTarget(output);
        this._quad.render(renderer);
    }

    dispose() {
        this._target.dispose();
        this._material.dispose();
    }
}

export { EDLPass };
