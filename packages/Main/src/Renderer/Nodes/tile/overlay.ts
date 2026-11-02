import { materialReference, mix, output, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';

export function overlayNode(): Node {
    const overlayColor = materialReference('_u.overlayColor', 'color');
    const overlayAlpha = materialReference('_u.overlayAlpha', 'float');
    return vec4(mix(output.rgb, overlayColor, overlayAlpha), output.a);
}
