import { Discard, length, uv } from 'three/tsl';

/** Discards the fragments outside the disc inscribed in the point. */
export function circleDiscard(): void {
    Discard(length(uv().sub(0.5)).greaterThan(0.5));
}
