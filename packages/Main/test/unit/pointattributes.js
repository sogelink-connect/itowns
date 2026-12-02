import assert from 'assert';
import * as THREE from 'three';
import { alignPointAttributes } from 'Utils/PointAttributes';

describe('alignPointAttributes', function () {
    it('expands normalized Uint8 RGB to RGBA', function () {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('color', new THREE.BufferAttribute(new Uint8Array([10, 20, 30, 40, 50, 60]), 3, true));
        alignPointAttributes(geometry);
        const color = geometry.getAttribute('color');
        assert.deepStrictEqual(color.array, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]));
        assert.equal(color.itemSize, 4);
        assert.equal(color.normalized, true);
    });

    it('converts normalized single-channel integers to float', function () {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('intensity', new THREE.BufferAttribute(new Uint16Array([0, 65535]), 1, true));
        geometry.setAttribute('classification', new THREE.BufferAttribute(new Uint8Array([255]), 1, true));
        alignPointAttributes(geometry);
        const intensity = geometry.getAttribute('intensity');
        assert.deepStrictEqual(intensity.array, new Float32Array([0, 1]));
        assert.equal(intensity.normalized, false);
        const classification = geometry.getAttribute('classification');
        assert.deepStrictEqual(classification.array, new Float32Array([1]));
        assert.equal(classification.normalized, false);
    });

    it('converts non-normalized 8/16 bits single-channel integers to float', function () {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('classification', new THREE.BufferAttribute(new Uint8Array([2, 255]), 1));
        geometry.setAttribute('scanAngle', new THREE.BufferAttribute(new Int16Array([-90, 90]), 1));
        alignPointAttributes(geometry);
        const classification = geometry.getAttribute('classification');
        assert.deepStrictEqual(classification.array, new Float32Array([2, 255]));
        assert.equal(classification.normalized, false);
        assert.deepStrictEqual(geometry.getAttribute('scanAngle').array, new Float32Array([-90, 90]));
    });

    it('keeps attributes WebGPU already accepts', function () {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([1, 2, 3]), 3));
        geometry.setAttribute('classification', new THREE.BufferAttribute(new Uint32Array([2]), 1));
        geometry.setAttribute('unique_id', new THREE.BufferAttribute(new Uint8Array([1, 2, 3, 4]), 4, true));
        const before = ['position', 'classification', 'unique_id'].map(name => geometry.getAttribute(name));
        alignPointAttributes(geometry);
        ['position', 'classification', 'unique_id'].forEach((name, i) => {
            assert.strictEqual(geometry.getAttribute(name), before[i]);
        });
    });

    it('returns the geometry', function () {
        const geometry = new THREE.BufferGeometry();
        assert.strictEqual(alignPointAttributes(geometry), geometry);
    });
});
