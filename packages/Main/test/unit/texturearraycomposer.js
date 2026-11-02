import assert from 'assert';
import * as THREE from 'three';
import { composeTextureArray } from 'Renderer/TextureArrayComposer';

function spyRenderer(backend = {}) {
    const previous = new THREE.RenderTarget(1, 1);
    const calls = [];
    return {
        previous,
        calls,
        backend,
        xr: { enabled: true },
        getRenderTarget: () => previous,
        getActiveCubeFace: () => 2,
        getActiveMipmapLevel: () => 1,
        setRenderTarget(rt, layer = 0, mip = 0) { calls.push(['target', rt, layer, mip, this.xr.enabled]); },
        render(object) { calls.push(['render', object]); },
    };
}

function texture(params = {}) {
    return Object.assign(new THREE.Texture(), params);
}

describe('TextureArrayComposer', function () {
    it('returns null when count is 0', function () {
        assert.equal(composeTextureArray(4, 4, 0, [], 16, spyRenderer()), null);
    });

    it('renders each texture into its own layer and restores the renderer', function () {
        const renderer = spyRenderer();
        const rt = composeTextureArray(4, 4, 3, [{ textures: [texture(), texture()] }, { textures: [texture()] }], 16, renderer);
        const targets = renderer.calls.filter(c => c[0] === 'target');
        assert.deepEqual(targets.slice(0, 3).map(c => [c[1], c[2]]), [[rt, 0], [rt, 1], [rt, 2]]);
        assert.equal(renderer.calls.filter(c => c[0] === 'render').length, 3);
        assert.deepEqual(targets[3].slice(1, 4), [renderer.previous, 2, 1]);
        assert.equal(rt.depth, 3);
        assert.equal(rt.texture.image.depth, 3);
    });

    it('keeps the layer index of skipped entries', function () {
        const renderer = spyRenderer();
        const rt = composeTextureArray(4, 4, 3, [{ textures: [texture(), {}, texture()] }], 16, renderer);
        const layers = renderer.calls.filter(c => c[0] === 'target' && c[1] === rt).map(c => c[2]);
        assert.deepEqual(layers, [0, 2]);
    });

    it('stops at max layers', function () {
        const renderer = spyRenderer();
        composeTextureArray(4, 4, 2, [{ textures: [texture(), texture(), texture()] }], 2, renderer);
        assert.equal(renderer.calls.filter(c => c[0] === 'render').length, 2);
    });

    it('produces an array texture even with a single layer', function () {
        const rt = composeTextureArray(4, 4, 1, [{ textures: [texture()] }], 16, spyRenderer());
        assert.equal(rt.texture.isArrayTexture, true);
        assert.equal(rt.depthBuffer, false);
    });

    it('attaches a single layer as an array layer on the WebGL backend (framebufferTextureLayer needs isRenderTarget3D or depth > 1)', function () {
        const rt = composeTextureArray(4, 4, 1, [{ textures: [texture()] }], 16, spyRenderer({ isWebGLBackend: true }));
        assert.equal(rt.isRenderTarget3D, true);
        assert.equal(rt.depth, 1);
    });

    it('does not flag the target as 3D on the WebGPU backend (it would get a 3d attachment view)', function () {
        const rt = composeTextureArray(4, 4, 1, [{ textures: [texture()] }], 16, spyRenderer({ isWebGPUBackend: true }));
        assert.notEqual(rt.isRenderTarget3D, true);
    });

    it('does not copy internalFormat', function () {
        const rt = composeTextureArray(4, 4, 1, [{ textures: [texture({ internalFormat: 'R32F' })] }], 16, spyRenderer());
        assert.equal(rt.texture.internalFormat, null);
    });

    it('uses a distinct copy quad per texture kind', function () {
        const renderer = spyRenderer();
        const float = new THREE.DataTexture(new Float32Array(16), 4, 4, THREE.RedFormat, THREE.FloatType);
        composeTextureArray(4, 4, 1, [{ textures: [float] }], 16, renderer);
        composeTextureArray(4, 4, 1, [{ textures: [texture()] }], 16, renderer);
        composeTextureArray(4, 4, 1, [{ textures: [texture()] }], 16, renderer);
        const [floatQuad, colorQuad, colorQuad2] = renderer.calls.filter(c => c[0] === 'render').map(c => c[1]);
        assert.notEqual(floatQuad, colorQuad);
        assert.notEqual(floatQuad.material, colorQuad.material);
        assert.equal(colorQuad, colorQuad2);
    });

    it('copies sampling parameters from the first texture', function () {
        const first = texture({
            magFilter: THREE.NearestFilter,
            minFilter: THREE.NearestFilter,
            wrapS: THREE.RepeatWrapping,
            wrapT: THREE.MirroredRepeatWrapping,
            format: THREE.RedFormat,
            type: THREE.FloatType,
            anisotropy: 16,
            premultiplyAlpha: true,
        });
        const rt = composeTextureArray(4, 4, 2, [{ textures: [first, texture()] }], 16, spyRenderer());
        for (const key of ['magFilter', 'minFilter', 'wrapS', 'wrapT', 'format', 'type', 'anisotropy', 'premultiplyAlpha']) {
            assert.equal(rt.texture[key], first[key], key);
        }
    });

    it('disables XR while composing and restores it', function () {
        const renderer = spyRenderer();
        composeTextureArray(4, 4, 1, [{ textures: [texture()] }], 16, renderer);
        assert.equal(renderer.calls[0][4], false);
        assert.equal(renderer.xr.enabled, true);
    });
});
