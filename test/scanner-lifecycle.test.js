// Camera lifecycle and read loop, driven step by step with a fake camera,
// fake video frames and a fake decode worker. Each test reproduces one
// sequence of events that once went wrong.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { QrCameraScanner } from '../src/scanner.js';

/** Lets pending promise callbacks run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** The same, and timers those callbacks set. */
const settled = () => settle().then(settle);

let env;

class FakeTrack {
    /**
     * @param {string} [label]
     * @param {string | null} [facingMode]
     * @param {{ torch?: boolean, stuckTorch?: boolean }} [features] torch: has one;
     *   stuckTorch: ignores torch: false, like some real cameras
     */
    constructor(label = 'Back Camera', facingMode = 'environment', { torch = false, stuckTorch = false } = {}) {
        this.label = label;
        this.facingMode = facingMode;
        this.hasTorch = torch;
        this.stuckTorch = stuckTorch;
        this.torch = false;
        this.stopped = false;
        /** Like EventTarget: several listeners per type, removed by function. */
        this.listeners = new Map();
    }

    stop() {
        this.stopped = true; // a real track does not fire 'ended' on stop()
    }

    getSettings() {
        const settings = this.facingMode ? { facingMode: this.facingMode } : {};
        if (this.hasTorch) settings.torch = this.torch;
        return settings;
    }

    getCapabilities() {
        return this.hasTorch ? { torch: true } : {};
    }

    async applyConstraints({ advanced = [] } = {}) {
        for (const set of advanced) {
            if ('torch' in set && !(this.stuckTorch && set.torch === false)) this.torch = set.torch;
        }
    }

    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(fn);
    }

    removeEventListener(type, fn) {
        const set = this.listeners.get(type);
        if (set) set.delete(fn);
    }

    end() {
        for (const fn of this.listeners.get('ended') || []) fn();
    }
}

class FakeStream {
    constructor(track) {
        this.track = track;
    }

    getTracks() {
        return [this.track];
    }

    getVideoTracks() {
        return [this.track];
    }
}

function fakeVideo() {
    const callbacks = new Map();
    let next = 1;
    return {
        callbacks,
        style: {},
        srcObject: null,
        videoWidth: 640,
        videoHeight: 480,
        readyState: 4,
        playError: null,
        setAttribute() {},
        async play() {
            if (this.playError) throw this.playError;
        },
        requestVideoFrameCallback(fn) {
            const id = next++;
            callbacks.set(id, fn);
            return id;
        },
        cancelVideoFrameCallback(id) {
            callbacks.delete(id);
        },
        /** Presents one frame: runs the pending frame callbacks. */
        frame() {
            const pending = [...callbacks.values()];
            callbacks.clear();
            pending.forEach((fn) => fn());
        },
    };
}

/**
 * A decode worker whose decode replies are released by hand.
 * @param {{ failInit?: boolean | number, holdInit?: boolean }} [spec] failInit: how many
 *   starts fail (true: all); holdInit: starts are answered by releaseInit()
 */
function fakeWorkerFactory({ failInit = false, holdInit = false } = {}) {
    let failuresLeft = failInit === true ? Infinity : Number(failInit);
    const state = { inFlight: 0, maxInFlight: 0, decodes: [], result: null, holdInit, inits: [] };
    const factory = () => ({
        postMessage(message) {
            if (message.type === 'init') {
                const fails = failuresLeft-- > 0;
                const answer = () => this.onmessage({
                    data: fails ? { id: message.id, error: 'wasm 404' } : { id: message.id, engine: 'zxing', acceptsBitmap: true },
                });
                if (state.holdInit) state.inits.push(answer); else queueMicrotask(answer);
                return;
            }
            state.inFlight++;
            state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
            state.decodes.push(() => {
                state.inFlight--;
                const results = state.results || (state.result ? [state.result] : []);
                this.onmessage({ data: { id: message.id, results, luma: null, engine: 'zxing', acceptsBitmap: true } });
            });
        },
        terminate() {},
    });
    return {
        factory,
        state,
        release: () => state.decodes.splice(0).forEach((reply) => reply()),
        releaseInit: () => state.inits.splice(0).forEach((answer) => answer()),
    };
}

beforeEach(() => {
    const listeners = new Set();
    env = {
        opened: [],
        nextOpen: null,
        listeners,
        /** Opens are held until released, to interleave events with a camera that is still opening. */
        holdOpens: false,
        held: [],
        /** Times the camera was asked for. */
        requests: 0,
        /** What the next opens give, in order (a FakeTrack or an Error); then nextOpen, then a default track. */
        script: [],
        /** A scanner to destroy after the test, also when the test failed (its timers would keep the process alive). */
        sampled: null,
    };
    globalThis.document = {
        hidden: false,
        addEventListener: (type, fn) => listeners.add(fn),
        removeEventListener: (type, fn) => listeners.delete(fn),
    };
    env.crops = [];
    globalThis.createImageBitmap = async (source, x, y, width, height) => {
        env.crops.push({ x, y, width, height });
        return { close() {} };
    };
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
        configurable: true,
        value: {
            getSupportedConstraints: () => ({}),
            getUserMedia: (constraints) => new Promise((resolve, reject) => {
                env.requests++;
                const scripted = env.script.length ? env.script.shift() : env.nextOpen;
                env.nextOpen = null;
                const open = () => {
                    if (scripted instanceof Error) {
                        reject(scripted);
                        return;
                    }
                    const wanted = constraints.video.facingMode && constraints.video.facingMode.ideal;
                    const track = scripted || new FakeTrack('Camera', wanted || 'environment');
                    env.opened.push({ track, constraints });
                    resolve(new FakeStream(track));
                };
                if (env.holdOpens) env.held.push(open); else open();
            }),
        },
    });
});

