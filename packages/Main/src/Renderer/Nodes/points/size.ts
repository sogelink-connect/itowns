import {
    Break, cameraProjectionMatrix, clamp, countOneBits, exp2, float, floor, Fn, If, int, ivec2,
    Loop, positionView, round, select, textureLoad, vec3,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { PNTS_SIZE_MODE } from 'Renderer/PointsMaterial';
import { pointPosition } from 'Renderer/Nodes/points/attributes';
import type { PointRefs } from 'Renderer/Nodes/points/color';

/**
 * Depth of the deepest visible octree node containing the point (Potree's
 * adaptive point size).
 * @param refs - The uniform and texture nodes of the material.
 * @returns The level of detail (float).
 */
export function adaptiveLOD(refs: PointRefs): Node {
    return Fn(() => {
        const pos = pointPosition.sub(refs.nodeBBoxMin).toVar();
        const offset = vec3(0).toVar();
        const iOffset = int(refs.nodeStartOffset).toVar();
        const depth = float(refs.nodeDepth).toVar();

        Loop({ start: int(0), end: int(30), type: 'int', condition: '<=' }, ({ i }: { i: Node }) => {
            const nodeSizeAtLevel = refs.octreeSize.div(exp2(float(i).add(refs.nodeDepth))).toVar();
            const index3d = clamp(floor(pos.sub(offset).div(nodeSizeAtLevel).add(0.5)), 0, 1).toVar();
            const index = int(round(index3d.x.mul(4).add(index3d.y.mul(2)).add(index3d.z))).toVar();

            const value = textureLoad(refs.visibleNodes, ivec2(iOffset, 0)).toVar();
            const mask = int(round(value.r.mul(255))).toVar();

            If(mask.shiftRight(index).bitAnd(1).equal(0), () => {
                Break();
            });

            const greenChannelOffset = int(round(value.g.mul(255))).mul(256);
            const blueChannelOffset = int(round(value.b.mul(255)));
            const childIndexOffset = countOneBits(mask.bitAnd(int(1).shiftLeft(index).sub(1)));
            iOffset.addAssign(greenChannelOffset.add(blueChannelOffset).add(childIndexOffset));
            depth.addAssign(1);
            offset.addAssign(nodeSizeAtLevel.mul(0.5).mul(index3d));
        });

        return depth;
    })();
}

/**
 * Point size in physical pixels.
 * @param sizeMode - The `PNTS_SIZE_MODE` of the material.
 * @param refs - The uniform and texture nodes of the material.
 * @returns The point size (float).
 */
export function pointSizeNode(sizeMode: number, refs: PointRefs): Node {
    const size = refs.size;
    if (sizeMode === PNTS_SIZE_MODE.VALUE) {
        return size;
    }
    const perspective = cameraProjectionMatrix.element(int(2)).element(int(3)).equal(-1);
    const z = positionView.z.negate();
    if (sizeMode === PNTS_SIZE_MODE.ATTENUATED) {
        return select(perspective, clamp(size.mul(refs.scale).div(z), refs.minAttenuatedSize, refs.maxAttenuatedSize), size);
    }
    return select(
        perspective,
        size.mul(refs.octreeSpacing).mul(1.7).div(exp2(adaptiveLOD(refs))).mul(refs.scale).div(z),
        size,
    );
}

/**
 * World-space radius of a point (Potree's `vRadius`), used to inflate the
 * HQ splats depth pre-pass. Only non-zero in ADAPTIVE size mode with a
 * perspective camera.
 * @param sizeMode - The `PNTS_SIZE_MODE` of the material.
 * @param refs - The uniform and texture nodes of the material.
 * @returns The point radius (float).
 */
export function pointRadiusNode(sizeMode: number, refs: PointRefs): Node {
    if (sizeMode !== PNTS_SIZE_MODE.ADAPTIVE) {
        return float(0);
    }
    const perspective = cameraProjectionMatrix.element(int(2)).element(int(3)).equal(-1);
    const worldSpaceSize = refs.size.mul(refs.octreeSpacing).mul(1.7).div(exp2(adaptiveLOD(refs)));
    return select(perspective, worldSpaceSize.mul(0.5), float(0));
}
