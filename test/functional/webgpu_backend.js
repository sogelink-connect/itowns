import assert from 'assert';

const URL = 'test/functional/pages/webgpu_smoke.html';

const backendInfo = () => page.evaluate(() => ({
    initialized: view.mainLoop.gfxEngine.initialized,
    webgpu: view.renderer.backend.isWebGPUBackend === true,
    webgl: view.renderer.backend.isWebGLBackend === true,
}));

describe('webgpu_backend', function _() {
    const title = this.fullTitle();

    before(async () => {
        await enableGLForTest();
    });

    after(async () => {
        disableGLForTest();
    });

    it('renders with the WebGL 2 backend when WebGPU is unavailable', async () => {
        assert.ok(await loadExample(URL, `${title}_webgl2`, { forceWebGL: true }));
        const info = await backendInfo();
        assert.deepEqual(info, { initialized: true, webgpu: false, webgl: true });
    });

    it('renders with the WebGPU backend when available', async function () {
        assert.ok(await loadExample(URL, `${title}_webgpu`));
        const hasAdapter = await page.evaluate(async () => Boolean(navigator.gpu && await navigator.gpu.requestAdapter()));
        if (!hasAdapter) {
            this.skip();
        }
        const info = await backendInfo();
        assert.deepEqual(info, { initialized: true, webgpu: true, webgl: false });
    });
});
