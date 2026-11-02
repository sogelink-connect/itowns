import { min } from 'three/tsl';
import type { Node } from 'three/webgpu';

export function borderDistance(uv: Node): Node {
    const p2 = min(uv, uv.oneMinus());
    return min(p2.x, p2.y);
}
