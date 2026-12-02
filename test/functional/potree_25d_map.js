import assert from 'assert';

describe('potree_25d_map', function _() {
    let result;
    before(async () => {
        await enableGLForTest();
        result = await loadExample('examples/potree_25d_map.html', this.fullTitle());
    });

    after(async () => {
        disableGLForTest();
    });

    it('should run', async () => {
        assert.ok(result);
    });

    it('should display points', async function () {
        await waitUntilItownsIsIdle(this.test.fullTitle());
        const count = await page.evaluate(async () =>
            (await view.pickObjectsAt({ x: 200, y: 150 }, 20, 'Melbourne')).length);
        assert.ok(count > 0, `no point picked: ${count}`);
    });
});
