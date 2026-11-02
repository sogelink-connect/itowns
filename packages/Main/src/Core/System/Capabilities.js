// default values
let logDepthBufferSupported = false;
let maxTexturesUnits = 8;
let maxTextureSize = 4096;
let floatTextureLinearFilteringSupported = true;

export default {
    isLogDepthBufferSupported() {
        return logDepthBufferSupported;
    },
    getMaxTextureUnitsCount() {
        return maxTexturesUnits;
    },
    getMaxTextureSize() {
        return maxTextureSize;
    },
    isFloatTextureLinearFilteringSupported() {
        return floatTextureLinearFilteringSupported;
    },
    /**
     * Reads the GPU limits of an initialized WebGPURenderer.
     * @param {import('three/webgpu').WebGPURenderer} renderer - must be initialized
     * (`await renderer.init()`), since the backend may fall back from WebGPU to WebGL 2.
     */
    updateCapabilities(renderer) {
        const backend = renderer.backend;
        if (backend.isWebGPUBackend) {
            const { limits, features } = backend.device;
            maxTexturesUnits = Math.min(limits.maxSampledTexturesPerShaderStage, limits.maxSamplersPerShaderStage);
            maxTextureSize = limits.maxTextureDimension2D;
            floatTextureLinearFilteringSupported = features.has('float32-filterable');
        } else if (backend.isWebGLBackend) {
            const gl = backend.gl;
            maxTexturesUnits = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS);
            maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
            floatTextureLinearFilteringSupported = backend.extensions.has('OES_texture_float_linear');
        } else {
            throw new Error('GPU capabilities require an initialized WebGPURenderer (three/webgpu).');
        }
        logDepthBufferSupported = renderer.logarithmicDepthBuffer === true;
    },
};
