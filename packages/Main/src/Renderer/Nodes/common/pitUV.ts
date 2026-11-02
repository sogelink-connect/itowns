import { vec2 } from 'three/tsl';
import type { Node } from 'three/webgpu';

export function pitUV(uv: Node, pit: Node): Node {
    return uv.mul(pit.zw).add(vec2(pit.x, pit.w.oneMinus().sub(pit.y)));
}
