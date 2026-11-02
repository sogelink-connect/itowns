import assert from 'assert';
import * as THREE from 'three';
import RenderMode from 'Renderer/RenderMode';

describe('RenderMode', function () {
    function modalTree() {
        const root = new THREE.Object3D();
        const child = new THREE.Object3D();
        root.material = { mode: RenderMode.MODES.FINAL };
        child.material = { mode: RenderMode.MODES.FINAL };
        root.add(child);
        return [root, child];
    }

    it('restores the modes after the callback', function () {
        const [root, child] = modalTree();
        const res = RenderMode.scope([root], RenderMode.MODES.DEPTH, () => {
            assert.equal(child.material.mode, RenderMode.MODES.DEPTH);
            return 42;
        });
        assert.equal(res, 42);
        assert.equal(root.material.mode, RenderMode.MODES.FINAL);
        assert.equal(child.material.mode, RenderMode.MODES.FINAL);
    });

    it('restores the modes when the callback throws', function () {
        const [root, child] = modalTree();
        assert.throws(() => RenderMode.scope([root], RenderMode.MODES.DEPTH, () => {
            throw new Error('render failed');
        }), /render failed/);
        assert.equal(root.material.mode, RenderMode.MODES.FINAL);
        assert.equal(child.material.mode, RenderMode.MODES.FINAL);
    });
});
