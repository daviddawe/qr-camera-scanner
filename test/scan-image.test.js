// scanImage() and ImageScanner: still pictures through a fake decode worker
// and a fake createImageBitmap that records how pictures were copied and scaled.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { ImageScanner, scanImage, SCAN_IMAGE_DEFAULTS } from '../src/scan-image.js';

let env;

class FakeBitmap {
    constructor(width, height) {
        this.width = width;
        this.height = height;
        this.closed = false;
    }

    close() {
        this.closed = true;
    }
}

/**
 * The size createImageBitmap gives a w x h source: as browsers do, a lone
 * resizeWidth or resizeHeight keeps the source's proportions.
 */
function resized(width, height, options) {
    if (!options) return [width, height];
    const { resizeWidth: rw, resizeHeight: rh } = options;
    if (rw && rh) return [rw, rh];
    if (rw) return [rw, Math.round((height * rw) / width)];
    if (rh) return [Math.round((width * rh) / height), rh];
    return [width, height];
}

beforeEach(() => {
    env = { copies: [], workers: [] };
    globalThis.createImageBitmap = async (source, options) => {
        const copy = new FakeBitmap(...resized(source.width, source.height, options));
        env.copies.push({ from: source, options: options || null, copy });
        return copy;
    };
});

afterEach(() => {
    delete globalThis.createImageBitmap;
});

/**
 * @param {{ results?: Array<object>, silent?: boolean, acceptsBitmap?: boolean }} [spec]
 *   results: what decode answers; silent: decode never answers
 */
function workerFactory({ results = [], silent = false, acceptsBitmap = true } = {}) {
    return () => {
        const worker = {
            terminated: false,
            received: [],
            postMessage(message) {
                this.received.push(message);
                if (message.type === 'init') {
                    queueMicrotask(() => this.onmessage({ data: { id: message.id, engine: 'zxing', acceptsBitmap } }));
                } else if (!silent) {
                    queueMicrotask(() => this.onmessage({ data: { id: message.id, results, luma: null, engine: 'zxing', acceptsBitmap } }));
                }
            },
            terminate() {
                this.terminated = true;
            },
        };
        env.workers.push(worker);
        return worker;
    };
}

const code = (data, points) => ({ data, format: 'qr_code', cornerPoints: points });

test('every code is returned; a small picture is not scaled; the worker is closed after', async () => {
    const found = [code('a', [{ x: 1, y: 2 }]), code('b', [{ x: 3, y: 4 }])];
    const results = await scanImage(new FakeBitmap(800, 600), { workerFactory: workerFactory({ results: found }) });
    assert.deepEqual(results, found);
    assert.equal(env.copies.length, 1, 'one copy, no scaling');
    assert.equal(env.copies[0].options, null);
    assert.equal(env.workers[0].terminated, true);
});

test('nothing found: an empty list', async () => {
    assert.deepEqual(await scanImage(new FakeBitmap(100, 100), { workerFactory: workerFactory() }), []);
});

test('a large picture is scaled to maxSide; corner points come back in its own pixels', async () => {
    const found = [code('big', [{ x: 10, y: 20 }, { x: 100, y: 50 }])];
    const results = await scanImage(new FakeBitmap(4096, 2048), { workerFactory: workerFactory({ results: found }) });
    const scaled = env.copies[1];
    assert.deepEqual([scaled.copy.width, scaled.copy.height], [2048, 1024]);
    assert.deepEqual(scaled.options, { resizeWidth: 2048, resizeQuality: 'high' }, 'only the long side is asked for');
    assert.equal(env.copies[0].copy.closed, true, 'the full-size copy is let go');
    assert.deepEqual(results[0].cornerPoints, [{ x: 20, y: 40 }, { x: 200, y: 100 }]);
    assert.equal(env.workers[0].received[1].image, scaled.copy, 'the scaled copy is decoded');
});

test('maxSide: Infinity reads the picture at full size, however large', async () => {
    await scanImage(new FakeBitmap(12000, 9000), { maxSide: Infinity, workerFactory: workerFactory() });
    assert.equal(env.copies.length, 1);
    assert.equal(env.copies[0].options, null);
});

