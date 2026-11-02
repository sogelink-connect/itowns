import * as THREE from 'three';
import { MAIN_LOOP_EVENTS, RENDERING_PAUSED } from 'Core/MainLoop';
import assert from 'assert';
import View from 'Core/View';
import ColorLayer from 'Layer/ColorLayer';
import GlobeLayer from 'Core/Prefab/Globe/GlobeLayer';
import GeometryLayer from 'Layer/GeometryLayer';
import FileSource from 'Source/FileSource';
import ColorLayersOrdering from 'Renderer/ColorLayersOrdering';
import { CAMERA_TYPE } from 'Renderer/Camera';
import Renderer from './bootstrap';

describe('Viewer', function () {
    let renderer;
    let viewer;
    let globelayer;
    let source;
    let colorLayer;
    let colorLayer2;

    before(function () {
        renderer = new Renderer();

        globelayer = new GlobeLayer('globe', new THREE.Group());
        source = new FileSource({
            features: { crs: 'EPSG:4326' },
            crs: 'EPSG:4326',
        });

        colorLayer = new ColorLayer('l0', { source, addLabelLayer: true, crs: 'EPSG:4326' });
        colorLayer2 = new ColorLayer('l1', { source });
    });

    beforeEach('reset viewer', function () {
        // globelayer.level0Nodes = [new THREE.Object3D()];
        globelayer.attachedLayers = [];
        viewer = new View('EPSG:4326', renderer.domElement, {
            renderer,
        });
    });

    it('should instance viewer', () => {
        assert.ok(viewer);
    });

    it('should add globe layer', () => {
        viewer.addLayer(globelayer);
        const layers = viewer.getLayers();
        assert.equal(layers.length, 1);
    });

    it('should remove globe layer', () => {
        viewer.addLayer(globelayer);
        assert.ok(viewer.getLayerById(globelayer.id));
        viewer.removeLayer(globelayer.id);
        const layers = viewer.getLayers();
        assert.equal(layers.length, 0);
    });

    it('should add color layer', () => {
        viewer.addLayer(globelayer);
        viewer.addLayer(colorLayer, globelayer);
        const layer = colorLayer.parent;
        assert.equal(globelayer.id, layer.id);
        assert.equal(globelayer.attachedLayers.length, 1);
    });

    it('should call pick Object function', async () => {
        viewer.addLayer(globelayer);
        viewer.tileLayer = globelayer;
        const picked = await viewer.pickObjectsAt({ x: 10, y: 10 }, 4);
        assert.equal(picked.length, 0);
        const pickedFrom = await viewer.getPickingPositionFromDepth({ x: 10, y: 10 });
        assert.ok(pickedFrom.isVector3);
    });

    it('pickObjectsAt keeps results pushed into the target by a layer returning nothing', async () => {
        const layer = new GeometryLayer('custom', new THREE.Group(), { source: false });
        layer.ready = true;
        layer.pickObjectsAt = (view, coords, radius, target) => { target.push({ layer }); };
        viewer.addLayer(layer);
        const picked = await viewer.pickObjectsAt({ x: 10, y: 10 }, 0, layer);
        assert.deepEqual(picked, [{ layer }]);
    });

    it('should update sources viewer and notify change', () => {
        global.requestAnimationFrame = step => step(0);
        let wasRedraw = false;

        viewer.addFrameRequester(
            MAIN_LOOP_EVENTS.BEFORE_RENDER,
            () => {
                wasRedraw = true;
            },
        );
        viewer.addLayer(globelayer);
        viewer.notifyChange(globelayer, true);
        assert.equal(wasRedraw, true);

        wasRedraw = false;
        viewer.notifyChange(globelayer, false);
        assert.equal(wasRedraw, false);

        global.requestAnimationFrame = () => {};
    });

    it('ColorLayersOrdering', (done) => {
        viewer.addLayer(globelayer).then(() => {
            viewer.tileLayer = globelayer;
            viewer.addLayer(colorLayer, globelayer).then(() => {
                viewer.addLayer(colorLayer2, globelayer).then(() => {
                    ColorLayersOrdering.moveLayerUp(viewer, colorLayer.id);
                    assert.equal(colorLayer.sequence, 1);
                    ColorLayersOrdering.moveLayerDown(viewer, colorLayer.id);
                    assert.equal(colorLayer.sequence, 0);
                    ColorLayersOrdering.moveLayerToIndex(viewer, colorLayer.id, 1);
                    assert.equal(colorLayer.sequence, 1);
                    done();
                });
            });
        });
    });

    it('resize', () => {
        const width = 100;
        const height = 200;
        viewer.resize(width, height);
        assert.equal(width, viewer.mainLoop.gfxEngine.width);
        assert.equal(height, viewer.mainLoop.gfxEngine.height);
        assert.equal(width, viewer.camera.width);
        assert.equal(height, viewer.camera.height);
    });

    it('read pixel with readDepthBuffer returns a pixel buffer', async () => {
        viewer.tileLayer = { level0Nodes: [] };
        const bufferPixel = await viewer.readDepthBuffer(0, 0, 1, 1);

        assert.equal(bufferPixel.length, 4);
    });

    it('readDepthBuffer restores tile layer state when the read throws', async () => {
        viewer.tileLayer = { level0Nodes: [], wireframe: true, opacity: 0.5, visible: false };
        const engine = viewer.mainLoop.gfxEngine;
        const original = engine.renderViewToBuffer;
        const error = new Error('depth read failed');
        engine.renderViewToBuffer = () => { throw error; };
        try {
            await assert.rejects(viewer.readDepthBuffer(0, 0, 1, 1), e => e === error);
        } finally {
            engine.renderViewToBuffer = original;
        }
        assert.equal(viewer.tileLayer.wireframe, true);
        assert.equal(viewer.tileLayer.opacity, 0.5);
        assert.equal(viewer.tileLayer.visible, false);
    });

    it('readDepthBuffer restores tile layer state before the read resolves', () => {
        viewer.tileLayer = { level0Nodes: [], wireframe: true, opacity: 0.5, visible: false };
        const engine = viewer.mainLoop.gfxEngine;
        const original = engine.renderViewToBuffer;
        engine.renderViewToBuffer = () => new Promise(() => {});
        try {
            viewer.readDepthBuffer(0, 0, 1, 1);
        } finally {
            engine.renderViewToBuffer = original;
        }
        assert.equal(viewer.tileLayer.wireframe, true);
        assert.equal(viewer.tileLayer.opacity, 0.5);
        assert.equal(viewer.tileLayer.visible, false);
    });

    describe('getPickingPositionFromDepth on a paused view', function () {
        let reads;
        let fail;

        beforeEach(function () {
            viewer.tileLayer = { level0Nodes: [new THREE.Object3D()], object3d: new THREE.Group() };
            viewer.mainLoop.scheduler.commandsWaitingExecutionCount = () => 0;
            reads = [];
            fail = false;
            viewer.mainLoop.gfxEngine.renderViewToBuffer = (view, zone) => {
                reads.push([zone.width, zone.height]);
                if (fail) {
                    return Promise.reject(new Error('read failed'));
                }
                return Promise.resolve(zone.buffer);
            };
        });

        // View#resize notifies a camera change, which schedules a render.
        function resizePaused(width, height) {
            viewer.resize(width, height);
            viewer.mainLoop.renderingState = RENDERING_PAUSED;
        }

        // While XR is presenting, notifyChange does not flag the depth buffer.
        function resizePausedInXR(width, height) {
            const xr = viewer.mainLoop.gfxEngine.renderer.xr;
            const isPresenting = xr.isPresenting;
            xr.isPresenting = true;
            try {
                resizePaused(width, height);
            } finally {
                xr.isPresenting = isPresenting;
            }
        }

        it('reads the full depth buffer even if no change was notified', async () => {
            resizePausedInXR(20, 10);
            await viewer.getPickingPositionFromDepth({ x: 1, y: 1 });
            assert.deepEqual(reads, [[20, 10]]);
            await viewer.getPickingPositionFromDepth({ x: 2, y: 2 });
            assert.equal(reads.length, 1);
        });

        it('reads again after a resize', async () => {
            resizePaused(20, 10);
            await viewer.getPickingPositionFromDepth({ x: 1, y: 1 });
            resizePausedInXR(30, 10);
            await viewer.getPickingPositionFromDepth({ x: 1, y: 1 });
            assert.deepEqual(reads.slice(-1), [[30, 10]]);
        });

        it('reads again after a failed read', async () => {
            resizePaused(20, 10);
            fail = true;
            await assert.rejects(viewer.getPickingPositionFromDepth({ x: 1, y: 1 }), /read failed/);
            fail = false;
            await viewer.getPickingPositionFromDepth({ x: 1, y: 1 });
            assert.equal(reads.length, 2);
        });
    });

    it('Dispose view', () => {
        viewer.addLayer(globelayer);
        assert.equal(viewer.getLayers().length, 1);
        viewer.dispose();
        assert.equal(Object.values(viewer._frameRequesters).length, 0);
        assert.equal(viewer.getLayers().length, 0);
        assert.equal(viewer._listeners, undefined);
    });
    it('Should create the correct camera from type', () => {
        const view = new View('EPSG:4326', renderer.domElement, {
            renderer,
            camera: { type: CAMERA_TYPE.ORTHOGRAPHIC },
        });
        assert.ok(view.camera3D.isOrthographicCamera);
    });
    it('should create the correct camera from specific camera', () => {
        const camera = new THREE.PerspectiveCamera(50, 0.5);
        const view = new View('', renderer.domElement, {
            renderer,
            camera: { cameraThree: camera },
        });
        assert.equal(view.camera3D, camera);
    });
});
