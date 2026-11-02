import { clamp, exp2, float, int, mod, normalLocal, positionLocal, select, step, uv, vec2, materialReference } from 'three/tsl';
import type { Node, TextureNode } from 'three/webgpu';
import type { MaterialArrayTextureNode } from 'Renderer/Nodes/common/MaterialArrayTextureNode';

export const ELEVATION_MODES = {
    RGBA: 0,
    COLOR: 1,
    DATA: 2,
} as const;

export function decode32(rgba: Node): Node {
    const sign = float(1).sub(step(128, rgba.x).mul(2));
    const exponent = mod(rgba.x, 128).mul(2).add(step(128, rgba.y)).sub(127);
    const mantissa = mod(rgba.y, 128).mul(65536)
        .add(rgba.z.mul(256)).add(rgba.w).add(0x800000);
    return sign.mul(exp2(exponent)).mul(mantissa.mul(2 ** -23));
}

export function displacedPosition(textures: MaterialArrayTextureNode): Node {
    const params = materialReference('_n.elevation', 'vec4');
    const range = materialReference('_n.elevationRange', 'vec2');
    const offsetScale = materialReference('_u.elevationOffsetScales.0', 'vec4');
    const geoidHeight = materialReference('_u.geoidHeight', 'float');

    const tileUV = uv();
    const elevationUV = vec2(tileUV.x, tileUV.y.oneMinus())
        .mul(offsetScale.zw).add(offsetScale.xy);
    const texel = (textures.sample(elevationUV) as TextureNode).depth(int(0));
    const raw = select(
        params.z.equal(ELEVATION_MODES.RGBA),
        decode32(texel.abgr.mul(255)),
        texel.r,
    );
    const elevation = clamp(raw, range.x, range.y).mul(params.x).add(params.y);
    const displacement = select(params.w.greaterThan(0), elevation, float(0))
        .add(geoidHeight);
    return positionLocal.add(normalLocal.mul(displacement));
}