test('maxSide sets the limit; nonsense falls back to the default', async () => {
    await scanImage(new FakeBitmap(1000, 500), { maxSide: 500, workerFactory: workerFactory() });
    assert.deepEqual([env.copies[1].copy.width, env.copies[1].copy.height], [500, 250]);
    env.copies = [];
    await scanImage(new FakeBitmap(3000, 1000), { maxSide: 0, workerFactory: workerFactory() });
    assert.equal(env.copies[1].copy.width, SCAN_IMAGE_DEFAULTS.maxSide);
    env.copies = [];
    await scanImage(new FakeBitmap(1000, 3000), { maxSide: 600, workerFactory: workerFactory() });
    assert.deepEqual(env.copies[1].options, { resizeHeight: 600, resizeQuality: 'high' }, 'portrait: the height is the long side');
    assert.deepEqual([env.copies[1].copy.width, env.copies[1].copy.height], [200, 600]);
});

test('the caller\'s own bitmap is copied, never closed', async () => {
    const mine = new FakeBitmap(4000, 4000);
    await scanImage(mine, { workerFactory: workerFactory() });
    assert.equal(mine.closed, false);
});

test('timeoutMs limits the decode; Infinity waits as long as it takes', async () => {
    await assert.rejects(
        scanImage(new FakeBitmap(10, 10), { timeoutMs: 30, workerFactory: workerFactory({ silent: true }) }),
        (error) => error.name === 'TimeoutError',
    );
    assert.equal(env.workers[0].terminated, true, 'closed after a timeout too');

    const pending = scanImage(new FakeBitmap(10, 10), { timeoutMs: Infinity, workerFactory: workerFactory({ silent: true }) });
    const outcome = await Promise.race([pending.then(() => 'settled', () => 'rejected'), new Promise((r) => setTimeout(() => r('still waiting'), 100))]);
    assert.equal(outcome, 'still waiting', 'Infinity must not fire at once like an overflowing timer');
});

test('a picture the browser cannot read rejects, and no worker is started', async () => {
    globalThis.createImageBitmap = async () => { throw new DOMException('not an image', 'InvalidStateError'); };
    await assert.rejects(scanImage('not a picture', { workerFactory: workerFactory() }), (error) => error.name === 'InvalidStateError');
    assert.equal(env.workers.length, 0);
});

test('formats and the decoder settings reach the worker', async () => {
    await scanImage(new FakeBitmap(10, 10), { formats: ['ean_13'], preferNative: false, wasmUrl: '/z.wasm', workerFactory: workerFactory() });
    const init = env.workers[0].received[0];
    assert.deepEqual([init.formats, init.preferNative, init.wasmUrl], [['ean_13'], false, '/z.wasm']);
});

test('a browser that ignores the resize request: corner points are not scaled wrongly', async () => {
    globalThis.createImageBitmap = async (source) => {
        const copy = new FakeBitmap(source.width, source.height); // resize options ignored
        env.copies.push({ from: source, copy });
        return copy;
    };
    const found = [code('big', [{ x: 10, y: 20 }])];
    const results = await scanImage(new FakeBitmap(4096, 2048), { workerFactory: workerFactory({ results: found }) });
    assert.deepEqual(results[0].cornerPoints, [{ x: 10, y: 20 }]);
});

test('each axis is mapped back by its own scale', async () => {
    globalThis.createImageBitmap = async (source, options) => {
        // a browser that rounds the computed height one pixel differently
        const [width, height] = resized(source.width, source.height, options);
        const copy = new FakeBitmap(width, options ? height + 1 : height);
        env.copies.push({ from: source, copy });
        return copy;
    };
    const found = [code('c', [{ x: 100, y: 100 }])];
    const results = await scanImage(new FakeBitmap(3000, 1000), { maxSide: 1500, workerFactory: workerFactory({ results: found }) });
    // 3000 -> 1500 wide (x2), 1000 -> 501 high (x 1000/501)
    assert.deepEqual(results[0].cornerPoints, [{ x: 200, y: (100 * 1000) / 501 }]);
});