afterEach(() => {
    if (env.sampled) env.sampled.destroy();
    delete globalThis.document;
    delete globalThis.createImageBitmap;
    delete globalThis.navigator.mediaDevices;
});

function setHidden(hidden) {
    globalThis.document.hidden = hidden;
    env.listeners.forEach((fn) => fn());
}

function liveTracks() {
    return env.opened.filter(({ track }) => !track.stopped).length;
}

test('the page hidden while the camera is opening: released, reopened when shown', async () => {
    const video = fakeVideo();
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory });
    env.holdOpens = true;
    const started = scanner.start();
    await settle();
    setHidden(true);
    env.held.shift()();
    await started;
    assert.equal(liveTracks(), 0, 'no camera while hidden');

    env.holdOpens = false;
    setHidden(false);
    await settle();
    assert.equal(liveTracks(), 1, 'camera back when shown');
    scanner.destroy();
    assert.equal(liveTracks(), 0);
});

test('start() while a read is in flight keeps one read at a time', async () => {
    const video = fakeVideo();
    const worker = fakeWorkerFactory();
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: worker.factory, maxScansPerSecond: 120 });
    await scanner.start();
    await settle();
    video.frame();
    await settle();
    assert.equal(worker.state.inFlight, 1);

    await scanner.start();
    await new Promise((resolve) => setTimeout(resolve, 20)); // past the read throttle
    video.frame();
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 20));
    video.frame();
    await settle();
    assert.equal(worker.state.maxInFlight, 1);
    worker.release();
    scanner.destroy();
});

test('a region function that throws is reported and reading goes on', async () => {
    const video = fakeVideo();
    const errors = [];
    let fail = true;
    const worker = fakeWorkerFactory();
    const scanner = new QrCameraScanner(video, () => {}, {
        workerFactory: worker.factory,
        maxScansPerSecond: 120,
        region: () => {
            if (fail) throw new Error('region gone');
            return { x: 0, y: 0, width: 100, height: 100 };
        },
        onError: (error) => errors.push(error.message),
    });
    await scanner.start();
    video.frame();
    await settle();
    assert.ok(errors.includes('region gone'));
    fail = false;
    await new Promise((resolve) => setTimeout(resolve, 20));
    video.frame();
    await settle();
    assert.equal(worker.state.inFlight, 1, 'still reading');
    worker.release();
    scanner.destroy();
});

test('an onError that throws does not stop reading', async () => {
    const video = fakeVideo();
    const worker = fakeWorkerFactory();
    worker.state.result = { data: 'x', format: 'qr_code', cornerPoints: [] };
    const scanner = new QrCameraScanner(video, () => {
        throw new Error('handler bug');
    }, {
        workerFactory: worker.factory,
        maxScansPerSecond: 120,
        onError: () => {
            throw new Error('onError bug');
        },
    });
    await scanner.start();
    video.frame();
    await settle();
    worker.release();
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 20));
    video.frame();
    await settle();
    assert.equal(worker.state.inFlight, 1, 'still reading');
    worker.release();
    scanner.destroy();
});

test('a rejected promise from onDecode goes to onError', async () => {
    const video = fakeVideo();
    const worker = fakeWorkerFactory();
    worker.state.result = { data: 'x', format: 'qr_code', cornerPoints: [] };
    const errors = [];
    const scanner = new QrCameraScanner(video, async () => {
        throw new Error('save failed');
    }, { workerFactory: worker.factory, onError: (error) => errors.push(error.message) });
    await scanner.start();
    video.frame();
    await settle();
    worker.release();
    await settle();
    assert.ok(errors.includes('save failed'));
    scanner.destroy();
});

test('destroy() while the camera is opening: the camera is let go', async () => {
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    env.holdOpens = true;
    const started = scanner.start();
    await settle();
    scanner.destroy();
    env.held.shift()();
    await started;
    assert.equal(liveTracks(), 0);
});

test('a start that fails after the camera opened leaves it off', async () => {
    const video = fakeVideo();
    video.playError = new DOMException('play() failed', 'NotAllowedError');
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory });
    await assert.rejects(scanner.start(), /play\(\) failed/);
    assert.equal(liveTracks(), 0);
    assert.equal(video.srcObject, null);
});

test('an older failing start() does not switch off a newer one', async () => {
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    env.nextOpen = new DOMException('denied', 'NotAllowedError');
    const first = scanner.start();
    const second = scanner.start();
    await assert.rejects(first);
    await second;
    assert.equal(liveTracks(), 1, 'the second start keeps its camera');
    scanner.destroy();
});

test('a decoder that cannot load turns the camera off and tells onError once', async () => {
    const video = fakeVideo();
    const errors = [];
    const scanner = new QrCameraScanner(video, () => {}, {
        workerFactory: fakeWorkerFactory({ failInit: true }).factory,
        onError: (error) => errors.push(error.message),
    });
    await scanner.start();
    await assert.rejects(scanner.decoderReady(), /wasm 404/);
    video.frame();
    await settle();
    assert.equal(liveTracks(), 0, 'camera off');
    assert.equal(errors.filter((m) => /wasm 404/.test(m)).length, 1);
    assert.equal(video.callbacks.size, 0, 'no further read scheduled');
});

test('a camera that goes away by itself is reported and can be started again', async () => {
    const video = fakeVideo();
    const errors = [];
    const scanner = new QrCameraScanner(video, () => {}, {
        workerFactory: fakeWorkerFactory().factory,
        onError: (error) => errors.push(error.name),
    });
    await scanner.start();
    env.opened[0].track.end();
    assert.deepEqual(errors, ['NotReadableError']);
    assert.equal(scanner.track, null);
    assert.equal(video.srcObject, null);
    await scanner.start();
    assert.equal(liveTracks(), 1);
    scanner.destroy();
});

