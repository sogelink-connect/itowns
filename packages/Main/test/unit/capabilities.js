import assert from 'assert';
import Capabilities from 'Core/System/Capabilities';
import { getMaxColorSamplerUnitsCount } from 'Renderer/LayeredMaterial';
import Renderer from './bootstrap';

const GL_MAX_TEXTURE_IMAGE_UNITS = 0x8872;
const GL_MAX_TEXTURE_SIZE = 0x0D33;

describe('Capabilities', function () {
    after(function () {
        Capabilities.updateCapabilities(new Renderer());
    });

    it('defaults to the minimums guaranteed by WebGPU and WebGL 2', async function () {
        // A fresh module instance: the shared one may already have been updated.
        const url = new URL('../../src/Core/System/Capabilities.js?defaults', import.meta.url);
        const { default: fresh } = await import(url.href);
        assert.equal(fresh.getMaxTextureUnitsCount(), 16);
        assert.equal(fresh.getMaxTextureSize(), 2048);
        assert.equal(fresh.isFloatTextureLinearFilteringSupported(), false);
    });

    it('reads limits from the WebGL 2 backend', function () {
        const renderer = {
            logarithmicDepthBuffer: true,
            backend: {
                isWebGLBackend: true,
                gl: {
                    MAX_TEXTURE_IMAGE_UNITS: GL_MAX_TEXTURE_IMAGE_UNITS,
                    MAX_TEXTURE_SIZE: GL_MAX_TEXTURE_SIZE,
                    getParameter: p => (p === GL_MAX_TEXTURE_IMAGE_UNITS ? 42 : 8192),
                },
                extensions: { has: name => name === 'OES_texture_float_linear' },
            },
        };
        Capabilities.updateCapabilities(renderer);
        assert.equal(Capabilities.getMaxTextureUnitsCount(), 42);
        assert.equal(getMaxColorSamplerUnitsCount(), 41);
        assert.equal(Capabilities.getMaxTextureSize(), 8192);
        assert.equal(Capabilities.isFloatTextureLinearFilteringSupported(), true);
        assert.equal(Capabilities.isLogDepthBufferSupported(), true);
    });

    it('reads limits from the WebGPU backend', function () {
        const renderer = {
            logarithmicDepthBuffer: false,
            backend: {
                isWebGPUBackend: true,
                device: {
                    limits: {
                        maxSampledTexturesPerShaderStage: 16,
                        maxSamplersPerShaderStage: 12,
                        maxTextureDimension2D: 16384,
                    },
                    features: new Set(),
                },
            },
        };
        Capabilities.updateCapabilities(renderer);
        assert.equal(Capabilities.getMaxTextureUnitsCount(), 12);
        assert.equal(Capabilities.getMaxTextureSize(), 16384);
        assert.equal(Capabilities.isFloatTextureLinearFilteringSupported(), false);
        assert.equal(Capabilities.isLogDepthBufferSupported(), false);
    });

    it('detects float32-filterable on WebGPU', function () {
        const renderer = {
            backend: {
                isWebGPUBackend: true,
                device: {
                    limits: { maxSampledTexturesPerShaderStage: 16, maxSamplersPerShaderStage: 16, maxTextureDimension2D: 8192 },
                    features: new Set(['float32-filterable']),
                },
            },
        };
        Capabilities.updateCapabilities(renderer);
        assert.equal(Capabilities.isFloatTextureLinearFilteringSupported(), true);
    });

    it('throws when the renderer backend is unknown', function () {
        assert.throws(() => Capabilities.updateCapabilities({ backend: {} }), /WebGPURenderer/);
    });
});
