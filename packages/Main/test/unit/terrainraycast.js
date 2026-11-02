import assert from 'assert';
import * as THREE from 'three';
import GlobeView from 'Core/Prefab/GlobeView';
import PlanarView from 'Core/Prefab/PlanarView';
import { Coordinates, Extent } from '@itowns/geographic';
import { getLookAtFromMath } from 'Utils/CameraUtils';
import { marchRay } from 'Core/TerrainRaycast';
import Renderer from './bootstrap';

function firstCrossing(height, tMax, step = 0.01) {
    for (let t = 0; t <= tMax; t += step) {
        if (height(t) <= 0) { return t; }
    }
}

describe('marchRay', function () {
    it('hits flat ground looking straight down', function () {
        const t = marchRay(t => 100 - t, 1 + 1, 1e4);
        assert.ok(Math.abs(t - 100) < 0.01, `${t}`);
    });

    it('finds the first crossing of a hill at a grazing angle', function () {
        const dz = 0.01;
        const hill = x => 45 * Math.exp(-(((x - 1000) / 100) ** 2));
        const height = t => (50 - dz * t) - hill(t);
        const t = marchRay(height, dz + 1, 1e5);
        const expected = firstCrossing(height, 2000);
        assert.ok(t < 1000, `${t}`);
        assert.ok(Math.abs(t - expected) < 0.05, `${t} vs ${expected}`);
    });

    it('hits flat ground at grazing angles', function () {
        for (const [h, dz] of [[2, 0.005], [100, 0.01], [1000, 0.02], [100, 0.001]]) {
            const t = marchRay(t => h - dz * t, dz + 1, 1e7);
            const expected = h / dz;
            assert.ok(Math.abs(t - expected) < 1e-3, `h=${h} dz=${dz}: ${t} vs ${expected}`);
        }
    });

    it('returns undefined for a ray going up', function () {
        assert.equal(marchRay(t => 100 + 0.5 * t, 0.5 + 1, 1e4), undefined);
    });

    it('returns undefined when the origin is under the terrain', function () {
        assert.equal(marchRay(t => -1 - t, 2, 1e4), undefined);
    });
});

describe('View#getPickingPositionFromRaycast', function () {
    it('hits the ellipsoid without elevation on a globe view', function () {
        const renderer = new Renderer();
        const placement = { coord: new Coordinates('EPSG:4326', 2.35, 48.85), range: 250000 };
        const view = new GlobeView(renderer.domElement, placement, { renderer });
        view.camera3D.updateMatrixWorld();
        const expected = getLookAtFromMath(view, view.camera3D);
        const picked = view.getPickingPositionFromRaycast();
        assert.ok(picked.distanceTo(expected) < 1, `${picked.distanceTo(expected)}`);
    });

    it('hits the z=0 plane without elevation on a planar view', function () {
        const renderer = new Renderer();
        const extent = new Extent('EPSG:4326', 0, 1, 0, 1);
        const view = new PlanarView(renderer.domElement, extent, { renderer, noControls: true });
        view.camera3D.updateMatrixWorld();
        const picked = view.getPickingPositionFromRaycast();
        assert.ok(Math.abs(picked.z) < 0.1, `${picked.z}`);
    });

    it('returns undefined without tile layer', function () {
        const renderer = new Renderer();
        const placement = { coord: new Coordinates('EPSG:4326', 2.35, 48.85), range: 250000 };
        const view = new GlobeView(renderer.domElement, placement, { renderer });
        view.tileLayer = undefined;
        assert.equal(view.getPickingPositionFromRaycast(new THREE.Vector2(1, 1)), undefined);
    });
});
