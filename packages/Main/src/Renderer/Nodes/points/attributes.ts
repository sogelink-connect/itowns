import { attribute, Fn, positionGeometry } from 'three/tsl';
import type { Node, NodeBuilder } from 'three/webgpu';

/**
 * Reads a geometry attribute converted to `type`, or `fallback` when the
 * built geometry lacks it.
 * @param name - The attribute name.
 * @param type - The node type of the attribute.
 * @param fallback - The node used when the attribute is absent.
 * @returns The attribute or the fallback node.
 */
export function optionalAttribute(name: string, type: 'float' | 'vec3' | 'vec4', fallback: Node): Node {
    return Fn((builder: NodeBuilder) => (builder.geometry.hasAttribute(name)
        ? attribute(name, type)
        : fallback))();
}

export const pointPosition: Node = optionalAttribute('instancePosition', 'vec3', positionGeometry);