test('setCamera mirrors by the new camera, not the old one', async () => {
    const video = fakeVideo();
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory });
    env.nextOpen = new FakeTrack('Integrated Camera', null); // a webcam that reports no facing mode
    await scanner.start();
    assert.equal(scanner.facingMode, 'environment');
    env.nextOpen = new FakeTrack('Integrated Camera', null);
    await scanner.setCamera('user');
    assert.equal(scanner.facingMode, 'user');
    assert.equal(video.style.transform, 'scaleX(-1)');
    scanner.destroy();
});

test('overlapping camera switches run one after the other; the last one wins', async () => {
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    await scanner.start();
    env.holdOpens = true;
    const switches = Promise.all([scanner.setCamera('user'), scanner.setCamera('environment')]);
    await settle();
    // Without the queue both opens would wait at once and the reverse answer
    // order would leave the first switch's camera. With it, only one waits.
    assert.equal(env.held.length, 1, 'one open at a time');
    while (env.held.length) {
        env.held.pop()();
        await settle();
    }
    await switches;
    const asked = env.opened.slice(1).map(({ constraints }) => constraints.video.facingMode.ideal);
    assert.deepEqual(asked, ['user', 'environment'], 'opened in the order asked');
    assert.equal(liveTracks(), 1, 'exactly one camera open');
    assert.equal(scanner.facingMode, 'environment', 'the last switch wins');
    scanner.destroy();
});

test('a failed switch with no camera left: no camera, an empty video, no read waiting', async () => {
    const video = fakeVideo();
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory });
    await scanner.start();
    env.script.push(new DOMException('gone', 'NotFoundError'), new DOMException('gone', 'NotFoundError'));
    await assert.rejects(scanner.setCamera('user'), /gone/);
    assert.equal(scanner.track, null);
    assert.equal(video.srcObject, null);
    assert.equal(video.callbacks.size, 0, 'no read scheduled on the dead picture');
    assert.equal(liveTracks(), 0);
    scanner.destroy();
});

// --- hidden page, failed switches, torch and scan area ----------------------

/** Waits past the read throttle at maxScansPerSecond 120. */
const pastThrottle = () => new Promise((resolve) => setTimeout(resolve, 12));

test('a start that fails while hidden does not block the next start', async () => {
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    env.holdOpens = true;
    env.script.push(new DOMException('denied', 'NotAllowedError'));
    const first = scanner.start();
    await settle();
    setHidden(true);
    env.held.shift()();
    await assert.rejects(first);
    setHidden(false);
    env.holdOpens = false;
    await scanner.start();
    assert.equal(liveTracks(), 1);
    scanner.destroy();
});

test('no camera is asked for while the page is hidden', async () => {
    globalThis.document.hidden = true;
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    await scanner.start();
    assert.equal(env.requests, 0, 'getUserMedia not called while hidden');
    setHidden(false);
    await settle();
    assert.equal(liveTracks(), 1, 'opened once shown');
    scanner.destroy();
});

test('a user stop() is kept when the tab comes back', async () => {
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    await scanner.start();
    scanner.stop();
    setHidden(true);
    setHidden(false);
    await settle();
    assert.equal(liveTracks(), 0);
    scanner.destroy();
});

test('a decoder that fails during a cancelled read is still reported', async () => {
    const video = fakeVideo();
    const worker = fakeWorkerFactory();
    const errors = [];
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: worker.factory, onError: (e) => errors.push(e.message) });
    await scanner.start();
    video.frame();
    await settle();
    assert.equal(worker.state.inFlight, 1);
    scanner.pause(); // the read in flight is now stale
    scanner._decoder._worker.onerror({ message: 'worker crashed' }); // crashes before answering
    await settle();
    assert.ok(errors.includes('worker crashed'), 'reported');
    assert.equal(liveTracks(), 0, 'camera off');
});

test('setCamera falls back to the previous camera and keeps reading', async () => {
    const video = fakeVideo();
    const worker = fakeWorkerFactory();
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: worker.factory, maxScansPerSecond: 120 });
    await scanner.start();
    env.script.push(new DOMException('no front camera', 'NotFoundError'));
    await assert.rejects(scanner.setCamera('user'), /no front camera/);
    assert.equal(liveTracks(), 1, 'the previous camera is back');
    assert.equal(scanner.facingMode, 'environment');
    await pastThrottle();
    video.frame();
    await settle();
    assert.equal(worker.state.inFlight, 1, 'reading again');
    worker.release();
    scanner.destroy();
});

test('setCamera does not reopen the previous camera after stop()', async () => {
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    await scanner.start();
    const before = env.requests;
    env.holdOpens = true;
    env.script.push(new DOMException('gone', 'NotFoundError'));
    const switching = scanner.setCamera('user');
    await settle();
    scanner.stop();
    env.held.shift()();
    await assert.rejects(switching);
    assert.equal(env.requests, before + 1, 'only the failed switch asked for a camera');
    assert.equal(liveTracks(), 0);
    scanner.destroy();
});

test('toggleTorch twice quickly ends where it started', async () => {
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    env.nextOpen = new FakeTrack('Back Camera', 'environment', { torch: true });
    await scanner.start();
    await Promise.all([scanner.toggleTorch(), scanner.toggleTorch()]);
    assert.equal(scanner.isTorchOn(), false);
    scanner.destroy();
});

test('a torch-off reopen that fails is reported and rethrown', async () => {
    const errors = [];
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, {
        workerFactory: fakeWorkerFactory().factory,
        onError: (e) => errors.push(e.name),
    });
    env.nextOpen = new FakeTrack('Back Camera', 'environment', { torch: true, stuckTorch: true });
    await scanner.start();
    assert.equal(await scanner.setTorch(true), true);
    env.script.push(new DOMException('taken', 'NotReadableError'));
    await assert.rejects(scanner.setTorch(false));
    assert.deepEqual(errors, ['NotReadableError']);
    assert.equal(scanner.track, null);
    scanner.destroy();
});

