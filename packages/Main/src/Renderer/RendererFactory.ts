import './GPUShaderStageShim';
import { WebGPURenderer } from 'three/webgpu';

export interface RendererOptions {
    antialias?: boolean;
    alpha?: boolean;
    logarithmicDepthBuffer?: boolean;
    /** Use the WebGL 2 backend even if WebGPU is available. */
    forceWebGL?: boolean;
}

export type BackendName = 'webgpu' | 'webgl2' | 'uninitialized';

/**
 * Creates the renderer used by iTowns. The returned renderer is not
 * initialized: `await renderer.init()` selects the WebGPU backend, or falls
 * back to WebGL 2 when WebGPU is unavailable.
 *
 * On browsers without WebGPU, `three/webgpu` throws at evaluation unless
 * `GPUShaderStage` is defined first: ESM consumers of `dist/itowns.js` must
 * load `dist/itowns_shim.js` as a classic script before `three/webgpu`.
 *
 * @param options - Renderer options; unset values use iTowns defaults.
 * @returns The uninitialized renderer, bound to a new canvas.
 */
export function createRenderer(options: RendererOptions = {}): WebGPURenderer {
    return new WebGPURenderer({
        canvas: document.createElement('canvas'),
        antialias: options.antialias ?? true,
        alpha: options.alpha ?? true,
        logarithmicDepthBuffer: options.logarithmicDepthBuffer ?? true,
        forceWebGL: options.forceWebGL ?? false,
    });
}

export function getBackendName(renderer: {
    initialized: boolean;
    backend: { isWebGPUBackend?: boolean; isWebGLBackend?: boolean };
}): BackendName {
    if (!renderer.initialized) {
        return 'uninitialized';
    }
    return renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2';
}
