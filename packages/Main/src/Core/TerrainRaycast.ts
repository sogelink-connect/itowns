import * as THREE from 'three';
import { Coordinates, Ellipsoid } from '@itowns/geographic';
import DEMUtils from 'Utils/DEMUtils';

const MAX_SLOPE = 1;
const MIN_STEP = 0.1;
const MIN_STEP_RATIO = 0.01;
const MAX_STEPS = 512;
const BISECTION_STEPS = 30;

/**
 * Finds the first `t` in `[0, tMax]` where `height(t)` becomes non-positive.
 * Steps are `height(t) / rate`, so terrain slopes below `rate - |dz|` cannot
 * be stepped over. Steps are at least `MIN_STEP_RATIO * t`, so that grazing
 * rays converge in a bounded number of steps; features smaller than that
 * step may be missed. The crossing is then refined by bisection.
 * @param height - Signed height above the terrain of the ray point at `t`.
 * @param rate - Upper bound of the height decrease per unit of `t`.
 * @param tMax - Search limit.
 * @returns The ray parameter of the first crossing, or `undefined`.
 */
export function marchRay(height: (t: number) => number, rate: number, tMax: number): number | undefined {
    let t0 = 0;
    let h0 = height(t0);
    if (h0 <= 0) { return undefined; }
    for (let i = 0; i < MAX_STEPS && t0 < tMax; i++) {
        const t1 = Math.min(t0 + Math.max(h0 / rate, MIN_STEP, t0 * MIN_STEP_RATIO), tMax);
        const h1 = height(t1);
        if (h1 <= 0) {
            let lo = t0;
            let hi = t1;
            for (let k = 0; k < BISECTION_STEPS; k++) {
                const mid = (lo + hi) / 2;
                if (height(mid) > 0) { lo = mid; } else { hi = mid; }
            }
            return hi;
        }
        t0 = t1;
        h0 = h1;
    }
    return undefined;
}

interface RaycastView {
    referenceCrs: string;
    tileLayer?: object;
    camera3D: THREE.Camera & { far: number };
    viewToNormalizedCoords(viewCoords: THREE.Vector2, target?: THREE.Vector2): THREE.Vector2;
}

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const point = new THREE.Vector3();
const up = new THREE.Vector3();
const coord = new Coordinates('EPSG:4978');
const geographic = new Coordinates('EPSG:4326');
const ellipsoid = new Ellipsoid();

/**
 * Intersects the camera ray through `viewCoords` with the terrain of the
 * view's tile layer, using the elevation data available on the CPU.
 * @param view - The view.
 * @param viewCoords - Position in view coordinates (pixels).
 * @param target - Receives the intersection.
 * @returns `target`, or `undefined` if the ray does not hit the terrain.
 */
export function raycastTerrain(
    view: RaycastView,
    viewCoords: THREE.Vector2,
    target: THREE.Vector3 = new THREE.Vector3(),
): THREE.Vector3 | undefined {
    const layer = view.tileLayer;
    if (!layer) { return undefined; }
    const camera = view.camera3D;
    camera.updateMatrixWorld();
    raycaster.setFromCamera(view.viewToNormalizedCoords(viewCoords, ndc), camera);
    const ray = raycaster.ray;
    const isGlobe = view.referenceCrs === 'EPSG:4978';
    coord.setCrs(view.referenceCrs);

    if (isGlobe) {
        ellipsoid.geodeticSurfaceNormal(coord.setFromVector3(ray.origin), up);
    } else {
        up.set(0, 0, 1);
    }

    const height = (t: number) => {
        ray.at(t, point);
        coord.setFromVector3(point);
        const elevation = DEMUtils.getElevationValueAt(layer, coord) ?? 0;
        const altitude = isGlobe ? coord.as('EPSG:4326', geographic).z : point.z;
        return altitude - elevation;
    };

    const t = marchRay(height, Math.abs(ray.direction.dot(up)) + MAX_SLOPE, camera.far);
    return t === undefined ? undefined : ray.at(t, target);
}
