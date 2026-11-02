import assert from 'assert';

const URL = 'test/functional/pages/render_view_to_buffer.html';
const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];

async function result() {
    await page.waitForFunction(() => window.readbackResult || window.readbackError, { timeout: 60000 });
    return page.evaluate(() => ({ error: window.readbackError, ...window.readbackResult }));
}

function all(bytes, rgba, count, label) {
    assert.equal(bytes.length, count * 4, `${label}: length`);
    for (let i = 0; i < bytes.length; i += 4) {
        assert.deepEqual(bytes.slice(i, i + 4), rgba, `${label}: pixel ${i / 4}`);
    }
}

// Checks a 5×5 zone whose `visible` pixels (column, row from the bottom) are
// `rgba` and the others, outside the view, are zero.
function edge(bytes, rgba, visible, label) {
    assert.equal(bytes.length, 100, `${label}: length`);
    for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 5; col++) {
            const i = (row * 5 + col) * 4;
            const expected = visible(col, row) ? rgba : [0, 0, 0, 0];
            assert.deepEqual(bytes.slice(i, i + 4), expected, `${label}: pixel (${col}, ${row})`);
        }
    }
}

function check(res, backend) {
    assert.equal(res.error, undefined);
    assert.equal(res.backend, backend);
    all(res.top, RED, 21, 'top-left zone');
    all(res.bottom, BLUE, 21, 'bottom-right zone');
    all(res.straddleFirstRow, BLUE, 5, 'first row is the bottom row');
    all(res.straddleLastRow, RED, 5, 'last row is the top row');
    edge(res.topLeftEdge, RED, (col, row) => col >= 2 && row <= 2, 'zone over the top-left edge');
    edge(res.bottomRightEdge, BLUE, (col, row) => col <= 2 && row >= 2, 'zone over the bottom-right edge');
}

describe('render_view_to_buffer', function _() {
    const title = this.fullTitle();

    before(async () => {
        await enableGLForTest();
    });

    after(async () => {
        disableGLForTest();
    });

    it('reads zones back on the WebGL 2 backend', async () => {
        assert.ok(await loadExample(URL, `${title}_webgl2`, { forceWebGL: true }));
        check(await result(), 'webgl');
    });

    it('reads zones back on the WebGPU backend', async function () {
        assert.ok(await loadExample(URL, `${title}_webgpu`));
        const hasAdapter = await page.evaluate(async () => Boolean(navigator.gpu && await navigator.gpu.requestAdapter()));
        if (!hasAdapter) {
            this.skip();
        }
        check(await result(), 'webgpu');
    });
});
