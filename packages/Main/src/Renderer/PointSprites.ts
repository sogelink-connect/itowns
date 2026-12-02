import * as THREE from 'three';

interface ItownsPointsMaterial extends THREE.Material {
    isItownsPointsMaterial: true;
    usesSprites: boolean;
    syncVariant(): void;
}

interface Renderer {
    renderObject(
        object: THREE.Object3D,
        scene: THREE.Scene,
        camera: THREE.Camera,
        geometry: THREE.BufferGeometry,
        material: THREE.Material,
        group: THREE.Group | null,
        lightsNode: unknown,
        clippingContext?: unknown,
        passId?: string | null,
    ): void;
}

interface SpriteProxy {
    mesh: THREE.Mesh;
    snapshot: AttributeSnapshot[];
    onDispose: () => void;
}

interface AttributeSnapshot {
    name: string;
    attribute: THREE.BufferAttribute;
    version: number;
}

const proxies = new WeakMap<THREE.Points, SpriteProxy>();

function snapshotAttributes(geometry: THREE.BufferGeometry): AttributeSnapshot[] {
    const snapshot: AttributeSnapshot[] = [];
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
        const source = attribute as THREE.BufferAttribute;
        snapshot.push({ name, attribute: source, version: source.version });
    }
    return snapshot;
}

function matchesSnapshot(snapshot: AttributeSnapshot[], geometry: THREE.BufferGeometry): boolean {
    const { attributes } = geometry;
    if (Object.keys(attributes).length !== snapshot.length) { return false; }
    for (const entry of snapshot) {
        const attribute = attributes[entry.name] as THREE.BufferAttribute | undefined;
        if (!attribute || attribute !== entry.attribute || attribute.version !== entry.version) {
            return false;
        }
    }
    return true;
}

function pointCount(geometry: THREE.BufferGeometry): number {
    const { count } = geometry.drawRange;
    return Number.isFinite(count) ? count : geometry.getAttribute('position').count;
}

function buildGeometry(geometry: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
    const quad = new THREE.InstancedBufferGeometry();
    quad.setAttribute('position', new THREE.Float32BufferAttribute([
        -0.5, -0.5, 0,
        0.5, -0.5, 0,
        0.5, 0.5, 0,
        -0.5, 0.5, 0,
    ], 3));
    quad.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
        const source = attribute as THREE.BufferAttribute;
        const instanced = new THREE.InstancedBufferAttribute(
            source.array,
            source.itemSize,
            source.normalized,
        );
        quad.setAttribute(name === 'position' ? 'instancePosition' : name, instanced);
    }
    quad.instanceCount = pointCount(geometry);
    return quad;
}

function createProxy(points: THREE.Points): SpriteProxy {
    const { geometry } = points;
    const mesh = new THREE.Mesh(buildGeometry(geometry), points.material);
    mesh.matrixWorld = points.matrixWorld;
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    mesh.onBeforeRender = (renderer, scene, camera, _geometry, material, group) =>
        points.onBeforeRender(renderer, scene, camera, points.geometry, material, group);
    const proxy: SpriteProxy = { mesh, snapshot: snapshotAttributes(geometry), onDispose: () => {} };
    proxy.onDispose = () => {
        mesh.geometry.dispose();
        if (proxies.get(points) === proxy) { proxies.delete(points); }
        geometry.removeEventListener('dispose', proxy.onDispose);
    };
    geometry.addEventListener('dispose', proxy.onDispose);
    return proxy;
}

/**
 * @param points - The point cloud.
 * @returns An instanced quad mesh drawing one sprite per point, sharing the
 * buffers of `points`.
 */
export function getSpriteProxy(points: THREE.Points): THREE.Mesh {
    let proxy = proxies.get(points);
    if (proxy && !matchesSnapshot(proxy.snapshot, points.geometry)) {
        proxy.onDispose();
        proxy = undefined;
    }
    if (!proxy) {
        proxy = createProxy(points);
        proxies.set(points, proxy);
    }
    const { mesh } = proxy;
    (mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = pointCount(points.geometry);
    mesh.material = points.material;
    mesh.layers.mask = points.layers.mask;
    mesh.renderOrder = points.renderOrder;
    mesh.userData = points.userData;
    return mesh;
}

type RenderObjectFunction = (
    object: THREE.Object3D,
    scene: THREE.Scene,
    camera: THREE.Camera,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    group: THREE.Group | null,
    lightsNode: unknown,
    clippingContext?: unknown,
    passId?: string | null,
) => void;

/**
 * @param renderer - The renderer.
 * @param next - The render object function to chain to for objects that are
 * not iTowns point sprites, defaulting to `renderer.renderObject`.
 * @returns A render object function drawing the iTowns points rendered as
 * sprites with their instanced quad proxy, and relaying any other object to
 * `next`.
 */
export function createPointsRenderObjectFunction(
    renderer: Renderer,
    next: RenderObjectFunction = renderer.renderObject.bind(renderer),
) {
    return (
        object: THREE.Object3D,
        scene: THREE.Scene,
        camera: THREE.Camera,
        geometry: THREE.BufferGeometry,
        material: THREE.Material,
        group: THREE.Group | null,
        lightsNode: unknown,
        clippingContext?: unknown,
        passId?: string | null,
    ) => {
        if ((object as THREE.Points).isPoints
            && (material as ItownsPointsMaterial).isItownsPointsMaterial) {
            (material as ItownsPointsMaterial).syncVariant();
            if ((material as ItownsPointsMaterial).usesSprites) {
                const proxy = getSpriteProxy(object as THREE.Points);
                renderer.renderObject(proxy, scene, camera, proxy.geometry, material,
                    group, lightsNode, clippingContext, passId);
                return;
            }
        }
        next(object, scene, camera, geometry, material, group,
            lightsNode, clippingContext, passId);
    };
}
