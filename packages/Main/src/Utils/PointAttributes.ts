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

function isSmallInteger(array: THREE.TypedArray): array is IntegerArray {
    return array instanceof Uint8Array || array instanceof Uint16Array
        || array instanceof Int8Array || array instanceof Int16Array;
}

function alignAttribute(attribute: THREE.BufferAttribute): THREE.BufferAttribute | undefined {
    const { array, itemSize } = attribute;
    if (!attribute.normalized) {
        return itemSize === 1 && isSmallInteger(array)
            ? new THREE.BufferAttribute(Float32Array.from(array), 1, false)
            : undefined;
    }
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
 * Single-component 8/16 bits integers are converted to floats too: WebGPU has
 * no 8 bits single-component format, and the WebGL 2 backend of three declares
 * them as `int` while binding them as floats, so they are never drawn.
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
