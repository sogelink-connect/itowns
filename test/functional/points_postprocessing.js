import assert from 'assert';

const URL = 'test/functional/pages/points_postprocessing.html';

async function result() {
    await page.waitForFunction(() => window.pointsPostprocessingResult || window.pointsPostprocessingError, { timeout: 60000 });
    return page.evaluate(() => ({ error: window.pointsPostprocessingError, ...window.pointsPostprocessingResult }));
}

function near(actual, expected, tolerance, label) {
    assert.equal(actual.length, expected.length, label);
    actual.forEach((c, i) => {
        assert.ok(Math.abs(c - expected[i]) <= tolerance, `${label}: ${actual} vs ${expected}`);
    });
}

const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];

function check(res, backend) {
    assert.equal(res.error, undefined);
    assert.equal(res.backend, backend);
    const c = res.cases;
    near(c.flat, RED, 2, 'flat');
    assert.ok(c.edge[0] < 0.9 * 255, `edge: ${c.edge}`);
    near(c.strength0, c.plain, 2, 'strength0');
    assert.ok(c.plain[0] > 0 && c.plain[0] < 255, `plain: ${c.plain}`);
    near(c.occlusion.covered, BLUE, 2, 'occlusion covered');
    near(c.occlusion.occluded, BLUE, 2, 'occlusion occluded');
    assert.ok(c.occlusion.uncovered[2] < 128, `occlusion uncovered: ${c.occlusion.uncovered}`);
    near(c.background, [0, 0, 0, 0], 0, 'background');
    near(c.perspective, RED, 2, 'perspective');
    near(c.single, RED, 3, 'single');
    assert.equal(c.single[3], 255, 'single alpha');
    assert.ok(c.blend[0] > 40 && c.blend[1] > 40, `blend: ${c.blend}`);
    near(c.hqOcclusion, BLUE, 2, 'hq occlusion');
    assert.equal(c.logarithmicDepthBuffer, true, 'logarithmicDepthBuffer');
    assert.ok(c.adaptiveBlend[0] > 40 && c.adaptiveBlend[1] > 40, `adaptive blend: ${c.adaptiveBlend}`);
    assert.deepEqual(c.edl0, c.single, 'edl0');
    assert.equal(c.restored, true, 'restored');
    assert.ok(['FloatType', 'HalfFloatType'].includes(c.attributeType), `attributeType: ${c.attributeType}`);
    assert.equal(res.warnings, 0, 'warnings');
}

describe('points_postprocessing', function _() {
    const title = this.fullTitle();

    before(async () => {
        await enableGLForTest();
    });

    after(async () => {
        disableGLForTest();
    });

    it('renders eye-dome lighting and HQ splats on the WebGL 2 backend', async () => {
        assert.ok(await loadExample(URL, `${title}_webgl2`, { forceWebGL: true }));
        check(await result(), 'webgl');
    });

    it('renders eye-dome lighting and HQ splats on the WebGPU backend', async function () {
        assert.ok(await loadExample(URL, `${title}_webgpu`));
        const hasAdapter = await page.evaluate(async () => Boolean(navigator.gpu && await navigator.gpu.requestAdapter()));
        if (!hasAdapter) {
            this.skip();
        }
        check(await result(), 'webgpu');
    });
});