test('a code held up is delivered once through the scanner; a declined one again', async () => {
    const video = fakeVideo();
    const worker = fakeWorkerFactory();
    worker.state.result = { data: 'ticket-1', format: 'qr_code', cornerPoints: [] };
    const delivered = [];
    let decline = true;
    const scanner = new QrCameraScanner(video, (result) => {
        delivered.push(result.data);
        if (decline) return false;
    }, { workerFactory: worker.factory, maxScansPerSecond: 120, repeatQuietMs: 5000 });
    await scanner.start();
    for (let i = 0; i < 6; i++) {
        if (i === 2) decline = false;
        await pastThrottle();
        video.frame();
        await settle();
        worker.release();
        await settle();
    }
    assert.deepEqual(delivered, ['ticket-1', 'ticket-1', 'ticket-1'], 'declined twice, accepted once, then quiet');
    scanner.destroy();
});

test('the scan area is cropped and results come back in picture coordinates', async () => {
    const video = fakeVideo();
    const worker = fakeWorkerFactory();
    worker.state.result = { data: 'x', format: 'qr_code', cornerPoints: [{ x: 1, y: 2 }, { x: 11, y: 2 }] };
    const results = [];
    const scanner = new QrCameraScanner(video, (result) => { results.push(result); }, {
        workerFactory: worker.factory,
        region: () => ({ x: 100, y: 50, width: 200, height: 150 }),
    });
    await scanner.start();
    video.frame();
    await settle();
    worker.release();
    await settle();
    assert.deepEqual(env.crops[0], { x: 100, y: 50, width: 200, height: 150 });
    assert.deepEqual(results[0].cornerPoints, [{ x: 101, y: 52 }, { x: 111, y: 52 }]);
    scanner.destroy();
});

test('with no region the whole picture is read; centerRegionShare reads a middle square', async () => {
    const whole = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    await whole.start();
    assert.deepEqual(whole.scanRegion(), { x: 0, y: 0, width: 640, height: 480 });
    whole.destroy();

    const middle = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory, centerRegionShare: 0.5 });
    await middle.start();
    assert.deepEqual(middle.scanRegion(), { x: 200, y: 120, width: 240, height: 240 });
    middle.destroy();
});

test('no read while the video has no frame yet; reads are rate-limited', async () => {
    const video = fakeVideo();
    video.readyState = 1; // HAVE_METADATA: nothing to draw yet
    const worker = fakeWorkerFactory();
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: worker.factory, maxScansPerSecond: 5 });
    await scanner.start();
    video.frame();
    await settle();
    assert.equal(env.crops.length, 0, 'not read before a frame exists');
    video.readyState = 4;
    video.frame();
    await settle();
    worker.release();
    await settle();
    assert.equal(env.crops.length, 1);
    video.frame(); // 200 ms have not passed: throttled, not read
    await settle();
    assert.equal(env.crops.length, 1, 'rate-limited');
    scanner.destroy();
});

test('the facing mode reported by the camera wins over the one asked for', async () => {
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    env.nextOpen = new FakeTrack('Camera', 'user'); // asked for the back camera, got the front one
    await scanner.start();
    assert.equal(scanner.facingMode, 'user');
    scanner.destroy();
});

/**
 * A running scanner whose picture rate is sampled by hand: sample(frames)
 * moves the clock one second on and gives the video that frame count.
 */
async function sampledScanner(t, options) {
    let now = 0;
    let frames = 0;
    t.mock.method(performance, 'now', () => now);
    t.mock.timers.enable({ apis: ['setInterval'] });
    const video = fakeVideo();
    video.getVideoPlaybackQuality = () => ({ totalVideoFrames: frames });
    const scanner = new QrCameraScanner(video, () => {}, {
        workerFactory: fakeWorkerFactory().factory,
        slowFps: 8,
        slowForMs: 0,
        slowCheckIntervalMs: 1000,
        ...options,
    });
    env.sampled = scanner;
    await scanner.start();
    return {
        scanner,
        sample(total) {
            frames = total;
            now += 1000;
            t.mock.timers.tick(1000);
        },
    };
}

test('a camera delivering too few pictures is reported slow, back to speed, and reset on stop', async (t) => {
    const changes = [];
    const { scanner, sample } = await sampledScanner(t, { onSlowChange: (slow) => changes.push(slow) });

    sample(3); // 3 a second
    assert.deepEqual(changes, [true]);
    assert.equal(scanner.isSlow, true);
    sample(33);
    assert.deepEqual(changes, [true, false]);
    sample(33); // no new pictures at all
    assert.equal(scanner.isSlow, true);

    scanner.stop();
    assert.equal(scanner.isSlow, false, 'no camera, not slow');
    assert.deepEqual(changes, [true, false, true, false]);
    sample(34);
    assert.equal(changes.length, 4, 'no sampling after stop');
});

test('a browser that never counts camera pictures (Firefox) does not make the camera slow', async (t) => {
    const changes = [];
    const { scanner, sample } = await sampledScanner(t, { onSlowChange: (slow) => changes.push(slow), collectStats: true });
    for (let i = 0; i < 10; i++) sample(0);
    assert.deepEqual(changes, []);
    assert.equal(scanner.isSlow, false);
    assert.equal(scanner.stats().cameraFps, null, 'unknown, not 0');
});

test('without onSlowChange or collectStats the picture rate is not sampled', async () => {
    const video = fakeVideo();
    let sampled = 0;
    video.getVideoPlaybackQuality = () => {
        sampled++;
        return { totalVideoFrames: 0 };
    };
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory, slowCheckIntervalMs: 100 });
    await scanner.start();
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(sampled, 0);
    scanner.destroy();
});

