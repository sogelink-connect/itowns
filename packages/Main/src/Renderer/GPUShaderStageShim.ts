/**
 * three/webgpu reads `self.GPUShaderStage` flags at module evaluation. In
 * environments without WebGPU this global is missing, which would throw
 * before the WebGL 2 fallback can be selected. This module must therefore be
 * evaluated before any module importing three/webgpu.
 */

interface GPUShaderStageFlags {
    readonly VERTEX: number;
    readonly FRAGMENT: number;
    readonly COMPUTE: number;
}

interface ShimTarget {
    GPUShaderStage?: GPUShaderStageFlags;
}

/**
 * Defines `GPUShaderStage` (with the WebGPU spec values) on `target` if it is
 * not already defined. A native implementation is never overwritten.
 *
 * @param target - The global-like object to patch.
 */
export function installGPUShaderStageShim(target: ShimTarget): void {
    if (target.GPUShaderStage === undefined) {
        target.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
    }
}

installGPUShaderStageShim(globalThis as ShimTarget);
