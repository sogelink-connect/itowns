import {
    clamp, exp, float, log2, max, perspectiveDepthToViewZ, screenUV,
    select, texture, vec2, vec4, viewZToOrthographicDepth,
} from 'three/tsl';
import type { Node, TextureNode } from 'three/webgpu';

// Algorithm by Christian Boucheny. See:
// - Phd thesis (page 115-127, french):
//   https://tel.archives-ouvertes.fr/tel-00438464/document
// - Implementation in Cloud Compare (last update 2022):
//   https://github.com/CloudCompare/CloudCompare/tree/master/plugins/core/GL/qEDL/shaders/EDL
// Parameters by Markus Schuetz (Potree). See:
// - Master thesis (pages 38-41):
//   https://www.cg.tuwien.ac.at/research/publications/2016/SCHUETZ-2016-POT/SCHUETZ-2016-POT-thesis.pdf
// - Implementation in Potree (last update 2019):
//   https://github.com/potree/potree/blob/develop/src/materials/shaders/edl.fs

export interface EDLRefs {
    depth: TextureNode;
    resolution: Node;
    cameraNear: Node;
    cameraFar: Node;
    perspective: Node;
    kernelRadius: Node;
    strength: Node;
}

/**
 * Generates a kernel of evenly distributed 2D sample directions around a
 * circle.
 * Used for sampling neighbor depths in the EDL algorithm.
 *
 * @param kernelSize - Number of sample directions.
 * @returns Flat array of (x, y) pairs.
 */
export function generateKernel(kernelSize: number): Float32Array {
    const kernel = new Float32Array(kernelSize * 2);

    for (let i = 0; i < kernelSize; ++i) {
        const angle = (2 * Math.PI * i) / kernelSize;
        kernel[(i * 2) + 0] = Math.cos(angle);
        kernel[(i * 2) + 1] = Math.sin(angle);
    }

    return kernel;
}

/**
 * Depth comparable across perspective and orthographic cameras.
 * @param depth - The depth texture of the points.
 * @param uv - The sampling coordinates.
 * @param refs - The uniform and texture nodes shared by the EDL nodes.
 * @returns The linear depth (float).
 */
export function linearDepth(depth: TextureNode, uv: Node, refs: EDLRefs): Node {
    const d = texture(depth, uv).x;
    const viewZ = perspectiveDepthToViewZ(d, refs.cameraNear, refs.cameraFar);
    const orthographicDepth = viewZToOrthographicDepth(viewZ, refs.cameraNear, refs.cameraFar);
    return select(refs.perspective.equal(1), orthographicDepth, d);
}

/**
 * Eye-dome lighting shading factor at `uv`, from the depths of the kernel
 * neighborhood.
 * @param uv - The sampling coordinates.
 * @param kernel - The sample directions, as returned by `generateKernel`.
 * @param refs - The uniform and texture nodes shared by the EDL nodes.
 * @returns The shading factor (float), in `[0, 1]`.
 */
export function edlShade(uv: Node, kernel: Float32Array, refs: EDLRefs): Node {
    const logDepth = (sampleUv: Node): Node => log2(max(linearDepth(refs.depth, sampleUv, refs), float(1e-7)));
    const centerLogDepth = logDepth(uv);
    const uvRadius = refs.kernelRadius.div(refs.resolution);

    const kernelSize = kernel.length / 2;
    let edl: Node = float(0);
    for (let i = 0; i < kernelSize; ++i) {
        const direction = vec2(kernel[(i * 2) + 0], kernel[(i * 2) + 1]);
        const neighbourUv = clamp(uv.add(uvRadius.mul(direction)), 0, 1);
        edl = edl.add(max(float(0), centerLogDepth.sub(logDepth(neighbourUv))));
    }
    edl = edl.div(kernelSize);

    return exp(edl.mul(-300).mul(refs.strength));
}

/**
 * Composites the point-cloud render onto the scene, shaded with eye-dome
 * lighting.
 * @param refs - The uniform and texture nodes shared by the EDL nodes, plus
 * the point color, the scene color/depth, and whether the depth buffer is
 * reversed.
 * @param kernel - The sample directions, as returned by `generateKernel`.
 * @returns The composited color and depth nodes.
 */
export function edlComposite(refs: EDLRefs & {
    color: TextureNode;
    sceneColor: TextureNode;
    sceneDepth: TextureNode;
    reversedDepth: Node;
}, kernel: Float32Array): { colorNode: Node; depthNode: Node } {
    const uv = screenUV;
    const d = texture(refs.depth, uv).x;
    const sceneDepth = texture(refs.sceneDepth, uv).x;
    const clearValue = select(refs.reversedDepth.equal(1), float(0), float(1));
    const occluded = select(refs.reversedDepth.equal(1), d.lessThanEqual(sceneDepth), d.greaterThanEqual(sceneDepth));
    const background = d.equal(clearValue).or(occluded);

    const color = texture(refs.color, uv);
    const shaded = vec4(color.rgb.mul(edlShade(uv, kernel, refs)), color.a);

    const colorNode = select(background, texture(refs.sceneColor, uv), shaded);
    const depthNode = select(background, sceneDepth, d);

    return { colorNode, depthNode };
}