test('several codes in one frame: the camera scanner reports the first, one per read', async () => {
    const video = fakeVideo();
    const worker = fakeWorkerFactory();
    worker.state.results = [
        { data: 'first', format: 'qr_code', cornerPoints: [] },
        { data: 'second', format: 'qr_code', cornerPoints: [] },
    ];
    const delivered = [];
    const scanner = new QrCameraScanner(video, (result) => { delivered.push(result.data); }, { workerFactory: worker.factory });
    await scanner.start();
    video.frame();
    await settle();
    worker.release();
    await settle();
    assert.deepEqual(delivered, ['first']);
    scanner.destroy();
});

// --- failures, retries and what an app calls from its callbacks -------------

test('start() from onError, after the decoder failed, starts again', async () => {
    const errors = [];
    const worker = fakeWorkerFactory({ failInit: 1 });
    let retried = null;
    const video = fakeVideo();
    const scanner = new QrCameraScanner(video, () => {}, {
        workerFactory: worker.factory,
        maxScansPerSecond: 120,
        onError: (error) => {
            errors.push(error.message);
            assert.equal(scanner.track, null, 'the camera is already off when onError is told');
            retried = scanner.start();
        },
    });
    await scanner.start();
    video.frame();
    await settle();
    await retried;
    assert.deepEqual(errors, ['wasm 404']);
    await pastThrottle();
    assert.equal(liveTracks(), 1, 'the retry keeps its camera');
    video.frame();
    await settle();
    assert.equal(worker.state.inFlight, 1, 'and reads');
    worker.release();
    scanner.destroy();
});

test('start() from decoderReady().catch(), with a read waiting for the decoder, starts again', async () => {
    const worker = fakeWorkerFactory({ failInit: 1, holdInit: true });
    const video = fakeVideo();
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: worker.factory, maxScansPerSecond: 120 });
    await scanner.start();
    const retried = scanner.decoderReady().catch(() => scanner.start());
    video.frame(); // this read waits for the decoder
    worker.state.holdInit = false;
    worker.releaseInit();
    await retried;
    await pastThrottle();
    assert.equal(liveTracks(), 1);
    video.frame();
    await settle();
    assert.equal(worker.state.inFlight, 1);
    worker.release();
    scanner.destroy();
});

test('a worker that crashes while a frame is read: start() from onError starts again', async () => {
    const worker = fakeWorkerFactory();
    const video = fakeVideo();
    let retried = null;
    const scanner = new QrCameraScanner(video, () => {}, {
        workerFactory: worker.factory,
        onError: () => { retried = scanner.start(); },
    });
    await scanner.start();
    video.frame();
    await settle();
    scanner._decoder._worker.onerror({ message: 'worker crashed' });
    await settle();
    await retried;
    assert.equal(liveTracks(), 1);
    scanner.destroy();
});

test('a decoder that cannot load while paused still turns the camera off and tells onError once', async () => {
    const errors = [];
    const worker = fakeWorkerFactory({ failInit: true, holdInit: true });
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, {
        workerFactory: worker.factory,
        onError: (error) => errors.push(error.message),
    });
    await scanner.start();
    scanner.pause();
    worker.releaseInit();
    await settled();
    assert.equal(liveTracks(), 0);
    assert.deepEqual(errors, ['wasm 404']);
    scanner.destroy();
});

/** Reads `count` frames, one after the other, each answered at once. */
async function readFrames(video, worker, count) {
    for (let i = 0; i < count; i++) {
        await pastThrottle();
        video.frame();
        await settle();
        worker.release();
        await settle();
    }
}

test('forgetLastCode() inside onDecode: that code is reported again, the one before stays quiet', async () => {
    const video = fakeVideo();
    const worker = fakeWorkerFactory();
    const delivered = [];
    let failing = true;
    const scanner = new QrCameraScanner(video, (result) => {
        delivered.push(result.data);
        if (result.data === 'b' && failing) scanner.forgetLastCode();
    }, { workerFactory: worker.factory, maxScansPerSecond: 120, repeatQuietMs: 5000 });
    const show = (data) => { worker.state.result = { data, format: 'qr_code', cornerPoints: [] }; };
    await scanner.start();
    show('a');
    await readFrames(video, worker, 1);
    show('b');
    await readFrames(video, worker, 2);
    assert.deepEqual(delivered, ['a', 'b', 'b']);
    failing = false;
    await readFrames(video, worker, 2);
    assert.deepEqual(delivered, ['a', 'b', 'b', 'b'], 'handled now: quiet');
    show('a');
    await readFrames(video, worker, 1);
    assert.equal(delivered.length, 4, 'a was not forgotten');

    scanner.forgetLastCode(); // later, e.g. from a "try again" button: the last code handled is b
    show('b');
    await readFrames(video, worker, 2);
    assert.deepEqual(delivered.slice(4), ['b']);
    scanner.destroy();
});

test('forgetLastCode() from onError, when onDecode threw: the code is reported again', async () => {
    const video = fakeVideo();
    const worker = fakeWorkerFactory();
    worker.state.result = { data: 'x', format: 'qr_code', cornerPoints: [] };
    let calls = 0;
    const scanner = new QrCameraScanner(video, () => {
        calls++;
        throw new Error('handling failed');
    }, { workerFactory: worker.factory, maxScansPerSecond: 120, repeatQuietMs: 5000, onError: () => scanner.forgetLastCode() });
    await scanner.start();
    await readFrames(video, worker, 3);
    assert.equal(calls, 3);
    scanner.destroy();
});

test('stop() while the camera is asked for, then the user refuses: start() resolves', async () => {
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    env.holdOpens = true;
    env.script.push(new DOMException('denied', 'NotAllowedError'));
    const started = scanner.start();
    await settle();
    scanner.stop();
    env.held.shift()();
    await started;
    assert.equal(liveTracks(), 0);
    scanner.destroy();
});

