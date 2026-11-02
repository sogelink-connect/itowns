import assert from 'assert';
import ColorLayer from 'Layer/ColorLayer';
import TMSSource from 'Source/TMSSource';
import { updateLayeredMaterialNodeImagery } from 'Process/LayeredMaterialNodeProcessing';
import GlobeView from 'Core/Prefab/GlobeView';
import { Coordinates } from '@itowns/geographic';
import TileMesh from 'Core/TileMesh';
import * as THREE from 'three';
import { MeshLambertNodeMaterial } from 'three/webgpu';
import Tile from 'Core/Tile/Tile';
import OBB from 'Renderer/OBB';
import RenderMode from 'Renderer/RenderMode';
import { LayeredMaterial } from 'Renderer/LayeredMaterial';
import * as sinon from 'sinon';
import Fetcher from 'Provider/Fetcher';
import Renderer from './bootstrap';

describe('material state vs layer state', function () {
    const renderer = new Renderer();
    const p = { coord: new Coordinates('EPSG:4326', -75.6114, 40.03428, 0), heading: 180, range: 4000, tilt: 22 };
    const view = new GlobeView(renderer.domElement, p, { renderer, noControls: true });

    let layer;
    let material;
    let node;
    let context;
    let stubFetcherTexture;

    before(function () {
        stubFetcherTexture = sinon.stub(Fetcher, 'texture')
            .callsFake(() => Promise.resolve(null));
        const source = new TMSSource({ crs: 'EPSG:4326', url: 'http://tms.test' });
        layer = new ColorLayer('color', {
            source,
            crs: 'EPSG:4326',
        });
        view.tileLayer.colorLayersOrder = [layer.id];
        view.addLayer(layer);

        const extent = new Tile('EPSG:4326', 3, 0, 0).toExtent('EPSG:4326');
        material = new LayeredMaterial();
        const geom = new THREE.BufferGeometry();
        geom.OBB = new OBB(new THREE.Vector3(), new THREE.Vector3(1, 1, 1));
        node = new TileMesh(geom, material, view.tileLayer, extent);
        node.parent = {};

        context = { view, scheduler: view.mainLoop.scheduler };
    });

    after(function () {
        stubFetcherTexture.restore();
    });

    it('should correctly initialize opacity & visibility', () => {
        updateLayeredMaterialNodeImagery(context, layer, node, node.parent);
        const nodeLayer = material.getTile(layer.id);
        nodeLayer.textures.push(new THREE.Texture({ width: 4, height: 4 }));
        assert.equal(nodeLayer.opacity, layer.opacity);
        assert.equal(nodeLayer.visible, layer.visible);
    });

    it('should update material opacity & visibility', () => {
        layer.opacity = 0.5;
        layer.visible = false;
        const nodeLayer = material.getTile(layer.id);
        assert.equal(nodeLayer.opacity, layer.opacity);
        assert.equal(nodeLayer.visible, layer.visible);
    });

    it('should update material uniforms', () => {
        node.material.renderTargetCache = view.tileLayer.renderTargetCache;

        layer.visible = false;
        node.material.layersNeedUpdate = true;
        node.onBeforeRender(renderer);
        assert.equal(material.getUniform('colorLayers')[0].id, undefined);

        layer.visible = true;
        node.material.layersNeedUpdate = true;
        node.onBeforeRender(renderer);
        assert.equal(material.getUniform('colorLayers')[0].id, layer.id);
        assert.equal(material.getUniform('colorLayers')[0].opacity, layer.opacity);
        assert.equal(material._n.colorB[0].x, layer.opacity);
    });

    it('composes color textures into an array render target', () => {
        node.material.renderTargetCache = view.tileLayer.renderTargetCache;
        layer.visible = true;
        node.material.layersNeedUpdate = true;
        node.onBeforeRender(renderer);
        const textures = material.getUniform('colorTextures');
        assert.ok(textures);
        assert.equal(textures.isArrayTexture, true);
        assert.equal(textures.isDataArrayTexture, undefined);
        assert.equal(material._n.colorTextureCount, 1);
    });
});

