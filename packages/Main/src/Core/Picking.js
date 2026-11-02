import * as THREE from 'three';
import RenderMode from 'Renderer/RenderMode';
import { unpack1K } from 'Renderer/LayeredMaterial';
import { Coordinates } from '@itowns/geographic';

const depthRGBA = new THREE.Vector4();
// TileMesh picking support function
async function screenCoordsToNodeId(view, tileLayer, viewCoords, radius = 0) {
    const dim = view.mainLoop.gfxEngine.getWindowSize();

    viewCoords = viewCoords || new THREE.Vector2(Math.floor(dim.x / 2), Math.floor(dim.y / 2));

    const buffer = await RenderMode.scope(tileLayer.level0Nodes, RenderMode.MODES.ID, () => view.mainLoop.gfxEngine.renderViewToBuffer(
        { camera: view.camera, scene: tileLayer.object3d },
        {
            x: viewCoords.x - radius,
            y: viewCoords.y - radius,
            width: 1 + radius * 2,
            height: 1 + radius * 2,
        }));

    const ids = [];

    traversePickingCircle(radius, (x, y) => {
        const idx = ((y + radius) * (2 * radius + 1) + (x + radius)) * 4;
        const data = buffer.slice(idx, (idx + 4) || undefined);
        depthRGBA.fromArray(data).divideScalar(255.0);
        const unpack = unpack1K(depthRGBA, 256 ** 3);

        const _id = Math.round(unpack);
        if (!ids.includes(_id)) {
            ids.push(_id);
        }
    });
    return ids;
}

function traversePickingCircle(radius, callback) {
    // iterate on radius so we get closer to the mouse
    // results first.
    // Result traversal order for radius=2
    // --3--
    // -323-
    // 32123
    // -323
    // --3--
    let prevSq;
    for (let r = 0; r <= radius; r++) {
        const sq = r * r;
        for (let x = -r; x <= r; x++) {
            const sqx = x * x;
            for (let y = -r; y <= r; y++) {
                const dist = sqx + y * y;
                // skip if too far
                if (dist > sq) {
                    continue;
                }
                // skip if belongs to previous
                if (dist <= prevSq) {
                    continue;
                }

                if (callback(x, y) === false) {
                    return;
                }
            }
        }
        prevSq = sq;
    }
}

function findLayerInParent(obj) {
    if (obj.layer) {
        return obj.layer;
    }
    if (obj.parent) {
        return findLayerInParent(obj.parent);
    }
}

const raycaster = new THREE.Raycaster();
const normalized = new THREE.Vector2();

const pointPos = new THREE.Vector3();
const pointPosCoord = new Coordinates('EPSG:4978'); // default crs, will be set to view crs when used
const cameraPosCoord = new Coordinates('EPSG:4978'); // default crs, will be set to view crs when used

/**
 * @module Picking
 *
 * Implement various picking methods for geometry layers.
 * These methods are not meant to be used directly, see View.pickObjectsAt
 * instead.
 *
 * All the methods here takes the same parameters:
 *   - the View instance
 *   - view coordinates (in pixels) where picking should be done
 *   - radius (in pixels) of the picking circle
 *   - layer: the geometry layer used for picking
 */
