import { float, screenUV, select, texture, vec4 } from 'three/tsl';
import type { Node, TextureNode } from 'three/webgpu';
import { edlShade, type EDLRefs } from 'Renderer/Nodes/postprocessing/edl';

// Normalization step of Potree/Schuetz's High-Quality Splats algorithm,
// optionally folding in Eye-Dome-Lighting shading (see edl.ts).
// - Master thesis (pages 41-45):
//   https://www.cg.tuwien.ac.at/research/publications/2016/SCHUETZ-2016-POT/SCHUETZ-2016-POT-thesis.pdf
// - Implementation in Potree (last update 2019):
//   https://github.com/potree/potree/blob/develop/src/materials/shaders/normalize_and_edl.fs

/**
 * Normalizes the weighted color/alpha accumulated by the HQ splats
 * depth-weighting pass, optionally shaded with eye-dome lighting.
 * @param refs - The uniform and texture nodes shared by the EDL nodes, plus
 * the weighted splat accumulation, the scene color, whether EDL is enabled,
 * and whether the depth buffer is reversed.
 * @param kernel - The sample directions, as returned by `generateKernel`.
 * @returns The normalized color and depth nodes.
 */
export function hqNormalize(refs: EDLRefs & {
    weighted: TextureNode;
    sceneColor: TextureNode;
    edlEnabled: Node;
    reversedDepth: Node;
}, kernel: Float32Array): { colorNode: Node; depthNode: Node } {
    const uv = screenUV;
    const d = texture(refs.depth, uv).x;
    const weighted = texture(refs.weighted, uv);
    const clearValue = select(refs.reversedDepth.equal(1), float(0), float(1));
    const background = d.equal(clearValue).or(weighted.a.lessThanEqual(0));

    const rgb = weighted.rgb.div(weighted.a);
    const shaded = select(refs.edlEnabled.equal(1), rgb.mul(edlShade(uv, kernel, refs)), rgb);

    const colorNode = select(background, texture(refs.sceneColor, uv), vec4(shaded, 1));
    const depthNode = d;

    return { colorNode, depthNode };
}