describe('LayeredMaterial', function () {
    afterEach(function () {
        LayeredMaterial.setCustomColorLayerNode(null);
    });

    it('is a node material sharing its graph between tiles of the same kind', function () {
        const a = new LayeredMaterial({}, 1);
        const b = new LayeredMaterial({}, 1);
        const c = new LayeredMaterial({}, 2);
        assert.ok(a instanceof MeshLambertNodeMaterial);
        assert.ok(a.colorNode);
        assert.ok(a.positionNode);
        assert.equal(a.colorNode, b.colorNode);
        assert.equal(a.positionNode, b.positionNode);
        assert.notEqual(a.colorNode, c.colorNode);
    });

    it('switches render modes through the fragment node', function () {
        const m = new LayeredMaterial({}, 1);
        assert.equal(m.mode, RenderMode.MODES.FINAL);
        assert.equal(m.fragmentNode, null);
        assert.ok(m.outputNode);
        assert.equal(m.fog, true);

        const version = m.version;
        m.mode = RenderMode.MODES.DEPTH;
        assert.equal(m.mode, RenderMode.MODES.DEPTH);
        const depthNode = m.fragmentNode;
        assert.ok(depthNode);
        assert.equal(m.outputNode, null);
        assert.equal(m.fog, false);
        assert.ok(m.version > version);

        m.mode = RenderMode.MODES.ID;
        assert.ok(m.fragmentNode);
        assert.notEqual(m.fragmentNode, depthNode);

        m.mode = RenderMode.MODES.FINAL;
        assert.equal(m.fragmentNode, null);
        assert.ok(m.outputNode);
        assert.equal(m.fog, true);
    });

    it('mirrors live tile parameters into node values', function () {
        const m = new LayeredMaterial({}, 2);
        const tile = {
            textureOffset: 2, crs: 1, effect_type: 1, effect_parameter: 0.5,
            opacity: 0.3, transparent: true,
        };
        m.getUniform('colorLayers')[0] = tile;
        m.getUniform('elevationLayers')[0] = {
            scale: 2, bias: 1, mode: 2, zmin: -Infinity, zmax: Infinity,
        };
        m.setUniform('elevationTextureCount', 1);
        m.setUniform('colorTextureCount', 3);

        m.updateNodeUniforms();
        assert.deepEqual(m._n.colorA[0].toArray(), [2, 1, 1, 0.5]);
        assert.deepEqual(m._n.colorB[0].toArray(), [0.3, 1, 0, 0]);
        assert.deepEqual(m._n.elevation.toArray(), [2, 1, 2, 1]);
        assert.deepEqual(m._n.elevationRange.toArray(), [-3.4e38, 3.4e38]);
        assert.equal(m._n.colorTextureCount, 3);

        tile.opacity = 0.6;
        m.updateNodeUniforms();
        assert.equal(m._n.colorB[0].x, 0.6);
    });

    it('gets and sets uniforms by name', function () {
        const m = new LayeredMaterial({}, 1);
        m.setUniform('geoidHeight', 3);
        assert.equal(m.getUniform('geoidHeight'), 3);
        m.setUniforms({ objectId: 12, overlayAlpha: 0.5 });
        assert.equal(m.getUniform('objectId'), 12);
        assert.equal(m.getUniform('overlayAlpha'), 0.5);
        m.setUniform('opacity', 0.1);
        assert.equal(m.getUniform('opacity'), undefined);
    });

    it('keeps per-tile state out of the material cache key', function () {
        const keys = Object.keys(new LayeredMaterial({}, 1));
        for (const key of ['colorTiles', 'colorTileIds', 'elevationTile',
            'elevationTileId', 'layersNeedUpdate', 'renderTargetCache']) {
            assert.ok(!keys.includes(key), key);
        }
    });

    it('applies the custom color layer node to materials created afterwards', function () {
        const before = new LayeredMaterial({}, 1);
        LayeredMaterial.setCustomColorLayerNode(color => color);
        const after1 = new LayeredMaterial({}, 1);
        const after2 = new LayeredMaterial({}, 1);
        assert.notEqual(before.colorNode, after1.colorNode);
        assert.equal(after1.colorNode, after2.colorNode);
        LayeredMaterial.setCustomColorLayerNode(null);
        assert.notEqual(new LayeredMaterial({}, 1).colorNode, after1.colorNode);
    });
});