test('a decoder that cannot read bitmaps gets ImageData; the bitmap is let go', async () => {
    globalThis.OffscreenCanvas = class {
        constructor(width, height) {
            this.width = width;
            this.height = height;
        }

        getContext() {
            return {
                drawImage() {},
                getImageData: (x, y, width, height) => ({ width, height, data: { buffer: new ArrayBuffer(width * height * 4) } }),
            };
        }
    };
    try {
        await scanImage(new FakeBitmap(20, 10), { workerFactory: workerFactory({ acceptsBitmap: false }) });
        const sent = env.workers[0].received[1].image;
        assert.equal(sent instanceof FakeBitmap, false, 'ImageData, not the bitmap');
        assert.deepEqual([sent.width, sent.height], [20, 10]);
        assert.equal(env.copies[0].copy.closed, true);
    } finally {
        delete globalThis.OffscreenCanvas;
    }
});

test('a decoder that cannot start: rejects, the picture is let go and the worker closed', async () => {
    const failing = () => {
        const worker = {
            terminated: false,
            postMessage(message) {
                queueMicrotask(() => this.onmessage({ data: { id: message.id, error: 'wasm 404' } }));
            },
            terminate() {
                this.terminated = true;
            },
        };
        env.workers.push(worker);
        return worker;
    };
    await assert.rejects(scanImage(new FakeBitmap(10, 10), { workerFactory: failing }), /wasm 404/);
    assert.equal(env.copies[0].copy.closed, true);
    assert.equal(env.workers[0].terminated, true);
});

// --- unpacking straight to the smaller size ----------------------------------

test('a picture whose size is known is unpacked straight to the smaller size, in one step', async () => {
    globalThis.ImageBitmap = FakeBitmap; // the source counts as a decoded picture
    try {
        const found = [code('k', [{ x: 10, y: 10 }])];
        const results = await scanImage(new FakeBitmap(4096, 2048), { workerFactory: workerFactory({ results: found }) });
        assert.equal(env.copies.length, 1, 'no full-size copy first');
        assert.deepEqual([env.copies[0].copy.width, env.copies[0].copy.height], [2048, 1024]);
        assert.deepEqual(results[0].cornerPoints, [{ x: 20, y: 20 }]);
    } finally {
        delete globalThis.ImageBitmap;
    }
});

/**
 * A stand-in <img> that learns its size from the file, fails to load, or
 * (never) stays loading for good, like a lazy image off screen.
 */
function fakeImage({ width = 0, height = 0, fails = false, never = false } = {}) {
    return class {
        constructor() {
            this.complete = false;
            this.naturalWidth = 0;
            this.naturalHeight = 0;
            this.handlers = {};
        }

        addEventListener(type, handler) {
            this.handlers[type] = handler;
        }

        removeEventListener(type, handler) {
            if (this.handlers[type] === handler) delete this.handlers[type];
        }

        set src(url) {
            this.url = url;
            if (never) return;
            queueMicrotask(() => {
                this.complete = true;
                if (fails) {
                    if (this.handlers.error) this.handlers.error();
                    return;
                }
                this.naturalWidth = width;
                this.naturalHeight = height;
                if (this.handlers.load) this.handlers.load();
            });
        }
    };
}

/** createImageBitmap for a Blob: `blobSize` is what unpacking it in full gives. */
function bitmapsFromBlob(blobSize) {
    globalThis.createImageBitmap = async (source, options) => {
        const base = source instanceof Blob ? blobSize : source;
        const copy = new FakeBitmap(...resized(base.width, base.height, options));
        env.copies.push({ from: source, options: options || null, copy });
        return copy;
    };
}

test('a file: its size comes from an <img> (no pixels unpacked), then one scaled unpacking', async () => {
    globalThis.Image = fakeImage({ width: 6000, height: 3000 });
    bitmapsFromBlob({ width: 6000, height: 3000 });
    try {
        const found = [code('f', [{ x: 100, y: 50 }])];
        const results = await scanImage(new Blob(['x']), { workerFactory: workerFactory({ results: found }) });
        assert.equal(env.copies.length, 1);
        assert.equal(env.copies[0].from instanceof Blob, true, 'the file itself is unpacked, scaled');
        assert.deepEqual([env.copies[0].copy.width, env.copies[0].copy.height], [2048, 1024]);
        assert.deepEqual(results[0].cornerPoints, [{ x: 100 * (6000 / 2048), y: 50 * (3000 / 1024) }]);
    } finally {
        delete globalThis.Image;
    }
});

