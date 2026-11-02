import type * as THREE from 'three';
import { cameraFar, cameraNear, depth, Fn, materialReference, positionView, viewZToLogarithmicDepth } from 'three/tsl';
import type { Node, NodeBuilder } from 'three/webgpu';
import { packDepthToRGBA } from 'Renderer/Nodes/common/depthPacking';

const ID_SCALE = 1 / 16777216;

/**
 * Fragment depth (logarithmic if the renderer uses it), packed in RGBA.
 * @returns The packed depth (vec4).
 */
export function depthModeNode(): Node {
    return Fn((builder: NodeBuilder) => {
        const camera = (builder as NodeBuilder & { camera?: THREE.Camera }).camera;
        const logDepth = builder.renderer.logarithmicDepthBuffer
            && (camera as THREE.PerspectiveCamera | undefined)?.isPerspectiveCamera === true;
        return packDepthToRGBA(logDepth
            ? viewZToLogarithmicDepth(positionView.z, cameraNear, cameraFar)
            : depth);
    })();
}

/**
 * `objectId / 256³`, packed in RGBA.
 * @returns The packed id (vec4).
 */
export function idModeNode(): Node {
    return packDepthToRGBA(materialReference('_u.objectId', 'float').mul(ID_SCALE));
}
