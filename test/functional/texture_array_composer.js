import assert from 'assert';

const URL = 'test/functional/pages/texture_array_composer.html';

async function result() {
    await page.waitForFunction(() => window.composerResult || window.composerError, { timeout: 30000 });
    return page.evaluate(() => ({ error: window.composerError, ...window.composerResult }));
}

function check(res, backend) {
    assert.equal(res.error, undefined);
    assert.equal(res.backend, backend);
    assert.equal(res.layers.length, 3);
    res.layers.forEach((l, k) => {
        assert.deepEqual(l.composed, l.direct, `layer ${k}`);
        assert.equal(l.composed[0][2], 40 + k * 70, `layer ${k} blue`);
    });
    // Corners differ in red along x and green along y, so a flipped or
    // mirrored layer cannot match the directly sampled source.
    assert.equal(new Set(res.layers[0].composed.map(p => p.join())).size, 4);
    assert.notEqual(res.layers[0].composed[0][1], res.layers[0].composed[2][1], 'top and bottom rows');
    assert.equal(res.single.isArray, true);
    assert.equal(new Set(res.single.composed.map(p => p.join())).size, 4);
    assert.deepEqual(res.single.composed, res.single.direct);
    assert.equal(res.single.composed[0][2], 40 + 70, 'single layer blue');
}

describe('texture_array_composer', function _() {
    const title = this.fullTitle();

    before(async () => {
        await enableGLForTest();
    });

    after(async () => {
        disableGLForTest();
    });

    it('composes layers on the WebGL 2 backend', async () => {
        assert.ok(await loadExample(URL, `${title}_webgl2`, { forceWebGL: true }));
        check(await result(), 'webgl');
    });

    it('composes layers on the WebGPU backend', async function () {
        assert.ok(await loadExample(URL, `${title}_webgpu`));
        const hasAdapter = await page.evaluate(async () => Boolean(navigator.gpu && await navigator.gpu.requestAdapter()));
        if (!hasAdapter) {
            this.skip();
        }
        check(await result(), 'webgpu');
    });
});