test('a file an <img> cannot read is unpacked in full, then scaled', async () => {
    globalThis.Image = fakeImage({ fails: true });
    bitmapsFromBlob({ width: 4000, height: 2000 });
    try {
        await scanImage(new Blob(['x']), { workerFactory: workerFactory() });
        assert.equal(env.copies[0].options, null, 'unpacked in full');
        assert.deepEqual([env.copies[1].copy.width, env.copies[1].copy.height], [2048, 1024]);
        assert.equal(env.copies[0].copy.closed, true);
    } finally {
        delete globalThis.Image;
    }
});

test('a browser that turns the photo (stored rotation) differently: shrunk on its real long side, positions from the real sizes', async () => {
    globalThis.Image = fakeImage({ width: 3000, height: 6000 }); // the <img> applies the rotation: portrait
    bitmapsFromBlob({ width: 6000, height: 3000 }); // createImageBitmap does not: the file unpacks landscape
    try {
        const found = [code('t', [{ x: 10, y: 10 }])];
        const results = await scanImage(new Blob(['x']), { workerFactory: workerFactory({ results: found }) });
        // asked for a 2048-high portrait, the browser kept its own landscape proportions: 4096 x 2048
        assert.deepEqual([env.copies[0].copy.width, env.copies[0].copy.height], [4096, 2048]);
        assert.equal(env.copies[0].copy.closed, true, 'the too-big turned bitmap is let go');
        // then that bitmap is shrunk on its long side; the file is never opened at full size
        assert.equal(env.copies.length, 2);
        assert.equal(env.copies[1].from, env.copies[0].copy);
        assert.deepEqual(env.copies[1].options, { resizeWidth: 2048, resizeQuality: 'high' });
        assert.deepEqual([env.copies[1].copy.width, env.copies[1].copy.height], [2048, 1024]);
        // positions on the picture as this browser opened it: 2048 x 1024 of 6000 x 3000
        assert.deepEqual(results[0].cornerPoints, [{ x: 10 * (6000 / 2048), y: 10 * (3000 / 1024) }]);
    } finally {
        delete globalThis.Image;
    }
});

// --- ImageScanner ---------------------------------------------------------

test('ImageScanner: one worker for many pictures, closed only by close()', async () => {
    const images = new ImageScanner({ workerFactory: workerFactory({ results: [code('x', [])] }) });
    for (let i = 0; i < 3; i++) assert.equal((await images.scan(new FakeBitmap(10, 10)))[0].data, 'x');
    assert.equal(env.workers.length, 1);
    assert.equal(env.workers[0].terminated, false);
    images.close();
    assert.equal(env.workers[0].terminated, true);
    await assert.rejects(images.scan(new FakeBitmap(10, 10)), /closed/);
});

test('ImageScanner: scans run one at a time, in order', async () => {
    const answers = [];
    const factory = () => {
        const worker = {
            postMessage(message) {
                if (message.type === 'init') {
                    queueMicrotask(() => this.onmessage({ data: { id: message.id, engine: 'zxing', acceptsBitmap: true } }));
                } else {
                    const label = 'scan ' + (answers.length + 1);
                    answers.push(() => this.onmessage({ data: { id: message.id, results: [code(label, [])], luma: null } }));
                }
            },
            terminate() {},
        };
        env.workers.push(worker);
        return worker;
    };
    const images = new ImageScanner({ workerFactory: factory });
    const first = images.scan(new FakeBitmap(10, 10));
    const second = images.scan(new FakeBitmap(10, 10));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(answers.length, 1, 'the second picture waits for the first');
    answers[0]();
    assert.equal((await first)[0].data, 'scan 1');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(answers.length, 2);
    answers[1]();
    assert.equal((await second)[0].data, 'scan 2');
    images.close();
});

