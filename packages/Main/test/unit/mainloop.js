import assert from 'assert';
import MainLoop from 'Core/MainLoop';

function makeEngine({ initialized }) {
    let resolveReady;
    let rejectReady;
    const ready = new Promise((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
    });
    return {
        engine: { renderer: { xr: { isPresenting: false } }, initialized, ready },
        resolveReady,
        rejectReady,
    };
}

describe('MainLoop', function () {
    const originalRaf = global.requestAnimationFrame;
    const originalConsoleError = console.error;
    let rafCalls;
    let loggedErrors;

    beforeEach(function () {
        rafCalls = 0;
        loggedErrors = [];
        global.requestAnimationFrame = () => { rafCalls++; };
        console.error = (...args) => { loggedErrors.push(args); };
    });

    afterEach(function () {
        global.requestAnimationFrame = originalRaf;
        console.error = originalConsoleError;
    });

    it('requests a frame immediately when the engine is initialized', function () {
        const { engine } = makeEngine({ initialized: true });
        new MainLoop({}, engine).scheduleViewUpdate({}, true);
        assert.equal(rafCalls, 1);
    });

    it('waits for engine.ready before requesting the first frame', async function () {
        const { engine, resolveReady } = makeEngine({ initialized: false });
        const mainLoop = new MainLoop({}, engine);
        mainLoop.scheduleViewUpdate({}, true);
        mainLoop.scheduleViewUpdate({}, true);
        assert.equal(rafCalls, 0);

        resolveReady();
        await engine.ready;
        await Promise.resolve();
        assert.equal(rafCalls, 1);
    });

    it('requests no frame when the engine is disposed before ready resolves', async function () {
        const { engine, resolveReady } = makeEngine({ initialized: false });
        const mainLoop = new MainLoop({}, engine);
        mainLoop.scheduleViewUpdate({}, true);
        engine.disposed = true;

        resolveReady();
        await engine.ready;
        await Promise.resolve();
        assert.equal(rafCalls, 0);
    });

    it('logs the error and requests no frame when engine.ready rejects', async function () {
        const { engine, rejectReady } = makeEngine({ initialized: false });
        const mainLoop = new MainLoop({}, engine);
        mainLoop.scheduleViewUpdate({}, true);

        const error = new Error('init failed');
        rejectReady(error);
        await engine.ready.catch(() => {});
        await Promise.resolve();
        assert.equal(rafCalls, 0);
        assert.equal(loggedErrors.length, 1);
        assert.ok(loggedErrors[0].includes(error));
    });
});
