import assert from 'assert';
import c3DEngine from 'Renderer/c3DEngine';
import Capabilities from 'Core/System/Capabilities';
import Renderer from './bootstrap';

describe('c3DEngine', function () {
    after(function () {
        Capabilities.updateCapabilities(new Renderer());
    });

    it('is ready synchronously with an initialized renderer', async function () {
        const engine = new c3DEngine(new Renderer());
        assert.equal(engine.initialized, true);
        await engine.ready;
        assert.equal(engine.composer, null);
        assert.equal(engine.pointCloudRenderer, null);
    });

    it('waits for renderer.init() before reading capabilities', async function () {
        const renderer = new Renderer();
        renderer.initialized = false;
        let resolveInit;
        renderer.init = () => new Promise((resolve) => { resolveInit = resolve; });
        renderer.context.getParameter = () => 24;

        const engine = new c3DEngine(renderer);
        assert.equal(engine.initialized, false);

        resolveInit(renderer);
        await engine.ready;
        assert.equal(engine.initialized, true);
        assert.equal(Capabilities.getMaxTextureUnitsCount(), 24);
    });

    it('disposes the renderer only once init() resolves when disposed before', async function () {
        Capabilities.updateCapabilities(new Renderer());
        const renderer = new Renderer();
        renderer.initialized = false;
        let resolveInit;
        renderer.init = () => new Promise((resolve) => { resolveInit = resolve; });
        renderer.context.getParameter = () => 24;
        let disposeCalls = 0;
        renderer.dispose = () => { disposeCalls++; };

        const engine = new c3DEngine(renderer);
        engine._shouldDisposeRenderer = true;
        engine.dispose();
        assert.equal(engine.disposed, true);
        assert.equal(disposeCalls, 0);

        renderer.initialized = true;
        resolveInit(renderer);
        await engine.ready;
        await Promise.resolve();
        assert.equal(disposeCalls, 1);
        assert.equal(engine.initialized, false);
        assert.equal(Capabilities.getMaxTextureUnitsCount(), 16);
    });

    it('rejects ready when renderer.init() fails', async function () {
        const renderer = new Renderer();
        renderer.initialized = false;
        renderer.init = () => Promise.reject(new Error('no GPU'));

        const engine = new c3DEngine(renderer);
        await assert.rejects(engine.ready, /no GPU/);
        assert.equal(engine.initialized, false);
    });

    it('refuses a renderer that is not a WebGPURenderer', function () {
        const renderer = new Renderer();
        renderer.isWebGPURenderer = false;
        assert.throws(() => new c3DEngine(renderer), /WebGPURenderer/);
    });

    it('renders the scene directly with the renderer', function () {
        const renderer = new Renderer();
        const calls = [];
        renderer.render = (scene, camera) => calls.push([scene, camera]);
        const engine = new c3DEngine(renderer);
        const view = { scene: {}, camera3D: {} };
        engine.renderView(view);
        assert.deepEqual(calls, [[view.scene, view.camera3D]]);
    });
});