test('ImageScanner: after a time limit, the next scan starts a fresh worker', async () => {
    let made = 0;
    const silentFirst = () => {
        made++;
        return workerFactory({ silent: made === 1, results: [code('ok', [])] })();
    };
    const images = new ImageScanner({ timeoutMs: 30, workerFactory: silentFirst });
    await assert.rejects(images.scan(new FakeBitmap(10, 10)), (error) => error.name === 'TimeoutError');
    assert.equal(env.workers[0].terminated, true);
    assert.equal((await images.scan(new FakeBitmap(10, 10)))[0].data, 'ok');
    assert.equal(made, 2);
    images.close();
});

test('ImageScanner: close() ends a scan whose picture never loads, and the scans waiting behind it', async () => {
    globalThis.Image = fakeImage({ never: true });
    try {
        const images = new ImageScanner({ workerFactory: workerFactory() });
        const stuck = images.scan(new Blob(['x']));
        const waiting = images.scan(new FakeBitmap(10, 10));
        await new Promise((r) => setTimeout(r, 20));
        images.close();
        await assert.rejects(stuck, /closed/);
        await assert.rejects(waiting, /closed/);
        await assert.rejects(images.scan(new FakeBitmap(10, 10)), /closed/, 'and later ones');
        assert.equal(env.copies.length, 0, 'nothing was unpacked');
    } finally {
        delete globalThis.Image;
    }
});

test('ImageScanner: a picture that cannot be read rejects; the next scan still works', async () => {
    const images = new ImageScanner({ workerFactory: workerFactory({ results: [code('next', [])] }) });
    const real = globalThis.createImageBitmap;
    globalThis.createImageBitmap = async () => { throw new DOMException('not an image', 'InvalidStateError'); };
    await assert.rejects(images.scan(new FakeBitmap(10, 10)), (error) => error.name === 'InvalidStateError');
    globalThis.createImageBitmap = real;
    assert.equal((await images.scan(new FakeBitmap(10, 10)))[0].data, 'next');
    images.close();
});

test('a file: the temporary address made to read its size is let go, also when it cannot be read', async () => {
    const made = [];
    const revoked = [];
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = () => {
        made.push(`blob:${made.length}`);
        return made[made.length - 1];
    };
    URL.revokeObjectURL = (url) => revoked.push(url);
    bitmapsFromBlob({ width: 100, height: 100 });
    try {
        globalThis.Image = fakeImage({ width: 100, height: 100 });
        await scanImage(new Blob(['x']), { workerFactory: workerFactory() });
        globalThis.Image = fakeImage({ fails: true });
        await scanImage(new Blob(['y']), { workerFactory: workerFactory() });
        assert.deepEqual(revoked, made);
        assert.equal(made.length, 2);
    } finally {
        URL.createObjectURL = createObjectURL;
        URL.revokeObjectURL = revokeObjectURL;
        delete globalThis.Image;
    }
});

test('an <img>: waited for until it loads, its size read, a broken one rejected; no listeners left behind', async () => {
    const FakeImg = fakeImage({ width: 3000, height: 1500 });
    globalThis.HTMLImageElement = FakeImg;
    try {
        const loading = new FakeImg();
        loading.width = 3000; // what createImageBitmap reads in this fake
        loading.height = 1500;
        const pending = scanImage(loading, { workerFactory: workerFactory() });
        loading.src = 'photo.jpg'; // starts loading only now
        await pending;
        assert.deepEqual([env.copies[0].copy.width, env.copies[0].copy.height], [2048, 1024], 'scaled straight from the <img>');
        assert.deepEqual(Object.keys(loading.handlers), [], 'listeners removed');

        const Broken = fakeImage({ fails: true });
        const broken = new Broken();
        broken.src = 'missing.jpg';
        await new Promise((r) => queueMicrotask(r));
        globalThis.HTMLImageElement = Broken;
        await assert.rejects(scanImage(broken, { workerFactory: workerFactory() }), (error) => error.name === 'InvalidStateError');
    } finally {
        delete globalThis.HTMLImageElement;
    }
});