test('a running camera is released while the page is hidden, and reads again when shown', async () => {
    const video = fakeVideo();
    const worker = fakeWorkerFactory();
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: worker.factory, maxScansPerSecond: 120 });
    await scanner.start();
    setHidden(true);
    assert.equal(liveTracks(), 0);
    assert.equal(video.srcObject, null);
    setHidden(false);
    await settle();
    assert.equal(liveTracks(), 1);
    video.frame();
    await settle();
    assert.equal(worker.state.inFlight, 1, 'reading again');
    worker.release();
    scanner.destroy();
});

test('a camera that cannot be reopened when the page is shown is reported', async () => {
    const errors = [];
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory, onError: (e) => errors.push(e.name) });
    await scanner.start();
    setHidden(true);
    env.script.push(new DOMException('taken', 'NotReadableError'));
    setHidden(false);
    await settle();
    assert.deepEqual(errors, ['NotReadableError']);
    scanner.destroy();
});

test('releaseWhenHidden: false keeps the camera on; undefined counts as the default', async () => {
    const kept = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory, releaseWhenHidden: false });
    await kept.start();
    setHidden(true);
    assert.equal(liveTracks(), 1);
    kept.destroy();
    setHidden(false);

    const released = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory, releaseWhenHidden: undefined, camera: undefined });
    await released.start();
    assert.deepEqual(env.opened[1].constraints.video.facingMode, { ideal: 'environment' });
    setHidden(true);
    assert.equal(liveTracks(), 0);
    released.destroy();
});

test('pause() stops reading and drops a read in flight; resume() reads again', async () => {
    const video = fakeVideo();
    const worker = fakeWorkerFactory();
    worker.state.result = { data: 'x', format: 'qr_code', cornerPoints: [] };
    const delivered = [];
    const scanner = new QrCameraScanner(video, (result) => { delivered.push(result.data); }, { workerFactory: worker.factory, maxScansPerSecond: 120 });
    await scanner.start();
    video.frame();
    await settle();
    scanner.pause();
    worker.release(); // the answer comes after pause()
    await settle();
    assert.deepEqual(delivered, []);
    assert.equal(video.callbacks.size, 0, 'no read scheduled while paused');
    assert.equal(liveTracks(), 1, 'the camera stays on');
    scanner.resume();
    await readFrames(video, worker, 1);
    assert.deepEqual(delivered, ['x']);
    scanner.destroy();
});

test('a region function that throws is asked, and reported, at the read rate only', async () => {
    const video = fakeVideo();
    let errors = 0;
    const scanner = new QrCameraScanner(video, () => {}, {
        workerFactory: fakeWorkerFactory().factory,
        maxScansPerSecond: 0.1, // one read in 10 s: ten frames never take that long, also on a busy computer
        meterOnRegion: false,
        region: () => { throw new Error('region gone'); },
        onError: () => { errors++; },
    });
    await scanner.start();
    for (let i = 0; i < 10; i++) {
        video.frame();
        await settle();
    }
    assert.equal(errors, 1, 'ten frames within one read interval');
    scanner.destroy();
});

test('a stopped scanner leaves the video of a newer scanner alone', async () => {
    const video = fakeVideo();
    const older = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory });
    await older.start();
    older.stop();
    const newer = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory });
    await newer.start();
    const shown = video.srcObject;
    older.destroy();
    assert.ok(shown);
    assert.equal(video.srcObject, shown);
    newer.destroy();
    assert.equal(video.srcObject, null);
});

test('start() plays a video the browser paused (taken out of the page and put back)', async () => {
    const video = fakeVideo();
    let plays = 0;
    video.paused = true;
    video.play = async () => {
        plays++;
        video.paused = false;
    };
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory });
    await scanner.start();
    assert.equal(plays, 1);
    await scanner.start();
    assert.equal(plays, 1, 'already playing: left alone');
    video.paused = true;
    await scanner.start();
    assert.equal(plays, 2);
    assert.equal(env.requests, 1, 'the open camera is kept');
    scanner.destroy();
});

test('a region element over a video with border and padding: the picture is inside them', async (t) => {
    const style = {
        objectFit: 'cover',
        borderLeftWidth: '10px', borderRightWidth: '0px', borderTopWidth: '0px', borderBottomWidth: '0px',
        paddingLeft: '10px', paddingRight: '0px', paddingTop: '40px', paddingBottom: '0px',
    };
    globalThis.getComputedStyle = () => style;
    t.after(() => {
        delete globalThis.getComputedStyle;
    });
    const boxed = (box) => ({ getBoundingClientRect: () => box });
    const area = async (facing, frame, shown = 1) => {
        const video = fakeVideo(); // a 640 x 480 picture, in a content box of the same size
        Object.assign(video, boxed({ left: 0, top: 0, width: 660 * shown, height: 520 * shown }), { offsetWidth: 660, offsetHeight: 520 });
        const scanner = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory, camera: facing, region: boxed(frame) });
        await scanner.start();
        const region = scanner.scanRegion();
        scanner.destroy();
        return region;
    };
    assert.deepEqual(await area('environment', { left: 120, top: 140, width: 200, height: 100 }), { x: 100, y: 100, width: 200, height: 100 });
    // Shown at half size by a CSS transform: border and padding shrink with it.
    assert.deepEqual(await area('environment', { left: 60, top: 70, width: 100, height: 50 }, 0.5), { x: 100, y: 100, width: 200, height: 100 });
    // Mirrored, the left border and padding are on the right of the screen.
    assert.deepEqual(await area('user', { left: 100, top: 140, width: 200, height: 100 }), { x: 340, y: 100, width: 200, height: 100 });
});

test('a zoom kept from another camera is brought into the new one\'s range', async () => {
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory, meterOnRegion: false });
    const zooming = (max) => {
        const track = new FakeTrack('Camera', 'environment', { torch: true });
        track.applied = [];
        track.getCapabilities = () => ({ torch: true, zoom: { min: 1, max, step: 0.1 } });
        track.applyConstraints = async ({ advanced }) => { track.applied.push(advanced); };
        return track;
    };
    env.nextOpen = zooming(5);
    await scanner.start();
    await scanner.setZoom(5);
    const second = zooming(2);
    env.nextOpen = second;
    await scanner.setCamera('user');
    assert.deepEqual(second.applied.at(-1), [{ zoom: 2 }, { torch: false }]);
    scanner.destroy();
});

