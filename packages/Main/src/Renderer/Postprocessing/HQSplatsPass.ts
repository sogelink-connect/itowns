import type { Camera, Scene } from 'three';
import type { RenderTarget, Renderer } from 'three/webgpu';
import type { EDLPass } from './EDLPass';
import type { PointCloudLayerLike } from '../PointCloudRenderer';

/**
 * Potree/Schuetz's "High-Quality Splats" pass for octree-based
 * (`PNTS_SIZE_MODE.ADAPTIVE`) point clouds. Not rendered yet.
 */
class HQSplatsPass {
    enabled = false;

    // eslint-disable-next-line @typescript-eslint/no-unused-vars, @typescript-eslint/no-useless-constructor, @typescript-eslint/no-empty-function
    constructor(edlPass: EDLPass, width = 256, height = 256, kernelSize = 8) {}

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    setSize(width: number, height: number) {}

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    render(renderer: Renderer, scene: Scene, camera: Camera, layers: PointCloudLayerLike[],
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        sceneTarget: RenderTarget, output: RenderTarget | null) {}

    dispose() {}
}

export { HQSplatsPass };