const Picking = {
    async pickTilesAt(view, viewCoords, radius, layer, results = []) {
        const _ids = await screenCoordsToNodeId(view, layer, viewCoords, radius);

        const extractResult = (node) => {
            if (_ids.includes(node.id) && node.isTileMesh) {
                results.push({
                    object: node,
                    layer,
                });
            }
        };
        for (const n of layer.level0Nodes) {
            n.traverse(extractResult);
        }
        return results;
    },

    async pickPointsAt(view, viewCoords, radius, layer, result = []) {
        if (!layer.root) {
            return;
        }

        const pickable = [];
        layer.object3d.traverse((o) => {
            if (o.isPoints && o.baseId) {
                pickable.push(o);
            }
        });

        const cameraWorld = view.camera3D.getWorldPosition(new THREE.Vector3());
        pickable.forEach(o => o.material.enablePicking(true));
        let pending;
        try {
            pending = view.mainLoop.gfxEngine.renderViewToBuffer(
                { camera: view.camera, scene: layer.object3d },
                {
                    x: viewCoords.x - radius,
                    y: viewCoords.y - radius,
                    width: 1 + radius * 2,
                    height: 1 + radius * 2,
                });
        } finally {
            pickable.forEach(o => o.material.enablePicking(false));
        }
        const buffer = await pending;

        const candidates = [];

        traversePickingCircle(radius, (x, y) => {
            // x, y are offset from the center of the picking circle,
            // and pixels is a square where 0, 0 is the top-left corner.
            // So we need to shift x,y by radius.
            const xi = x + radius;
            const yi = y + radius;
            const idx = (yi * (radius * 2 + 1) + xi) * 4;
            const data = buffer.slice(idx, idx + 4);

            // see PointCloudProvider and the construction of unique_id
            const id = ((data[0] << 24) | (data[1] << 16) | (data[2] << 8) | data[3]) >>> 0;

            // 0 is the background of the picking buffer
            if (id === 0 || candidates.includes(id)) {
                return;
            }
            candidates.push(id);
        });

        for (const o of pickable) {
            // Skip if geometry is invalid or missing position attribute
            if (!o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) {
                continue;
            }
            // if the id belongs to the range owned by `o`, the clicked
            // point belongs to `o`
            for (let i = 0; i < candidates.length; i++) {
                const index = candidates[i] - o.baseId;
                if (index >= 0 && index < o.geometry.attributes.position.count) {
                    // Get point position: get the picked point from the buffer geometry and apply local to world
                    // transform of the picked object
                    pointPos.fromBufferAttribute(o.geometry.attributes.position, index);
                    o.localToWorld(pointPos);
                    // Compute distance to the camera
                    pointPosCoord.setCrs(view.referenceCrs);
                    pointPosCoord.setFromVector3(pointPos);
                    cameraPosCoord.setCrs(view.referenceCrs);
                    cameraPosCoord.setFromVector3(cameraWorld);
                    const dist = pointPosCoord.spatialEuclideanDistanceTo(cameraPosCoord);
                    result.push({
                        object: o,
                        point: pointPos.clone(), // the position of the point in the 3D view. Same name and value than what's returned by pickObjectsAt
                        index,
                        distance: dist,
                        layer,
                    });
                }
            }
        }

        return result;
    },

    /**
     * Synchronous picking with a `THREE.Raycaster` through the given view
     * coordinates.
     * @param {View} view - The view.
     * @param {THREE.Vector2} viewCoords - Position in view coordinates.
     * @param {THREE.Object3D} object - Object to intersect (recursively).
     * @param {Array} [target=[]] - Receives the intersections.
     * @returns {Array} `target`.
     */
    raycastObjectsAt(view, viewCoords, object, target = []) {
        raycaster.setFromCamera(view.viewToNormalizedCoords(viewCoords, normalized), view.camera3D);
        for (const inter of raycaster.intersectObject(object, true)) {
            inter.layer = findLayerInParent(inter.object);
            target.push(inter);
        }
        return target;
    },

    /*
     * Default picking method. Uses THREE.Raycaster
     */
    async pickObjectsAt(view, viewCoords, radius, object, target = []) {
        if (radius === 0) {
            return Picking.raycastObjectsAt(view, viewCoords, object, target);
        }
        // Instead of doing N raycasts (1 per x,y returned by traversePickingCircle),
        // we force rendering the zone of interest.
        // Then we'll only do raycasting for the pixels where something was drawn.
        const zone = {
            x: viewCoords.x - radius,
            y: viewCoords.y - radius,
            width: 1 + radius * 2,
            height: 1 + radius * 2,
        };

        // Render object with clear-alpha temporarily null
        // to tell rendered object apart from background.
        // Checking colors would not work because the object may sometimes be rendered
        // with the same color as the clear-color.
        // Raycaster uses NDC coordinate
        const center = view.viewToNormalizedCoords(viewCoords, new THREE.Vector2());
        const camera = view.camera3D.clone();
        const width = view.camera.width;
        const height = view.camera.height;

        const renderer = view.mainLoop.gfxEngine.renderer;
        const origClearAlpha = renderer.getClearAlpha();
        renderer.setClearAlpha(0);
        let pending;
        try {
            pending = view.mainLoop.gfxEngine.renderViewToBuffer(
                { scene: object, camera: view.camera },
                zone);
        } finally {
            renderer.setClearAlpha(origClearAlpha);
        }
        const pixels = await pending;

        const tmp = new THREE.Vector2();
        traversePickingCircle(radius, (x, y) => {
            // x, y are offset from the center of the picking circle,
            // and pixels is a square where [0, 0] is the top-left corner.
            // So we need to shift x,y by radius.
            // We only need to check the 4th color component: alpha.
            const xi = x + radius;
            const yi = y + radius;
            if (!pixels[3 + (yi * (radius * 2 + 1) + xi) * 4]) {
                // skip because nothing has been rendered here
                return;
            }

            // Perform raycasting
            tmp.setX(center.x + x / width)
                .setY(center.y + y / height);
            raycaster.setFromCamera(tmp, camera);

            const intersects = raycaster.intersectObject(object, true);
            for (const inter of intersects) {
                inter.layer = findLayerInParent(inter.object);
                target.push(inter);
            }

            // Stop at first hit
            return target.length == 0;
        });

        return target;
    },
};

export default Picking;
