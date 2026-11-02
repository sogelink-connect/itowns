import assert from 'assert';
import * as THREE from 'three';
import { NodeUpdateType } from 'three/webgpu';
import { vec2 } from 'three/tsl';
import {
    arrayTextureNode,
    arrayTexturePlaceholder,
} from 'Renderer/Nodes/common/MaterialArrayTextureNode';
import { packDepthToRGBAValues } from 'Renderer/Nodes/common/depthPacking';
import { unpack1K } from 'Renderer/LayeredMaterial';

describe('MaterialArrayTextureNode', function () {
    const placeholder = arrayTexturePlaceholder(
        THREE.UnsignedByteType, THREE.RGBAFormat, THREE.LinearFilter,
    );

    it('builds a 1x1 array placeholder', function () {
        assert.equal(placeholder.isArrayTexture, true);
        assert.equal(placeholder.image.depth, 1);
        assert.equal(placeholder.type, THREE.UnsignedByteType);
        assert.equal(placeholder.format, THREE.RGBAFormat);
        assert.equal(placeholder.minFilter, THREE.LinearFilter);
        assert.equal(placeholder.magFilter, THREE.LinearFilter);
    });

    it('is updated per object', function () {
        const node = arrayTextureNode('_u.colorTextures', placeholder);
        assert.equal(node.getUpdateType(), NodeUpdateType.OBJECT);
    });

    it('reads the texture of the current material', function () {
        const node = arrayTextureNode('_u.colorTextures', placeholder);
        const texture = new THREE.Texture();
        node.update({ material: { _u: { colorTextures: texture } } });
        assert.equal(node.value, texture);
    });

    it('falls back to the placeholder', function () {
        const node = arrayTextureNode('_u.colorTextures', placeholder);
        node.update({ material: { _u: { colorTextures: new THREE.Texture() } } });
        node.update({ material: { _u: { colorTextures: null } } });
        assert.equal(node.value, placeholder);
        node.update({ material: {} });
        assert.equal(node.value, placeholder);
    });

    it('resolves through the base node when sampled', function () {
        const node = arrayTextureNode('_u.colorTextures', placeholder);
        const sampled = node.sample(vec2(0, 0));
        const texture = new THREE.Texture();
        sampled.update({ material: { _u: { colorTextures: texture } } });
        assert.equal(node.value, texture);
        assert.equal(sampled.value, texture);
        assert.equal(sampled.getUpdateType(), NodeUpdateType.OBJECT);
    });
});

describe('packDepthToRGBAValues', function () {
    it('round-trips depths through unpack1K', function () {
        for (const v of [0.25, 0.5, 0.123456, 0.999]) {
            const [r, g, b, a] = packDepthToRGBAValues(v);
            assert.ok(Math.abs(unpack1K({ x: r, y: g, z: b, w: a }, 0) - v) < 1e-6, `${v}`);
        }
    });

    it('round-trips object ids through unpack1K', function () {
        for (const id of [0, 1, 1234, 16777215]) {
            const [r, g, b, a] = packDepthToRGBAValues(id / 16777216);
            assert.equal(Math.round(unpack1K({ x: r, y: g, z: b, w: a }, 16777216)), id);
        }
    });

    it('clamps outside ]0, 1[', function () {
        assert.deepEqual(packDepthToRGBAValues(-1), [0, 0, 0, 0]);
        assert.deepEqual(packDepthToRGBAValues(1), [1, 1, 1, 1]);
    });
});
