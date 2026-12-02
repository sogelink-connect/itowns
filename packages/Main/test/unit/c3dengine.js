import assert from 'assert';
import * as THREE from 'three';
import c3DEngine from 'Renderer/c3DEngine';
import Capabilities from 'Core/System/Capabilities';
import PointCloudRenderer from 'Renderer/PointCloudRenderer';
import { packDepthToRGBAValues } from 'Renderer/Nodes/common/depthPacking';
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
        assert.ok(engine.pointCloudRenderer instanceof PointCloudRenderer);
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

    it('renderView n\'utilise PointCloudRenderer que si EDL ou HQ est actif', function () {
        const renderer = new Renderer();
        const calls = [];
        renderer.render = (scene, camera) => calls.push(['renderer', scene, camera]);
        const engine = new c3DEngine(renderer);
        engine.pointCloudRenderer.render = (...args) => calls.push(['pointCloudRenderer', ...args]);
        const view = { scene: {}, camera3D: {} };

        engine.renderView(view);
        engine.pointCloudRenderer.edlPass.enabled = true;
        engine.renderView(view);
        engine.pointCloudRenderer.edlPass.enabled = false;
        engine.pointCloudRenderer.hqSplatsPass.enabled = true;
        engine.renderView(view);
        view._camXR = {};
        engine.renderView(view);

        assert.deepEqual(calls, [
            ['renderer', view.scene, view.camera3D],
            ['pointCloudRenderer', view.scene, view.camera3D, view],
            ['pointCloudRenderer', view.scene, view.camera3D, view],
            ['renderer', view.scene, view._camXR],
        ]);
    });

    it('restaure la fonction render object précédente au dispose', function () {
        const renderer = new Renderer();
        const previous = () => {};
        let current = previous;
        renderer.setRenderObjectFunction = (f) => { current = f; };
        renderer.getRenderObjectFunction = () => current;
        const engine = new c3DEngine(renderer);
        assert.notEqual(renderer.getRenderObjectFunction(), previous);
        engine.dispose();
        assert.equal(renderer.getRenderObjectFunction(), previous);
    });

    it('redimensionne et libère PointCloudRenderer', function () {
        const engine = new c3DEngine(new Renderer());
        const calls = [];
        engine.pointCloudRenderer.setSize = (w, h) => calls.push(['setSize', w, h]);
        engine.pointCloudRenderer.dispose = () => calls.push(['dispose']);
        engine.onWindowResize(30, 20);
        engine.dispose();
        assert.deepEqual(calls, [['setSize', 30, 20], ['dispose']]);
    });

    const toBytes = v => packDepthToRGBAValues(v).map(c => Math.round(c * 255));

    it('decodes three r182 logarithmic depth to the view distance', function () {
        const engine = new c3DEngine(new Renderer());
        engine.renderer.logarithmicDepthBuffer = true;
        const camera = new THREE.PerspectiveCamera(30, 1, 10, 1e7);
        const distance = 1234.5;
        const logDepth = Math.log2(distance / camera.near) / Math.log2(camera.far / camera.near);
        const decoded = engine.depthBufferRGBAValueToOrthoZ(toBytes(logDepth), camera);
        assert.ok(Math.abs(decoded - distance) / distance < 1e-3, `${decoded}`);
    });

    it('decodes non-logarithmic depth to NDC z for the camera coordinate system', function () {
        const engine = new c3DEngine(new Renderer());
        engine.renderer.logarithmicDepthBuffer = false;
        const camera = new THREE.PerspectiveCamera(30, 1, 1, 1000);
        camera.coordinateSystem = THREE.WebGLCoordinateSystem;
        assert.ok(Math.abs(engine.depthBufferRGBAValueToOrthoZ(toBytes(0.25), camera) + 0.5) < 1e-4);
        camera.coordinateSystem = THREE.WebGPUCoordinateSystem;
        assert.ok(Math.abs(engine.depthBufferRGBAValueToOrthoZ(toBytes(0.25), camera) - 0.25) < 1e-4);
    });

    it('renderViewToBuffer issues the render and the read synchronously', async function () {
        const engine = new c3DEngine(new Renderer());
        const calls = [];
        engine.renderer.render = () => calls.push('render');
        const read = engine.renderer.readRenderTargetPixelsAsync.bind(engine.renderer);
        engine.renderer.readRenderTargetPixelsAsync = (...args) => { calls.push(['read', ...args.slice(1)]); return read(...args); };
        const view = { scene: new THREE.Scene(), camera: { camera3D: new THREE.PerspectiveCamera() } };
        const pending = engine.renderViewToBuffer(view, { x: 2, y: 3, width: 4, height: 5 });
        assert.deepEqual(calls, ['render', ['read', 2, engine.height - 8, 4, 5]]);
        const buffer = await pending;
        assert.equal(buffer.length, 4 * 4 * 5);
    });

    it('renderViewToBuffer clips the zone to the canvas and zero-fills the rest', async function () {
        const engine = new c3DEngine(new Renderer());
        const reads = [];
        engine.renderer.readRenderTargetPixelsAsync = (target, x, y, width, height) => {
            reads.push([x, y, width, height]);
            return Promise.resolve(new Uint8Array(4 * width * height).fill(255));
        };
        const view = { scene: new THREE.Scene(), camera: { camera3D: new THREE.PerspectiveCamera() } };
        const buffer = await engine.renderViewToBuffer(view, { x: -2, y: -2, width: 5, height: 5 });
        assert.deepEqual(reads, [[0, engine.height - 3, 3, 3]]);
        assert.equal(buffer.length, 4 * 5 * 5);
        for (let row = 0; row < 5; row++) {
            for (let col = 0; col < 5; col++) {
                const expected = row <= 2 && col >= 2 ? 255 : 0;
                assert.equal(buffer[(row * 5 + col) * 4], expected, `pixel (${col}, ${row})`);
            }
        }

        const outside = await engine.renderViewToBuffer(view, { x: engine.width, y: 0, width: 2, height: 2 });
        assert.equal(reads.length, 1);
        assert.deepEqual(Array.from(outside), new Array(16).fill(0));
    });

    it('renderViewToBuffer floors fractional view coordinates', async function () {
        const engine = new c3DEngine(new Renderer());
        const reads = [];
        engine.renderer.readRenderTargetPixelsAsync = (target, x, y, width, height) => {
            reads.push([x, y, width, height]);
            return Promise.resolve(new Uint8Array(4 * width * height));
        };
        const view = { scene: new THREE.Scene(), camera: { camera3D: new THREE.PerspectiveCamera() } };
        const buffer = await engine.renderViewToBuffer(view, { x: 2.6, y: 3.4, width: 4, height: 5 });
        assert.deepEqual(reads, [[2, engine.height - 8, 4, 5]]);
        assert.equal(buffer.length, 4 * 4 * 5);
    });
});
