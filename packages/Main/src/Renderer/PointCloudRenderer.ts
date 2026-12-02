import {
    type Camera,
    type Group,
    type Object3D,
    type Scene,
    DepthTexture,
    HalfFloatType,
    Vector2,
} from 'three';
import { RenderTarget, type Renderer } from 'three/webgpu';
import type { View, Layer } from 'Main';
import type PointsMaterial from './PointsMaterial';
import { EDLPass } from './Postprocessing/EDLPass';
import { HQSplatsPass } from './Postprocessing/HQSplatsPass';

export interface PointCloudLayerLike {
    object3d: Object3D;
    group: Group;
    material: PointsMaterial;
}

type GeometryLayer = Layer & { object3d: Object3D; isPointCloudLayer?: boolean };

const _physicalSize = new Vector2();

/**
 * Renders the scene with the point cloud post-processing passes: eye-dome
 * lighting and high-quality splats.
 */
class PointCloudRenderer {
    private _renderer: Renderer;
    private _sceneTarget: RenderTarget;
    private _edlPass: EDLPass;
    private _hqSplatsPass: HQSplatsPass;

    /**
     * @param renderer - The renderer.
     * @param width - Width in CSS pixels.
     * @param height - Height in CSS pixels.
     */
    constructor(renderer: Renderer, width: number, height: number) {
        this._renderer = renderer;
        const { x, y } = this._physicalSize(width, height);
        this._sceneTarget = new RenderTarget(x, y, { type: HalfFloatType });
        this._sceneTarget.depthTexture = new DepthTexture(x, y);
        this._edlPass = new EDLPass(x, y);
        this._hqSplatsPass = new HQSplatsPass(this._edlPass, x, y);
    }

    get edlPass(): EDLPass {
        return this._edlPass;
    }

    get hqSplatsPass(): HQSplatsPass {
        return this._hqSplatsPass;
    }

    get enabled(): boolean {
        return this._edlPass.enabled || this._hqSplatsPass.enabled;
    }

    private _physicalSize(width: number, height: number): Vector2 {
        const pixelRatio = this._renderer.getPixelRatio();
        return _physicalSize.set(Math.floor(width * pixelRatio), Math.floor(height * pixelRatio));
    }

    /**
     * @param width - Width in CSS pixels.
     * @param height - Height in CSS pixels.
     */
    setSize(width: number, height: number) {
        const { x, y } = this._physicalSize(width, height);
        this._sceneTarget.setSize(x, y);
        this._edlPass.setSize(x, y);
        this._hqSplatsPass.setSize(x, y);
    }

    /**
     * Renders the visible geometry layers of `view`.
     * @param scene - The scene.
     * @param camera - The camera.
     * @param view - The view whose layers are rendered.
     * @param output - The destination, `null` for the canvas.
     */
    render(scene: Scene, camera: Camera, view: View, output: RenderTarget | null = null) {
        const layers = view.getLayers(l => l.isGeometryLayer && l.visible) as GeometryLayer[];
        const pointClouds = layers.filter(l => l.isPointCloudLayer) as unknown as PointCloudLayerLike[];
        const others = layers.filter(l => !l.isPointCloudLayer).map(l => l.object3d);
        this.renderLayers(scene, camera, pointClouds, others, output);
    }

    /**
     * Renders `others` into the scene target, then the point clouds with
     * the enabled passes, composited into `output`.
     * @param scene - The scene.
     * @param camera - The camera.
     * @param pointClouds - The point cloud layers.
     * @param others - The objects of the other layers.
     * @param output - The destination, `null` for the canvas.
     */
    renderLayers(scene: Scene, camera: Camera, pointClouds: PointCloudLayerLike[],
        others: Object3D[], output: RenderTarget | null) {
        const renderer = this._renderer;
        const previousTarget = renderer.getRenderTarget();
        const setVisible = (pointCloudsVisible: boolean, othersVisible: boolean) => {
            pointClouds.forEach((l) => { l.object3d.visible = pointCloudsVisible; });
            others.forEach((o) => { o.visible = othersVisible; });
        };
        try {
            setVisible(false, true);
            renderer.setRenderTarget(this._sceneTarget);
            renderer.clear();
            renderer.render(scene, camera);

            setVisible(true, false);
            if (this._hqSplatsPass.enabled && this._hqSplatsPass.prepare(renderer)) {
                this._hqSplatsPass.render(renderer, scene, camera, pointClouds, this._sceneTarget, output);
            } else {
                this._edlPass.render(renderer, scene, camera, this._sceneTarget, output,
                    this._edlPass.enabled);
            }
        } finally {
            setVisible(true, true);
            renderer.setRenderTarget(previousTarget);
        }
    }

    dispose() {
        this._sceneTarget.dispose();
        this._edlPass.dispose();
        this._hqSplatsPass.dispose();
    }
}

export default PointCloudRenderer;
