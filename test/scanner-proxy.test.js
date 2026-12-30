// Apps keep scanners in reactive state (Vue, Alpine, MobX), which wraps them
// in (deep) Proxies. Every public member must work through one.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { ImageScanner } from '../src/scan-image.js';
import { QrCameraScanner } from '../src/scanner.js';

let listeners;

beforeEach(() => {
    listeners = new Set();
    globalThis.document = {
        hidden: false,
        addEventListener: (type, fn) => listeners.add(fn),
        removeEventListener: (type, fn) => listeners.delete(fn),
    };
});

afterEach(() => {
    delete globalThis.document;
});

function fakeVideo() {
    return {
        play: async () => {},
        setAttribute() {},
        style: {},
        videoWidth: 0,
        videoHeight: 0,
        readyState: 0,
        srcObject: null,
    };
}

/** A real worker gets a clone of each message; a Proxy in it cannot be cloned. */
function clone(message) {
    structuredClone({ ...message, image: null }); // the image is transferred, not cloned
}

function fakeWorkerFactory() {
    return () => ({
        postMessage(message) {
            clone(message);
            queueMicrotask(() => this.onmessage({ data: { id: message.id, engine: 'zxing', acceptsBitmap: true } }));
        },
        terminate() {},
    });
}

/**
 * A deep Proxy, the way Vue's reactive() (and Alpine, which uses it) wraps
 * objects: plain objects, arrays and class instances, not Promises, Workers
 * or other built-ins.
 */
function reactive(target) {
    return new Proxy(target, {
        get(object, key, receiver) {
            const value = Reflect.get(object, key, receiver);
            const kind = Object.prototype.toString.call(value);
            return kind === '[object Object]' || kind === '[object Array]' ? reactive(value) : value;
        },
    });
}

test('every public member works through a reactive Proxy', async () => {
    const scanner = reactive(new QrCameraScanner(fakeVideo(), () => {}, {
        workerFactory: fakeWorkerFactory(),
        collectStats: true,
    }));

    assert.equal(scanner.track, null);
    assert.equal(scanner.engine, null);
    assert.equal(scanner.isDark, false);
    assert.equal(scanner.hasTorch(), false);
    assert.equal(scanner.isTorchOn(), false);
    assert.equal(scanner.zoomRange(), null);
    assert.equal(scanner.scanRegion(), null);
    assert.equal(typeof scanner.stats().readsPerSecond, 'number');
    assert.equal(scanner.options.maxScansPerSecond, 10);

    assert.deepEqual(await scanner.decoderReady(), { engine: 'zxing', acceptsBitmap: true });
    assert.equal(scanner.engine, 'zxing');

    scanner.forgetLastCode();
    scanner.restartQuiet();
    scanner.pause();
    scanner.resume();
    await scanner.setCamera('user'); // not running: only remembered
    assert.equal(await scanner.setTorch(true), false);
    assert.equal(await scanner.setZoom(2), null);
    scanner.stop();
    scanner.destroy();
    assert.equal(listeners.size, 0, 'destroy() removes its listener');
    await assert.rejects(scanner.start(), /destroyed/);
});

test('the camera, the read loop and delivery also work through a reactive Proxy', async (t) => {
    const tracks = [];
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
        configurable: true,
        value: {
            getSupportedConstraints: () => ({}),
            getUserMedia: async () => {
                const track = {
                    label: 'Back Camera',
                    stopped: false,
                    stop() { this.stopped = true; },
                    getSettings: () => ({ facingMode: 'environment' }),
                    getCapabilities: () => ({}),
                    applyConstraints: async () => {},
                    addEventListener() {},
                    removeEventListener() {},
                };
                tracks.push(track);
                return { getTracks: () => [track], getVideoTracks: () => [track], [Symbol.toStringTag]: 'MediaStream' };
            },
        },
    });
    globalThis.createImageBitmap = async () => ({ close() {} });
    t.after(() => {
        delete globalThis.navigator.mediaDevices;
        delete globalThis.createImageBitmap;
    });

    const frames = [];
    const video = { ...fakeVideo(), readyState: 4, videoWidth: 640, videoHeight: 480, requestVideoFrameCallback: (fn) => frames.push(fn), cancelVideoFrameCallback() {} };
    const delivered = [];
    const workerFactory = () => ({
        postMessage(message) {
            clone(message);
            queueMicrotask(() => this.onmessage({
                data: message.type === 'init'
                    ? { id: message.id, engine: 'zxing', acceptsBitmap: true }
                    : { id: message.id, results: [{ data: 'hello', format: 'qr_code', cornerPoints: [] }], luma: null, engine: 'zxing', acceptsBitmap: true },
            }));
        },
        terminate() {},
    });
    const scanner = reactive(new QrCameraScanner(video, (result) => { delivered.push(result.data); }, { workerFactory }));

    await scanner.start();
    assert.equal(tracks.length, 1);
    frames.splice(0).forEach((fn) => fn());
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(delivered, ['hello']);
    await scanner.setCamera('user');
    assert.equal(tracks.length, 2);
    assert.equal(tracks[0].stopped, true);
    scanner.destroy();
    assert.equal(tracks[1].stopped, true);
});

test('ImageScanner also works through a reactive Proxy', async (t) => {
    globalThis.createImageBitmap = async () => ({ width: 10, height: 10, close() {} });
    t.after(() => {
        delete globalThis.createImageBitmap;
    });
    const images = reactive(new ImageScanner({ workerFactory: fakeWorkerFactory() }));
    assert.deepEqual(await images.scan({}), []);
    images.close();
});

test('constructor arguments are checked', () => {
    assert.throws(() => new QrCameraScanner(null, () => {}), TypeError);
    assert.throws(() => new QrCameraScanner(fakeVideo(), 'not a function'), TypeError);
});

test('in a browser, only a real <video> element is accepted', (t) => {
    class HTMLVideoElement {}
    globalThis.HTMLVideoElement = HTMLVideoElement;
    t.after(() => {
        delete globalThis.HTMLVideoElement;
    });
    assert.throws(() => new QrCameraScanner({ play() {} }, () => {}), TypeError, 'an <audio>-like object is refused');
    const video = Object.assign(Object.create(HTMLVideoElement.prototype), fakeVideo());
    assert.doesNotThrow(() => new QrCameraScanner(video, () => {}, { workerFactory: fakeWorkerFactory() }).destroy());
});
