import { floor, fract, select, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';

const PACK_FACTOR = 256 * 256 * 256;
const SHIFT_RIGHT_8 = 1 / 256;
const PACK_UPSCALE = 256 / 255;
const INV_255 = 1 / 255;

export function packDepthToRGBA(v: Node): Node {
    const scaled = v.mul(PACK_FACTOR);
    const af = fract(scaled);
    const v1 = floor(scaled).mul(SHIFT_RIGHT_8);
    const bf = fract(v1);
    const v2 = floor(v1).mul(SHIFT_RIGHT_8);
    const gf = fract(v2);
    const packed = vec4(floor(v2).mul(INV_255), gf.mul(PACK_UPSCALE), bf.mul(PACK_UPSCALE), af);
    return select(v.lessThanEqual(0), vec4(0),
        select(v.greaterThanEqual(1), vec4(1), packed));
}

export function packDepthToRGBAValues(v: number): [number, number, number, number] {
    if (v <= 0) { return [0, 0, 0, 0]; }
    if (v >= 1) { return [1, 1, 1, 1]; }
    const scaled = v * PACK_FACTOR;
    const af = scaled - Math.floor(scaled);
    const v1 = Math.floor(scaled) * SHIFT_RIGHT_8;
    const bf = v1 - Math.floor(v1);
    const v2 = Math.floor(v1) * SHIFT_RIGHT_8;
    const gf = v2 - Math.floor(v2);
    return [Math.floor(v2) * INV_255, gf * PACK_UPSCALE, bf * PACK_UPSCALE, af];
}
