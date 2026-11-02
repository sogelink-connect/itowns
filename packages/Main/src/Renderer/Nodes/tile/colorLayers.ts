import {
    attribute, dot, floor, fract, If, int, length, materialReference, max, mix,
    pow, select, sRGBTransferEOTF, uv, varying, vec3, vec4, abs, clamp, Fn,
} from 'three/tsl';
import type { Node, TextureNode } from 'three/webgpu';
import type { MaterialArrayTextureNode } from 'Renderer/Nodes/common/MaterialArrayTextureNode';
import { pitUV } from 'Renderer/Nodes/common/pitUV';
import { borderDistance } from 'Renderer/Nodes/common/borderDistance';

export const colorLayerEffects = {
    noEffect: 0,
    removeLightColor: 1,
    removeWhiteColor: 2,
    customEffect: 3,
} as const;

/** Inputs given to a custom color layer node (`effect_type` 3). */
export interface CustomColorLayerContext {
    /** The color texture array of the tile. */
    textures: MaterialArrayTextureNode;
    /** Index of the layer of `textures` being shaded. */
    index: number;
    /** Tile uv `(u, v, crs sub-tile)` of the layer. */
    uv: Node;
    /** uv in the texture (after pitching) used for `color`. */
    textureUV: Node;
    /** Pitch of the texture: `(offset.xy, scale.zw)`. */
    offsetScale: Node;
    /** `effect_parameter` of the color layer. */
    effectParameter: Node;
    /** Size in pixels of the texture array. */
    textureSize: Node;
    /** Samples layer `index` of `textures` at a texture uv. */
    sample(textureUV: Node): Node;
}

/**
 * Builds the color of a layer whose `effect_type` is `customEffect`.
 * `color` is the raw sample of the texture; the returned vec4 is then
 * multiplied by the layer opacity and blended like any layer.
 */
export type CustomColorLayerNode = (color: Node, context: CustomColorLayerContext) => Node;

export interface ColorLayersOptions {
    crsCount: number;
    colorCount: number;
    textures: MaterialArrayTextureNode;
    custom: CustomColorLayerNode | null;
    debug: boolean;
}

export function tileUVs(crsCount: number): Node[] {
    const tileUV = uv();
    const uvs = [vec3(tileUV, 0)];
    if (crsCount > 1) {
        const uv1 = attribute('uv_1', 'float');
        const z = varying(select(uv1.greaterThan(0), uv1, tileUV.y));
        uvs.push(vec3(tileUV.x, fract(z), floor(z)));
    }
    return uvs;
}

function layerEffect(color: Node, params: Node, flags: Node): Node {
    const unpremultiplied = select(
        flags.y.greaterThan(0.5).and(color.a.notEqual(0)),
        vec4(color.rgb.div(color.a), color.a),
        color,
    );
    const rgb = unpremultiplied.rgb;
    const lightAlpha = max(0.05, length(rgb.sub(1)).oneMinus());
    const removeLight = vec4(
        rgb.mul(rgb).mul(rgb),
        unpremultiplied.a.mul(pow(abs(lightAlpha), params.w).oneMinus()),
    );
    const removeWhite = vec4(
        rgb,
        select(dot(rgb, vec3(0.333333333)).greaterThanEqual(0.99), 0, unpremultiplied.a),
    );
    return select(
        params.z.equal(colorLayerEffects.removeLightColor),
        removeLight,
        select(params.z.equal(colorLayerEffects.removeWhiteColor), removeWhite, unpremultiplied),
    );
}

export function colorLayersNode(options: ColorLayersOptions): Node {
    const { crsCount, colorCount, textures, custom, debug } = options;
    const uvs = tileUVs(crsCount);
    const diffuse = materialReference('_u.diffuse', 'color');
    const textureCount = materialReference('_n.colorTextureCount', 'float');
    const textureSize = materialReference('_n.colorTextureSize', 'vec2');
    const minBorderDistance = materialReference('_u.minBorderDistance', 'float');

    return Fn(() => {
        const rgb = sRGBTransferEOTF(diffuse).toVar();

        for (let i = 0; i < colorCount; i++) {
            const params = materialReference(`_n.colorA.${i}`, 'vec4');
            const flags = materialReference(`_n.colorB.${i}`, 'vec4');
            const offsetScale = materialReference(`_u.colorOffsetScales.${i}`, 'vec4');

            If(textureCount.greaterThan(i), () => {
                let layerUV = uvs[0];
                for (let k = 1; k < uvs.length; k++) {
                    layerUV = select(params.y.equal(k), uvs[k], layerUV);
                }
                const visible = params.x.add(layerUV.z).equal(i)
                    .and(borderDistance(layerUV.xy).greaterThanEqual(minBorderDistance));
                const textureUV = pitUV(layerUV.xy, offsetScale);
                const sample = (at: Node) => (textures.sample(at) as TextureNode).depth(int(i));
                const sampled = sample(textureUV);

                let color = layerEffect(sampled, params, flags);
                if (custom) {
                    const customColor = vec4(custom(sampled, {
                        textures,
                        index: i,
                        uv: layerUV,
                        textureUV,
                        offsetScale,
                        effectParameter: params.w,
                        textureSize,
                        sample,
                    }));
                    color = select(params.z.equal(colorLayerEffects.customEffect), customColor, color);
                }
                const alpha = select(visible, color.a.mul(flags.x), 0);
                rgb.assign(mix(rgb, sRGBTransferEOTF(color.rgb), alpha));
            });
        }

        if (debug) {
            const showOutline = materialReference('_n.showOutline', 'float');
            const outlineWidth = materialReference('_u.outlineWidth', 'float');
            uvs.forEach((layerUV, k) => {
                const outlineColor = materialReference(`_u.outlineColors.${k}`, 'color');
                const alpha = clamp(borderDistance(layerUV.xy).div(outlineWidth), 0, 1).oneMinus();
                rgb.assign(mix(rgb, outlineColor, alpha.mul(showOutline)));
            });
        }

        return vec4(rgb, 1);
    })();
}
