import { Discard, length, max, pow, uv } from 'three/tsl';
import type { Node } from 'three/webgpu';

/** Discards the fragments outside the disc inscribed in the point. */
export function circleDiscard(): void {
    Discard(length(uv().sub(0.5)).greaterThan(0.5));
}

/**
 * Per-fragment weight of a HQ splat, highest at the point's center and
 * zero at its edge.
 * @returns The splat weight (float).
 */
export function splatWeight(): Node {
    return pow(max(length(uv().sub(0.5)).mul(2).oneMinus(), 0), 1.5);
}