test('a decoder that fails while the camera is still being asked for: start() settles first, then onError', async () => {
    const events = [];
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, {
        workerFactory: fakeWorkerFactory({ failInit: true }).factory,
        onError: (error) => events.push(error.message),
    });
    env.holdOpens = true;
    const started = scanner.start().then(() => events.push('started'));
    await settled(); // the decoder has failed, the permission prompt is still open
    assert.deepEqual(events, []);
    env.held.shift()();
    await started;
    await settled();
    assert.deepEqual(events, ['started', 'wasm 404']);
    assert.equal(liveTracks(), 0);
    scanner.destroy();
});

test('the camera is refused and the decoder failed too: start() rejects with the camera error', async () => {
    const errors = [];
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, {
        workerFactory: fakeWorkerFactory({ failInit: true }).factory,
        onError: (error) => errors.push(error.message),
    });
    env.holdOpens = true;
    env.script.push(new DOMException('denied', 'NotAllowedError'));
    const started = scanner.start();
    await settled();
    env.held.shift()();
    await assert.rejects(started, /denied/);
    await settled();
    assert.deepEqual(errors, [], 'one failed start, one message');
    scanner.destroy();
});

test('a decoder failure is told once, also when a read was waiting for it, and not after stop()', async () => {
    for (const stopped of [false, true]) {
        const errors = [];
        const video = fakeVideo();
        const worker = fakeWorkerFactory({ failInit: true, holdInit: true });
        const scanner = new QrCameraScanner(video, () => {}, { workerFactory: worker.factory, onError: (error) => errors.push(error.message) });
        await scanner.start();
        video.frame(); // waits for the decoder
        await settle();
        if (stopped) scanner.stop();
        worker.releaseInit();
        await settled();
        assert.deepEqual(errors, stopped ? [] : ['wasm 404']);
        scanner.destroy();
    }
});

test('start() with the camera on but its picture gone from the video shows it again', async () => {
    const video = fakeVideo();
    video.play = async () => {
        if (!video.srcObject) await new Promise(() => {}); // as browsers do: never settles
        video.paused = false;
    };
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory });
    await scanner.start();
    const shown = video.srcObject;
    video.srcObject = null; // e.g. a second scanner on this video was destroyed
    video.paused = true;
    const outcome = await Promise.race([scanner.start().then(() => 'started'), settled().then(() => 'hangs')]);
    assert.equal(outcome, 'started');
    assert.equal(video.srcObject, shown);
    assert.equal(video.paused, false);
    assert.equal(env.requests, 1, 'the open camera is kept');
    scanner.destroy();
});

test('the page hidden while start() replays a paused video: the camera comes back when shown', async () => {
    const video = fakeVideo();
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory });
    await scanner.start();
    const play = video.play;
    let interrupt;
    video.paused = true;
    video.play = () => new Promise((resolve, reject) => { interrupt = reject; });
    const restarted = scanner.start();
    await settle();
    setHidden(true);
    interrupt(new DOMException('interrupted by a new load request', 'AbortError'));
    await restarted;
    video.play = play;
    video.paused = false;
    setHidden(false);
    await settled();
    assert.equal(liveTracks(), 1);
    scanner.destroy();
});

test('start() after the app stopped the camera track itself opens the camera again', async () => {
    const video = fakeVideo();
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory });
    await scanner.start();
    const { track } = env.opened[0];
    track.stop(); // sends no 'ended' event
    track.readyState = 'ended';
    await scanner.start();
    assert.equal(env.requests, 2);
    assert.equal(liveTracks(), 1);
    assert.equal(scanner.track, env.opened[1].track);
    scanner.destroy();
});

test('two scanners used in turn on one video: each brings back its own mirroring', async () => {
    const video = fakeVideo();
    const front = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory, camera: 'user' });
    const back = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory });
    await front.start();
    await back.start();
    assert.equal(video.style.transform, '');
    await front.start();
    assert.equal(video.style.transform, 'scaleX(-1)');
    await back.start();
    assert.equal(video.style.transform, '');
    front.destroy();
    back.destroy();
});

/** Which camera runs: what the open stream was asked for. */
const running = () => {
    const live = env.opened.filter(({ track }) => !track.stopped);
    assert.equal(live.length, 1, 'one camera open');
    const { video } = live[0].constraints;
    return video.deviceId ? video.deviceId.exact : video.facingMode.ideal;
};

/** Answers every camera request that waits, also the ones that follow. */
async function answerAll() {
    env.holdOpens = false;
    while (env.held.length) {
        env.held.shift()();
        await settle();
    }
    await settle();
}

test('the camera chosen last runs, also when it was chosen between stop() and start() with one still opening', async () => {
    const orders = {
        'chosen while the first start was still opening': async (scanner) => {
            env.holdOpens = true;
            const first = scanner.start();
            await settle();
            scanner.stop();
            await scanner.setCamera('user');
            const again = scanner.start();
            await answerAll();
            await Promise.all([first, again]);
            return 'user';
        },
        'chosen while a switch was still opening': async (scanner) => {
            await scanner.start();
            env.holdOpens = true;
            const switching = scanner.setCamera('user');
            await settle();
            scanner.stop();
            await scanner.setCamera('cam3');
            const again = scanner.start();
            await answerAll();
            await Promise.all([switching, again]);
            return 'cam3';
        },
        'chosen while a switch was still opening, which then fails': async (scanner) => {
            await scanner.start();
            env.holdOpens = true;
            env.script.push(new DOMException('taken', 'NotReadableError'));
            const switching = scanner.setCamera('user');
            await settle();
            scanner.stop();
            await scanner.setCamera('cam3');
            await Promise.all([assert.rejects(switching, /taken/), answerAll()]);
            await scanner.start();
            return 'cam3';
        },
        'chosen while a switch was still waiting its turn': async (scanner) => {
            env.holdOpens = true;
            const first = scanner.start();
            const switching = scanner.setCamera('user');
            await settle();
            scanner.stop();
            await scanner.setCamera('cam3');
            await answerAll();
            await Promise.all([first, switching]);
            await scanner.start();
            return 'cam3';
        },
    };
    const wrong = [];
    for (const [order, run] of Object.entries(orders)) {
        const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
        const wanted = await run(scanner);
        if (running() !== wanted) wrong.push(`${order}: ${running()} instead of ${wanted}`);
        scanner.destroy();
    }
    assert.deepEqual(wrong, []);
});

