import assert from 'assert';
import * as THREE from 'three';
import PointCloudRenderer from 'Renderer/PointCloudRenderer';
import Renderer from './bootstrap';

function layerLike() {
    return { object3d: new THREE.Group(), group: new THREE.Group(), material: null };
}

describe('PointCloudRenderer', function () {
    it('est désactivé par défaut', function () {
        const pcr = new PointCloudRenderer(new Renderer(), 4, 4);
        assert.equal(pcr.enabled, false);
        assert.equal(pcr.edlPass.enabled, false);
        assert.equal(pcr.hqSplatsPass.enabled, false);
        assert.equal(pcr.edlPass.strength, 0.7);
        assert.equal(pcr.edlPass.kernelRadius, 1.5);
        pcr.edlPass.enabled = true;
        assert.equal(pcr.enabled, true);
        pcr.edlPass.enabled = false;
        pcr.hqSplatsPass.enabled = true;
        assert.equal(pcr.enabled, true);
    });

    it('setSize suit le pixel ratio', function () {
        const renderer = new Renderer();
        renderer.getPixelRatio = () => 2;
        const pcr = new PointCloudRenderer(renderer, 4, 4);
        pcr.setSize(100, 50);
        assert.deepEqual([pcr._sceneTarget.width, pcr._sceneTarget.height], [200, 100]);
        assert.deepEqual([pcr.edlPass._target.width, pcr.edlPass._target.height], [200, 100]);
        assert.deepEqual(pcr.edlPass._resolution.value.toArray(), [200, 100]);
    });

    it('restaure la visibilité si le rendu lève', function () {
        const renderer = new Renderer();
        let calls = 0;
        renderer.render = () => {
            calls++;
            if (calls === 2) { throw new Error('lost target'); }
        };
        const pcr = new PointCloudRenderer(renderer, 4, 4);
        pcr.edlPass.enabled = true;
        const pointCloud = layerLike();
        const other = new THREE.Object3D();
        assert.throws(() => pcr.renderLayers(new THREE.Scene(), new THREE.PerspectiveCamera(), [pointCloud], [other], null), /lost target/);
        assert.equal(calls, 2);
        assert.equal(pointCloud.object3d.visible, true);
        assert.equal(other.visible, true);
    });

    it('cache les nuages pendant le rendu de la scène et les autres pendant celui des nuages', function () {
        const renderer = new Renderer();
        const pointCloud = { ...layerLike(), isGeometryLayer: true, isPointCloudLayer: true, visible: true };
        const other = { object3d: new THREE.Object3D(), isGeometryLayer: true, visible: true };
        const hiddenLayer = { object3d: new THREE.Object3D(), isGeometryLayer: true, visible: false };
        const targets = [];
        const visibility = [];
        let current;
        renderer.setRenderTarget = (target) => { current = target; };
        renderer.render = () => {
            targets.push(current);
            visibility.push([pointCloud.object3d.visible, other.object3d.visible]);
        };
        const view = { getLayers: filter => [pointCloud, other, hiddenLayer].filter(filter) };
        const pcr = new PointCloudRenderer(renderer, 4, 4);
        pcr.edlPass.enabled = true;
        pcr.render(new THREE.Scene(), new THREE.PerspectiveCamera(), view);
        assert.deepEqual(visibility.slice(0, 2), [[false, true], [true, false]]);
        assert.deepEqual(targets, [pcr._sceneTarget, pcr.edlPass._target, null]);
        assert.equal(pointCloud.object3d.visible, true);
        assert.equal(other.object3d.visible, true);
    });

    it('met à jour la caméra et restaure la couleur de clear', function () {
        const renderer = new Renderer();
        const clears = [];
        renderer.setClearColor = (color, alpha) => clears.push([color.getHex(), alpha]);
        renderer.getClearColor = target => target.setHex(0x030508);
        renderer.getClearAlpha = () => 0.5;
        const pcr = new PointCloudRenderer(renderer, 4, 4);
        pcr.edlPass.enabled = true;
        const camera = new THREE.PerspectiveCamera(30, 1, 2, 300);
        pcr.renderLayers(new THREE.Scene(), camera, [layerLike()], [], null);
        assert.deepEqual(clears, [[0, 0], [0x030508, 0.5]]);
        assert.equal(pcr.edlPass._cameraNear.value, 2);
        assert.equal(pcr.edlPass._cameraFar.value, 300);
        assert.equal(pcr.edlPass._perspective.value, 1);
        pcr.renderLayers(new THREE.Scene(), new THREE.OrthographicCamera(), [layerLike()], [], null);
        assert.equal(pcr.edlPass._perspective.value, 0);
    });
});
