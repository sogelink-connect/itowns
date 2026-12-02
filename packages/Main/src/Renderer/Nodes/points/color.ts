import { abs, clamp, float, int, ivec2, mod, pow, select, texture, textureLoad, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { Node, TextureNode } from 'three/webgpu';
import { PNTS_MODE } from 'Renderer/PointsMaterial';
import { optionalAttribute, pointPosition } from 'Renderer/Nodes/points/attributes';

export interface PointRefs {
    classificationTexture: TextureNode;
    discreteTexture: TextureNode;
    visibilityTexture: TextureNode;
    gradientTexture: TextureNode;
    visibleNodes: TextureNode;
    intensityRange: Node;
    elevationRange: Node;
    angleRange: Node;
    scale: Node;
    minAttenuatedSize: Node;
    maxAttenuatedSize: Node;
    octreeSpacing: Node;
    nodeDepth: Node;
    nodeStartOffset: Node;
    octreeSize: Node;
    nodeBBoxMin: Node;
    size: Node;
}

const SOURCE_ID_GROUP = 8;

function scalar(name: string): Node {
    return optionalAttribute(name, 'float', float(0));
}

function lut(lutTexture: TextureNode, value: Node): Node {
    return textureLoad(lutTexture, ivec2(clamp(int(value), 0, 255), 0));
}

function gradient(refs: PointRefs, value: Node, range: Node): Node {
    const i = value.sub(range.x).div(range.y.sub(range.x));
    return texture(refs.gradientTexture, vec2(i, i.oneMinus()));
}

function returnType(): Node {
    const returnNumber = scalar('returnNumber');
    const numberOfReturns = scalar('numberOfReturns');
    return select(
        returnNumber.greaterThan(numberOfReturns),
        float(4),
        select(
            returnNumber.equal(1),
            select(numberOfReturns.equal(1), float(0), float(1)),
            select(returnNumber.equal(numberOfReturns), float(3), float(2)),
        ),
    );
}

function modeColor(mode: number, refs: PointRefs): Node {
    switch (mode) {
        case PNTS_MODE.CLASSIFICATION:
            return lut(refs.classificationTexture, scalar('classification'));
        case PNTS_MODE.NORMAL:
            return vec4(abs(optionalAttribute('normal', 'vec3', vec3(0))), 1);
        case PNTS_MODE.RETURN_NUMBER:
            return lut(refs.discreteTexture, scalar('returnNumber'));
        case PNTS_MODE.RETURN_TYPE:
            return lut(refs.discreteTexture, returnType());
        case PNTS_MODE.RETURN_COUNT:
            return lut(refs.discreteTexture, scalar('numberOfReturns'));
        case PNTS_MODE.POINT_SOURCE_ID:
            return lut(refs.discreteTexture, mod(scalar('pointSourceID'), SOURCE_ID_GROUP));
        case PNTS_MODE.SCAN_ANGLE:
            return gradient(refs, scalar('scanAngle'), refs.angleRange);
        case PNTS_MODE.INTENSITY:
            return gradient(refs, scalar('intensity'), refs.intensityRange);
        case PNTS_MODE.ELEVATION:
            return gradient(refs, pointPosition.z, refs.elevationRange);
        case PNTS_MODE.COLOR:
        default:
            // Like `USE_COLOR` in the GLSL shader, the alpha of the attribute
            // is ignored: some sources leave it at 0.
            return vec4(optionalAttribute('color', 'vec3', vec3(1)), 1);
    }
}

/**
 * Per-point color, computed in the vertex stage.
 * @param mode - The `PNTS_MODE` of the material.
 * @param picking - Outputs the `unique_id` attribute instead of a color.
 * @param refs - The uniform and texture nodes of the material.
 * @returns The point color (vec4).
 */
export function pointColorNode(mode: number, picking: boolean, refs: PointRefs): Node {
    const color = picking ? optionalAttribute('unique_id', 'vec4', vec4(0)) : modeColor(mode, refs);
    const rgb = picking ? color.rgb : pow(color.rgb, 2.2);
    const visible = lut(refs.visibilityTexture, scalar('classification')).r.notEqual(0);
    return varying(vec4(rgb, select(visible, color.a, float(0))));
}
