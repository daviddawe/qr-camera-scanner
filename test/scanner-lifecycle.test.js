// Camera lifecycle and read loop, driven step by step with a fake camera,
// fake video frames and a fake decode worker. Each test reproduces one
// sequence of events that once went wrong.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { QrCameraScanner } from '../src/scanner.js';

/** Lets pending promise callbacks run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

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
 * @param {{ failInit?: boolean }} [spec]
 */
function fakeWorkerFactory({ failInit = false } = {}) {
    const state = { inFlight: 0, maxInFlight: 0, decodes: [], result: null };
    const factory = () => ({
        postMessage(message) {
            if (message.type === 'init') {
                queueMicrotask(() => this.onmessage({
                    data: failInit ? { id: message.id, error: 'wasm 404' } : { id: message.id, engine: 'zxing', acceptsBitmap: true },
                }));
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
    return { factory, state, release: () => state.decodes.splice(0).forEach((reply) => reply()) };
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

// --- second review: behaviours found then ------------------------------------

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

test('a camera delivering too few pictures is reported slow, back to speed, and reset on stop', async () => {
    const video = fakeVideo();
    let frames = 0;
    video.getVideoPlaybackQuality = () => ({ totalVideoFrames: frames });
    const changes = [];
    const scanner = new QrCameraScanner(video, () => {}, {
        workerFactory: fakeWorkerFactory().factory,
        slowFps: 8,
        slowForMs: 0,
        slowCheckIntervalMs: 100,
        onSlowChange: (slow) => changes.push(slow),
    });
    await scanner.start();
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    await wait(250); // samples with no new frames: 0 a second
    assert.deepEqual(changes, [true]);
    assert.equal(scanner.isSlow, true);

    frames += 1000; // far above 8 a second
    await wait(150);
    assert.deepEqual(changes, [true, false]);

    await wait(250); // no new frames again

    assert.equal(scanner.isSlow, true);
    scanner.stop();
    assert.equal(scanner.isSlow, false, 'no camera, not slow');
    assert.deepEqual(changes, [true, false, true, false]);

    const after = changes.length;
    await wait(250);
    assert.equal(changes.length, after, 'no sampling after stop');
    scanner.destroy();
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