test('start() on a running scanner keeps the open camera', async () => {
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    await scanner.start();
    await scanner.setCamera('user');
    await scanner.start();
    assert.equal(env.requests, 2, 'start() and the switch');
    scanner.destroy();
});

test('a camera that refuses the torch when it is reopened: isTorchOn() says off', async () => {
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    env.nextOpen = new FakeTrack('Back Camera', 'environment', { torch: true });
    await scanner.start();
    assert.equal(await scanner.setTorch(true), true);
    const refusing = new FakeTrack('Back Camera', 'environment', { torch: true });
    refusing.applyConstraints = async () => { throw new DOMException('no', 'OverconstrainedError'); };
    env.nextOpen = refusing;
    setHidden(true);
    setHidden(false);
    await settle();
    assert.equal(scanner.track, refusing);
    assert.equal(scanner.isTorchOn(), false);

    const stillLit = new FakeTrack('Back Camera', 'environment', { torch: true });
    stillLit.applyConstraints = refusing.applyConstraints;
    stillLit.torch = true;
    env.nextOpen = stillLit;
    setHidden(true);
    setHidden(false);
    await settle();
    assert.equal(scanner.isTorchOn(), true, 'refused, but its light is on');
    scanner.destroy();
});

test('start() that cannot play the paused video turns the camera off and takes "too dark" back', async () => {
    const changes = [];
    const video = fakeVideo();
    const scanner = new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory().factory, onDarkChange: (dark) => changes.push(dark) });
    await scanner.start();
    scanner._setDark(scanner._dark.update(0, 0));
    scanner._setDark(scanner._dark.update(0, 1e6)); // dark for long
    assert.deepEqual(changes, [true]);
    video.paused = true;
    video.playError = new DOMException('not allowed', 'NotAllowedError');
    await assert.rejects(scanner.start(), /not allowed/);
    assert.equal(liveTracks(), 0);
    assert.equal(scanner.isDark, false);
    assert.deepEqual(changes, [true, false]);
    assert.equal(video.callbacks.size, 0, 'no read waiting');
    scanner.destroy();
});

test('a camera refused after stop(), or while hidden again, is not reported: nobody waits for it', async () => {
    for (const leave of ['stop', 'destroy', 'hide']) {
        const errors = [];
        env.holdOpens = false;
        const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory, onError: (error) => errors.push(error.name) });
        await scanner.start();
        setHidden(true);
        env.holdOpens = true;
        env.script.push(new DOMException('denied', 'NotAllowedError'));
        setHidden(false); // asks for the camera again
        await settle();
        if (leave === 'hide') setHidden(true); else scanner[leave]();
        env.held.shift()();
        await settled();
        assert.deepEqual(errors, [], leave);
        scanner.destroy();
        setHidden(false);
    }
});

test('a torch-off reopen refused after stop() is not reported', async () => {
    const errors = [];
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory, onError: (error) => errors.push(error.name) });
    env.nextOpen = new FakeTrack('Back Camera', 'environment', { torch: true, stuckTorch: true });
    await scanner.start();
    await scanner.setTorch(true);
    env.holdOpens = true;
    env.script.push(new DOMException('taken', 'NotReadableError'));
    const off = scanner.setTorch(false);
    await settle();
    scanner.stop();
    env.held.shift()();
    await assert.rejects(off, /taken/);
    assert.deepEqual(errors, []);
    scanner.destroy();
});

test('start(), stop(), start(), then the first request is refused: only the second start counts', async () => {
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    env.holdOpens = true;
    env.script.push(new DOMException('denied', 'NotAllowedError'));
    const first = scanner.start();
    await settle();
    scanner.stop();
    const second = scanner.start();
    await answerAll();
    await first;
    await second;
    assert.equal(liveTracks(), 1);
    scanner.destroy();
});

test('a reopened camera that refuses the torch still gets the zoom', async () => {
    const zooming = (refusesTorch) => {
        const track = new FakeTrack('Back Camera', 'environment', { torch: true });
        track.zoom = 1;
        track.getCapabilities = () => ({ torch: true, zoom: { min: 1, max: 8, step: 0.1 } });
        // As browsers do: one setting refused, none applied.
        track.applyConstraints = async ({ advanced }) => {
            if (refusesTorch && advanced.some((set) => set.torch)) throw new DOMException('no torch now', 'OverconstrainedError');
            for (const set of advanced) Object.assign(track, set);
        };
        return track;
    };
    const scanner = new QrCameraScanner(fakeVideo(), () => {}, { workerFactory: fakeWorkerFactory().factory });
    env.nextOpen = zooming(false);
    await scanner.start();
    await scanner.setZoom(5);
    await scanner.setTorch(true);
    const refusing = zooming(true);
    env.nextOpen = refusing;
    setHidden(true);
    setHidden(false);
    await settle();
    assert.equal(refusing.zoom, 5);
    assert.equal(scanner.isTorchOn(), false);
    scanner.destroy();
});