test('ImageData: its size is known, so it is opened straight at the smaller size', async () => {
    globalThis.ImageData = class {
        constructor(width, height) {
            this.width = width;
            this.height = height;
        }
    };
    try {
        await scanImage(new globalThis.ImageData(4000, 1000), { workerFactory: workerFactory() });
        assert.equal(env.copies.length, 1);
        assert.deepEqual([env.copies[0].copy.width, env.copies[0].copy.height], [2048, 512]);
    } finally {
        delete globalThis.ImageData;
    }
});

test('a browser that ignores the size asked for: the picture is drawn smaller on a canvas, positions follow', async () => {
    globalThis.ImageBitmap = FakeBitmap;
    const drawn = [];
    globalThis.OffscreenCanvas = class {
        constructor(width, height) {
            this.width = width;
            this.height = height;
        }

        getContext() {
            return { drawImage: (image, x, y, width, height) => drawn.push([width, height]) };
        }
    };
    globalThis.createImageBitmap = async (source) => {
        const copy = new FakeBitmap(source.width, source.height); // resize options ignored
        env.copies.push({ from: source, copy });
        return copy;
    };
    try {
        const found = [code('c', [{ x: 100, y: 100 }])];
        const results = await scanImage(new FakeBitmap(4096, 2048), { workerFactory: workerFactory({ results: found }) });
        assert.deepEqual(drawn, [[2048, 1024]], 'drawn at 2048 wide');
        const sent = env.workers[0].received[1].image;
        assert.deepEqual([sent.width, sent.height], [2048, 1024], 'the worker gets the small picture');
        assert.deepEqual(results[0].cornerPoints, [{ x: 200, y: 200 }]);
        assert.ok(env.copies.slice(0, -1).every((entry) => entry.copy.closed), 'every bigger copy let go');
    } finally {
        delete globalThis.ImageBitmap;
        delete globalThis.OffscreenCanvas;
    }
});

test('ImageScanner: a picture that is only ready after close() is let go', async () => {
    globalThis.ImageBitmap = FakeBitmap;
    let release;
    const late = new FakeBitmap(10, 10);
    globalThis.createImageBitmap = () => new Promise((resolve) => {
        release = () => resolve(late);
    });
    try {
        const images = new ImageScanner({ workerFactory: workerFactory() });
        const scan = images.scan(new FakeBitmap(10, 10));
        await new Promise((r) => setTimeout(r, 10));
        images.close();
        await assert.rejects(scan, /closed/);
        release();
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(late.closed, true);
    } finally {
        delete globalThis.ImageBitmap;
    }
});

test('ImageScanner: a canvas is copied when scan() is called, not when its turn comes', async () => {
    globalThis.HTMLCanvasElement = FakeBitmap;
    const seen = [];
    globalThis.createImageBitmap = async (source) => {
        seen.push(source.drawing);
        return new FakeBitmap(source.width, source.height);
    };
    try {
        const images = new ImageScanner({ workerFactory: workerFactory() });
        const canvas = new FakeBitmap(10, 10);
        canvas.drawing = 'page 1';
        const first = images.scan(canvas);
        canvas.drawing = 'page 2';
        const second = images.scan(canvas);
        canvas.drawing = 'page 3';
        await Promise.all([first, second]);
        assert.deepEqual(seen, ['page 1', 'page 2']);
        images.close();
    } finally {
        delete globalThis.HTMLCanvasElement;
    }
});

test('ImageScanner: copies waiting for their turn are let go by close()', async () => {
    globalThis.HTMLCanvasElement = FakeBitmap;
    try {
        const images = new ImageScanner({ workerFactory: workerFactory({ silent: true }) });
        const scans = [1, 2, 3].map(() => images.scan(new FakeBitmap(10, 10)));
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(env.copies.length, 3);
        images.close();
        for (const scan of scans) await assert.rejects(scan, /closed/);
        await new Promise((r) => setTimeout(r, 0));
        // The first went to the worker, which was stopped.
        assert.deepEqual(env.copies.slice(1).map(({ copy }) => copy.closed), [true, true]);
    } finally {
        delete globalThis.HTMLCanvasElement;
    }
});

