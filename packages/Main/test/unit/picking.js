import assert from 'assert';
import * as THREE from 'three';
import Picking from 'Core/Picking';
import { unpack1K } from 'Renderer/LayeredMaterial';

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

    it('pickTilesAt samples the centre pixel of the zone', async function () {
        const radius = 3;
        const size = 2 * radius + 1;
        const buffer = new Uint8Array(4 * size * size);
        const centre = (radius * size + radius) * 4;
        const bytes = [0, 0, 7, 42];
        buffer.set(bytes, centre);
        const view = fakeView(() => Promise.resolve(buffer));
        const tile = { isTileMesh: true, traverse(cb) { cb(this); } };
        tile.id = Math.round(unpack1K(new THREE.Vector4(...bytes).divideScalar(255), 256 ** 3));
        assert.notEqual(tile.id, 0);
        const layer = { level0Nodes: [tile], object3d: new THREE.Object3D() };
        const picked = await Picking.pickTilesAt(view, new THREE.Vector2(50, 50), radius, layer);
        assert.deepEqual(picked.map(p => p.object), [tile]);
    });
});
