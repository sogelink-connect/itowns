import assert from 'assert';

const URL = 'test/functional/pages/tile_material.html';

async function result() {
    await page.waitForFunction(() => window.tileMaterialResult || window.tileMaterialError, { timeout: 60000 });
    return page.evaluate(() => ({ error: window.tileMaterialError, ...window.tileMaterialResult }));
}

function near(actual, expected, tolerance, label) {
    actual.forEach((c, i) => {
        assert.ok(Math.abs(c - expected[i]) <= tolerance, `${label}: ${actual} vs ${expected}`);
    });
}

function all(pixels, expected, label, tolerance = 1) {
    assert.equal(pixels.length, 16, label);
    pixels.forEach(([x, y, ...px]) => near(px, expected, tolerance, `${label} (${x}, ${y})`));
}

function displaced(pixels, label) {
    const background = pixels.filter(([, , ...px]) => px[3] === 0);
    assert.equal(background.length, 4, `${label}: one empty row`);
    const rows = new Set(background.map(([, y]) => y));
    assert.equal(rows.size, 1, `${label}: empty pixels on one row`);
    assert.ok([0, 3].includes([...rows][0]), `${label}: empty row on an edge`);
    pixels.filter(([, , ...px]) => px[3] !== 0)
        .forEach(([x, y, ...px]) => near(px, [255, 0, 0, 255], 1, `${label} (${x}, ${y})`));
}

const RED = [255, 0, 0, 255];
const GREEN = [0, 255, 0, 255];

function check(res, backend) {
    assert.equal(res.error, undefined);
    assert.equal(res.backend, backend);
    const c = res.cases;
    all(c.diffuse, RED, 'diffuse');
    all(c.layer, GREEN, 'layer');
    all(c.floatLayer, GREEN, 'floatLayer');
    all(c.opacity, [128, 128, 0, 255], 'opacity', 2);
    all(c.order, GREEN, 'order');
    all(c.removeWhite, RED, 'removeWhite');
    all(c.pitX, GREEN, 'pitX');
    all(c.pitY, GREEN, 'pitY');
    all(c.overlay, [0, 0, 255, 255], 'overlay');
    displaced(c.elevation, 'elevation');
    displaced(c.geoid, 'geoid');
    c.depth.forEach(([x, y, d]) => assert.ok(Math.abs(d - 0.49495) < 2e-3, `depth (${x}, ${y}): ${d}`));
    c.id.forEach(([x, y, id]) => assert.equal(id, 1234, `id (${x}, ${y})`));
    all(c.custom, [255, 0, 255, 255], 'custom');
}

describe('tile_material', function _() {
    const title = this.fullTitle();

    before(async () => {
        await enableGLForTest();
    });

    after(async () => {
        disableGLForTest();
    });

    it('renders tiles on the WebGL 2 backend', async () => {
        assert.ok(await loadExample(URL, `${title}_webgl2`, { forceWebGL: true }));
        check(await result(), 'webgl');
    });

    it('renders tiles on the WebGPU backend', async function () {
        assert.ok(await loadExample(URL, `${title}_webgpu`));
        const hasAdapter = await page.evaluate(async () => Boolean(navigator.gpu && await navigator.gpu.requestAdapter()));
        if (!hasAdapter) {
            this.skip();
        }
        check(await result(), 'webgpu');
    });

    it('renders tiles on a WebGPU device without float32-filterable', async function () {
        // Drops the optional feature from every device request, like on
        // adapters that cannot filter 32-bit float textures.
        const onNewDocument = () => {
            const requestDevice = GPUAdapter.prototype.requestDevice;
            GPUAdapter.prototype.requestDevice = function (descriptor = {}) {
                const requiredFeatures = [...(descriptor.requiredFeatures ?? [])]
                    .filter(f => f !== 'float32-filterable');
                return requestDevice.call(this, { ...descriptor, requiredFeatures });
            };
        };
        assert.ok(await loadExample(URL, `${title}_webgpu_unfilterable`, { onNewDocument }));
        const hasAdapter = await page.evaluate(async () => Boolean(navigator.gpu && await navigator.gpu.requestAdapter()));
        if (!hasAdapter) {
            this.skip();
        }
        const res = await result();
        assert.equal(res.float32Filterable, false);
        check(res, 'webgpu');
    });
});
