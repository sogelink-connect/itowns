import * as THREE from 'three';

type IntegerArray = Uint8Array | Uint16Array | Int8Array | Int16Array;

function normalizer(array: THREE.TypedArray): ((v: number) => number) | undefined {
    if (array instanceof Uint8Array) { return v => v / 255; }
    if (array instanceof Uint16Array) { return v => v / 65535; }
    if (array instanceof Int8Array) { return v => Math.max(v / 127, -1); }
    if (array instanceof Int16Array) { return v => Math.max(v / 32767, -1); }
    return undefined;
}

function expandRGBToRGBA(array: Uint8Array): Uint8Array {
    const count = array.length / 3;
    const rgba = new Uint8Array(count * 4);
    for (let i = 0; i < count; i++) {
        rgba[i * 4] = array[i * 3];
        rgba[i * 4 + 1] = array[i * 3 + 1];
        rgba[i * 4 + 2] = array[i * 3 + 2];
        rgba[i * 4 + 3] = 255;
    }
    return rgba;
}

function alignAttribute(attribute: THREE.BufferAttribute): THREE.BufferAttribute | undefined {
    if (!attribute.normalized) { return undefined; }
    const { array, itemSize } = attribute;
    if (array instanceof Uint8Array && itemSize === 3) {
        return new THREE.BufferAttribute(expandRGBToRGBA(array), 4, true);
    }
    const normalize = normalizer(array);
    if (normalize && (itemSize === 1 || itemSize === 3)) {
        return new THREE.BufferAttribute(Float32Array.from(array as IntegerArray, normalize), itemSize, false);
    }
    return undefined;
}

/**
 * Converts the point attributes whose layout has no WebGPU vertex format
 * (normalized 8/16 bits integers with 1 or 3 components) into supported ones.
 * Interleaved and already supported attributes are left untouched.
 *
 * @param geometry - The geometry to align, modified in place.
 * @returns The same geometry.
 */
export function alignPointAttributes(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
        if ((attribute as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) { continue; }
        const aligned = alignAttribute(attribute as THREE.BufferAttribute);
        if (aligned) {
            aligned.setUsage((attribute as THREE.BufferAttribute).usage);
            geometry.setAttribute(name, aligned);
        }
    }
    return geometry;
}
