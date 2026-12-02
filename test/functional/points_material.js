import assert from 'assert';

const URL = 'test/functional/pages/points_material.html';

async function result() {
    await page.waitForFunction(() => window.pointsMaterialResult || window.pointsMaterialError, { timeout: 60000 });
    return page.evaluate(() => ({ error: window.pointsMaterialError, ...window.pointsMaterialResult }));
}

function near(actual, expected, tolerance, label) {
    assert.equal(actual.length, expected.length, label);
    actual.forEach((c, i) => {
        assert.ok(Math.abs(c - expected[i]) <= tolerance, `${label}: ${actual} vs ${expected}`);
    });
}

const RED = [255, 0, 0, 255];
const GREEN = [0, 255, 0, 255];

function check(res, backend) {
    assert.equal(res.error, undefined);
    assert.equal(res.backend, backend);
    const c = res.cases;
    near(c.color.center, RED, 0, 'color');
    assert.equal(c.color.lit, 9, 'color lit');
    near(c.colorAlpha, RED, 0, 'colorAlpha');
    near(c.onePixel.center, RED, 0, 'onePixel');
    assert.equal(c.onePixel.lit, 1, 'onePixel lit');
    assert.deepEqual(c.switch, [1, 9, 1], 'switch');
    assert.ok(c.circle.edge[3] > 0, `circle (+4, 0): ${c.circle.edge}`);
    near(c.circle.corner, [0, 0, 0, 0], 0, 'circle (+4, +4)');
    near(c.noColor, [255, 255, 255, 255], 0, 'noColor');
    assert.equal(c.warnings, 0, 'warnings');
    near(c.classification, GREEN, 0, 'classification');
    near(c.hidden, [0, 0, 0, 0], 0, 'hidden');
    near(c.gradient, GREEN, 2, 'gradient');
    near(c.ambientBoost, [128, 128, 128, 255], 3, 'ambientBoost');
    assert.deepEqual(c.attenuated, [7, 3], 'attenuated');
    near(c.adaptive, [18, 9], 1, 'adaptive');
    near(c.picking.picking, [1, 2, 3, 4], 0, 'picking');
    near(c.picking.after, RED, 0, 'picking then color');
}

describe('points_material', function _() {
    const title = this.fullTitle();

    before(async () => {
        await enableGLForTest();
    });

    after(async () => {
        disableGLForTest();
    });

    it('renders points on the WebGL 2 backend', async () => {
        assert.ok(await loadExample(URL, `${title}_webgl2`, { forceWebGL: true }));
        check(await result(), 'webgl');
    });

    it('renders points on the WebGPU backend', async function () {
        assert.ok(await loadExample(URL, `${title}_webgpu`));
        const hasAdapter = await page.evaluate(async () => Boolean(navigator.gpu && await navigator.gpu.requestAdapter()));
        if (!hasAdapter) {
            this.skip();
        }
        check(await result(), 'webgpu');
    });
});
