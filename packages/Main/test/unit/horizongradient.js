import assert from 'assert';
import * as THREE from 'three';
import { ellipsoidSizes } from '@itowns/geographic';
import HorizonGradient from 'Core/Prefab/Globe/HorizonGradient';

describe('HorizonGradient', function () {
    it('uses a node material drawn last at the far plane', function () {
        const scene = new THREE.Scene();
        const gradient = new HorizonGradient(scene);
        assert.ok(gradient.mesh.material.isNodeMaterial);
        assert.ok(gradient.mesh.material.depthNode);
        assert.equal(gradient.mesh.renderOrder, 999);
        assert.equal(gradient.mesh.frustumCulled, false);
        assert.ok(scene.children.includes(gradient.mesh));
    });

    it('updates the TSL uniforms from the camera and the fog', function () {
        const gradient = new HorizonGradient(new THREE.Scene());
        const altitude = 1000;
        const a = ellipsoidSizes.x;
        const view = {
            scene: { fog: new THREE.Fog(0x336699, 1, 1000) },
            camera3D: { position: new THREE.Vector3(a + altitude, 0, 0) },
        };

        gradient.update(view, 0.5);

        const { fogColor, sinHorizon, bandHalfWidth, geodeticUp } = gradient.uniforms;
        assert.ok(fogColor.value.equals(new THREE.Color(0x336699)));
        assert.ok(geodeticUp.value.distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-12);
        const expected = -Math.sqrt(altitude * (2 * a + altitude)) / (a + altitude);
        assert.ok(Math.abs(sinHorizon.value - expected) < 1e-9);
        assert.equal(bandHalfWidth.value, 0.04);
    });

    it('does not update when hidden', function () {
        const gradient = new HorizonGradient(new THREE.Scene());
        gradient.visible = false;
        gradient.update({
            scene: { fog: new THREE.Fog(0xffffff, 1, 10) },
            camera3D: { position: new THREE.Vector3(ellipsoidSizes.x * 2, 0, 0) },
        }, 1);
        assert.equal(gradient.uniforms.sinHorizon.value, 0);
    });
});
