import assert from 'assert';
import { toBottomUpRows } from 'Renderer/PixelReadback';

function rows(width, height, stride, topDown) {
    const raw = new Uint8Array((height - 1) * stride + width * 4).fill(255);
    for (let r = 0; r < height; r++) {
        const screenRowFromBottom = topDown ? height - 1 - r : r;
        for (let i = 0; i < width * 4; i++) {
            raw[r * stride + i] = screenRowFromBottom * 10 + (i % 4);
        }
    }
    return raw;
}

describe('toBottomUpRows', function () {
    it('keeps a WebGL readback (bottom-up, unpadded)', function () {
        const out = toBottomUpRows(rows(2, 3, 8, false), 2, 3, false);
        assert.deepEqual(Array.from(out), [0, 1, 2, 3, 0, 1, 2, 3, 10, 11, 12, 13, 10, 11, 12, 13, 20, 21, 22, 23, 20, 21, 22, 23]);
    });

    it('flips and unpads a WebGPU readback (top-down, 256-byte rows)', function () {
        const out = toBottomUpRows(rows(3, 2, 256, true), 3, 2, true);
        assert.equal(out.length, 24);
        assert.deepEqual(Array.from(out.slice(0, 12)), [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3]);
        assert.deepEqual(Array.from(out.slice(12)), [10, 11, 12, 13, 10, 11, 12, 13, 10, 11, 12, 13]);
    });

    it('reads a single row whatever its padding', function () {
        const out = toBottomUpRows(new Uint8Array([1, 2, 3, 4]), 1, 1, true);
        assert.deepEqual(Array.from(out), [1, 2, 3, 4]);
    });

    it('writes into the given buffer', function () {
        const target = new Uint8Array(4);
        assert.equal(toBottomUpRows(new Uint8Array([1, 2, 3, 4]), 1, 1, false, target), target);
    });
});
