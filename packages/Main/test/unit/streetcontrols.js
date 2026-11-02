import assert from 'assert';
import * as THREE from 'three';
import { pick } from 'Controls/StreetControls';

function fakeView(layers = {}) {
    const camera3D = new THREE.PerspectiveCamera();
    camera3D.updateMatrixWorld();
    return {
        camera3D,
        tileLayer: { isGlobeLayer: false },
        eventToViewCoords: () => new THREE.Vector2(50, 50),
        viewToNormalizedCoords: (c, t = new THREE.Vector2()) => t.set(c.x / 50 - 1, 1 - c.y / 50),
        getPickingPositionFromRaycast: (c, t) => t.set(0, 0, -100),
        getLayerById: id => layers[id],
    };
}

function buildingsLayer(child) {
    const object3d = new THREE.Group();
    object3d.add(child);
    object3d.updateMatrixWorld(true);
    return { id: 'buildings', object3d };
}

function wall() {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 10));
    mesh.position.z = -10;
    return mesh;
}

function run(view, layer) {
    const calls = [];
    pick({}, view, layer, () => calls.push('ground'), () => calls.push('object'), () => calls.push('nothing'));
    return calls;
}

describe('StreetControls pick', function () {
    it('resolves a buildings layer given by id', function () {
        const layer = buildingsLayer(wall());
        assert.deepEqual(run(fakeView({ buildings: layer }), 'buildings'), ['object']);
    });

    it('skips the building pick when the layer is missing', function () {
        assert.deepEqual(run(fakeView(), 'buildings'), ['ground']);
        assert.deepEqual(run(fakeView(), { id: 'buildings' }), ['ground']);
    });

    it('ignores building hits without a face', function () {
        const points = new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, -10)]));
        const layer = buildingsLayer(points);
        assert.deepEqual(run(fakeView(), layer), ['ground']);
    });
});
