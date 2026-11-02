import assert from 'assert';
import { createRenderer, getBackendName } from 'Renderer/RendererFactory';

describe('RendererFactory', function () {
    it('creates an uninitialized WebGPURenderer with iTowns defaults', function () {
        const renderer = createRenderer();
        assert.ok(renderer.isWebGPURenderer);
        assert.equal(renderer.initialized, false);
        assert.equal(renderer.logarithmicDepthBuffer, true);
        assert.equal(renderer.alpha, true);
        // antialias enables MSAA, which defaults to 4 samples.
        assert.equal(renderer.samples, 4);
        assert.ok(renderer.domElement);
    });

    it('honours explicit options', function () {
        const renderer = createRenderer({ logarithmicDepthBuffer: false, alpha: false, antialias: false });
        assert.equal(renderer.logarithmicDepthBuffer, false);
        assert.equal(renderer.samples, 0);
        assert.equal(renderer.alpha, false);
    });

    it('uses the WebGL2 backend when forceWebGL is set', function () {
        const renderer = createRenderer({ forceWebGL: true });
        assert.equal(renderer.backend.isWebGLBackend, true);
    });

    it('names the backend only once initialized', function () {
        assert.equal(getBackendName({ initialized: false, backend: { isWebGPUBackend: true } }), 'uninitialized');
        assert.equal(getBackendName({ initialized: true, backend: { isWebGPUBackend: true } }), 'webgpu');
        assert.equal(getBackendName({ initialized: true, backend: { isWebGLBackend: true } }), 'webgl2');
    });
});