test('ImageScanner: a waiting canvas that cannot be copied rejects its own scan only', async () => {
    globalThis.HTMLCanvasElement = FakeBitmap;
    const real = globalThis.createImageBitmap;
    const unhandled = [];
    const onUnhandled = (error) => unhandled.push(error);
    process.on('unhandledRejection', onUnhandled);
    try {
        let release;
        const slow = workerFactory();
        const images = new ImageScanner({
            workerFactory: () => {
                const worker = slow();
                const post = worker.postMessage;
                worker.postMessage = function (message) { // the first answer waits, so the bad copy fails long before its turn
                    if (release) post.call(this, message); else release = () => post.call(this, message);
                };
                return worker;
            },
        });
        const good = images.scan(new FakeBitmap(10, 10));
        globalThis.createImageBitmap = async () => { throw new DOMException('empty canvas', 'InvalidStateError'); };
        const bad = images.scan(new FakeBitmap(10, 10));
        globalThis.createImageBitmap = real;
        const next = images.scan(new FakeBitmap(10, 10));
        await new Promise((r) => setTimeout(r, 10));
        assert.deepEqual(unhandled, [], 'its scan() reports it, when its turn comes');
        release();
        assert.deepEqual(await good, []);
        await assert.rejects(bad, /empty canvas/);
        assert.deepEqual(await next, []);
        images.close();
    } finally {
        process.off('unhandledRejection', onUnhandled);
        delete globalThis.HTMLCanvasElement;
    }
});

test('still pictures are read again on white where transparent', async () => {
    await scanImage(new FakeBitmap(10, 10), { workerFactory: workerFactory() });
    assert.equal(env.workers[0].received[1].transparent, true);
});

test('a JPEG has nothing transparent: it is not looked at a second time', async () => {
    bitmapsFromBlob({ width: 100, height: 100 });
    for (const [type, again] of [['image/jpeg', false], ['image/png', true], ['', true]]) {
        env.workers = [];
        await scanImage(new Blob(['x'], { type }), { workerFactory: workerFactory() });
        assert.equal(env.workers[0].received[1].transparent, again, type || 'no type');
    }
});

test('a file only an <img> can open (SVG) is read through it, scaled; its address is let go afterwards', async () => {
    globalThis.Image = fakeImage({ width: 4000, height: 2000 });
    const revokeObjectURL = URL.revokeObjectURL;
    let revoked = 0;
    URL.revokeObjectURL = (url) => {
        revoked++;
        revokeObjectURL.call(URL, url);
    };
    globalThis.createImageBitmap = async (source, options) => {
        if (source instanceof Blob) throw new DOMException('The source image could not be decoded.', 'InvalidStateError');
        assert.equal(revoked, 0, 'the <img> still needs its file');
        const copy = new FakeBitmap(...resized(source.naturalWidth, source.naturalHeight, options));
        env.copies.push({ from: source, copy });
        return copy;
    };
    try {
        const results = await scanImage(new Blob(['<svg/>'], { type: 'image/svg+xml' }), { workerFactory: workerFactory({ results: [code('svg', [{ x: 10, y: 10 }])] }) });
        assert.deepEqual([env.copies[0].copy.width, env.copies[0].copy.height], [2048, 1024]);
        assert.deepEqual(results[0].cornerPoints, [{ x: 10 * (4000 / 2048), y: 10 * (2000 / 1024) }]);
        assert.equal(revoked, 1);
        globalThis.Image = fakeImage({ fails: true });
        await assert.rejects(scanImage(new Blob(['junk']), { workerFactory: workerFactory() }), (error) => error.name === 'InvalidStateError');
        assert.equal(revoked, 2);
    } finally {
        delete globalThis.Image;
        URL.revokeObjectURL = revokeObjectURL;
    }
});

test('a video frame: opened straight at the smaller size, by the size it is shown at', async () => {
    globalThis.VideoFrame = class extends FakeBitmap {
        displayWidth = 4000;

        displayHeight = 2000;
    };
    try {
        await scanImage(new globalThis.VideoFrame(4000, 2000), { workerFactory: workerFactory() });
        assert.equal(env.copies.length, 1);
        assert.deepEqual([env.copies[0].copy.width, env.copies[0].copy.height], [2048, 1024]);
    } finally {
        delete globalThis.VideoFrame;
    }
});
