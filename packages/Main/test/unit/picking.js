import assert from 'assert';
import * as THREE from 'three';
import Picking from 'Core/Picking';

function fakeView(renderViewToBuffer) {
    const camera3D = new THREE.PerspectiveCamera();
    camera3D.updateMatrixWorld();
    return {
        camera: { camera3D, width: 100, height: 100 },
        camera3D,
        referenceCrs: 'EPSG:4978',
        mainLoop: { gfxEngine: { renderViewToBuffer, renderer: { getClearAlpha: () => 1, setClearAlpha() {} }, getWindowSize: () => new THREE.Vector2(100, 100) } },
        viewToNormalizedCoords: (c, t = new THREE.Vector2()) => t.set(c.x / 50 - 1, 1 - c.y / 50),
    };
}

describe('Picking', function () {
    it('pickPointsAt disables point picking before the read resolves', function () {
        const calls = [];
        const points = { isPoints: true, baseId: 1, material: { enablePicking: v => calls.push(v) } };
        const layer = { root: {}, object3d: { traverse: cb => cb(points) } };
        const view = fakeView(() => new Promise(() => {}));
        const pending = Picking.pickPointsAt(view, new THREE.Vector2(10, 10), 0, layer);
        assert.ok(pending instanceof Promise);
        assert.deepEqual(calls, [true, false]);
    });

    it('pickObjectsAt restores the clear alpha before the read resolves', function () {
        const alphas = [];
        const view = fakeView(() => new Promise(() => {}));
        view.mainLoop.gfxEngine.renderer.setClearAlpha = a => alphas.push(a);
        Picking.pickObjectsAt(view, new THREE.Vector2(10, 10), 2, new THREE.Object3D());
        assert.deepEqual(alphas, [0, 1]);
    });

    it('raycastObjectsAt is synchronous', function () {
        const view = fakeView(() => assert.fail('no GPU read'));
        const result = Picking.raycastObjectsAt(view, new THREE.Vector2(10, 10), new THREE.Object3D());
        assert.ok(Array.isArray(result));
    });
});
