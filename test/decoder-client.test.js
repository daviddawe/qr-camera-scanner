import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { DECODE_TIMEOUT_MS, DecoderClient, INIT_TIMEOUT_MS } from '../src/decoder-client.js';

const CONFIG = { wasmUrl: '/zxing_reader.wasm', preferNative: true, formats: ['qr_code'] };

/**
 * A stand-in Worker that answers with `respond(message)` (or fails to load).
 */
class FakeWorker {
    /** @param {(message: any) => any} respond */
    constructor(respond) {
        this.respond = respond;
        this.messages = [];
        this.transfers = [];
        this.terminated = false;
        this.onmessage = null;
        this.onerror = null;
    }

    postMessage(message, transfer = []) {
        this.messages.push(message);
        this.transfers.push(transfer);
        queueMicrotask(() => {
            const reply = this.respond(message);
            if (reply === 'load-error') {
                this.onerror({ message: 'Failed to load worker script' });
            } else {
                this.onmessage({ data: { id: message.id, ...reply } });
            }
        });
    }

    terminate() {
        this.terminated = true;
    }
}

const nativeDecoder = (message) => (message.type === 'init'
    ? { engine: 'native', acceptsBitmap: true }
    : { results: [{ data: 'hello', format: 'qr_code', cornerPoints: [] }], luma: 120, engine: 'native', acceptsBitmap: true });

test('starts once and decodes', async () => {
    let created = 0;
    const client = new DecoderClient(() => {
        created++;
        return new FakeWorker(nativeDecoder);
    }, CONFIG);

    const [a, b] = await Promise.all([client.ready(), client.ready()]);
    assert.deepEqual(a, { engine: 'native', acceptsBitmap: true });
    assert.equal(a, b);
    assert.equal(created, 1);

    const reply = await client.decode({ data: { buffer: new ArrayBuffer(4) } }, true);
    assert.deepEqual(reply, { results: [{ data: 'hello', format: 'qr_code', cornerPoints: [] }], luma: 120 });
});

test('a bitmap is transferred as the bitmap itself; ImageData as its buffer', async () => {
    let worker;
    const client = new DecoderClient(() => (worker = new FakeWorker(nativeDecoder)), CONFIG);
    const bitmap = { close() {} };
    await client.decode(bitmap, false);
    assert.equal(worker.transfers[1][0], bitmap);
    const buffer = new ArrayBuffer(4);
    await client.decode({ data: { buffer } }, false);
    assert.equal(worker.transfers[2][0], buffer);
});

test('a worker that cannot switch to ZXing fails the decoder (no endless errors)', async () => {
    const worker = new FakeWorker((m) => (m.type === 'init'
        ? { engine: 'native', acceptsBitmap: true }
        : { error: 'wasm 404', fatal: true }));
    const client = new DecoderClient(() => worker, CONFIG);
    await client.ready();
    await assert.rejects(client.decode({ close() {} }, false), /wasm 404/);
    assert.match(String(client.error), /wasm 404/);
    assert.equal(worker.terminated, true);
    assert.equal(client.info, null, 'no stale engine after a failure');
});

test('a plain decode error does not fail the decoder', async () => {
    const client = new DecoderClient(() => new FakeWorker((m) => (m.type === 'init'
        ? { engine: 'zxing', acceptsBitmap: true }
        : { error: 'odd frame' })), CONFIG);
    await client.ready();
    await assert.rejects(client.decode({ close() {} }, false), /odd frame/);
    assert.equal(client.error, null);
});

test('while the worker loads ZXing mid-decode, the start-up time limit applies', async (t) => {
    mock.timers.enable({ apis: ['setTimeout'] });
    t.after(() => mock.timers.reset());
    const worker = new FakeWorker(() => undefined);
    worker.postMessage = function (message) {
        this.messages.push(message);
        if (message.type === 'init') {
            queueMicrotask(() => this.onmessage({ data: { id: message.id, engine: 'native', acceptsBitmap: true } }));
        } else {
            queueMicrotask(() => this.onmessage({ data: { id: message.id, loading: true } }));
        }
    };
    const client = new DecoderClient(() => worker, CONFIG);
    await client.ready();
    const decoding = client.decode({ close() {} }, false);
    decoding.catch(() => {});
    await new Promise((resolve) => setImmediate(resolve));
    mock.timers.tick(DECODE_TIMEOUT_MS + 1);
    assert.equal(client.error, null, 'not failed after the per-frame limit');
    mock.timers.tick(INIT_TIMEOUT_MS);
    await assert.rejects(decoding, { name: 'TimeoutError' });
});

test('a postMessage that throws leaves nothing pending', async () => {
    let worker;
    const client = new DecoderClient(() => (worker = new FakeWorker(nativeDecoder)), CONFIG);
    await client.ready();
    worker.postMessage = () => {
        throw new DOMException('could not clone', 'DataCloneError');
    };
    await assert.rejects(client.decode({ close() {} }, false), /could not clone/);
    assert.equal(client._pending.size, 0);
});

test('a failed start causes no unhandled rejection when nobody waits', async () => {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
        const client = new DecoderClient(() => new FakeWorker((m) => (m.type === 'init' ? { error: 'boom' } : {})), CONFIG);
        client.ready(); // nobody handles this one
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.deepEqual(unhandled, []);
    } finally {
        process.off('unhandledRejection', onUnhandled);
    }
});

test('init sends the configuration', async () => {
    let worker;
    const client = new DecoderClient(() => (worker = new FakeWorker(nativeDecoder)), CONFIG);
    await client.ready();
    assert.deepEqual(worker.messages[0], { id: 1, type: 'init', ...CONFIG });
});

test('a worker that fails to load is not started again on every call', async () => {
    let created = 0;
    const client = new DecoderClient(() => {
        created++;
        return new FakeWorker(() => 'load-error');
    }, CONFIG);

    await assert.rejects(client.ready(), /Failed to load worker script/);
    await assert.rejects(client.ready(), /Failed to load worker script/);
    await assert.rejects(client.decode({ data: { buffer: new ArrayBuffer(4) } }, false));
    assert.equal(created, 1);
    assert.match(String(client.error), /Failed to load/);

    client.reset();
    assert.equal(client.error, null);
    await assert.rejects(client.ready());
    assert.equal(created, 2, 'reset() allows exactly one new attempt');
});

test('a worker factory that throws becomes a rejection, not an exception', async () => {
    const client = new DecoderClient(() => {
        throw new Error('blocked by CSP');
    }, CONFIG);
    const ready = client.ready(); // must not throw synchronously
    await assert.rejects(ready, /blocked by CSP/);
});

test('an init error from the worker is remembered', async () => {
    const worker = new FakeWorker((m) => (m.type === 'init' ? { error: 'wasm 404' } : {}));
    const client = new DecoderClient(() => worker, CONFIG);
    await assert.rejects(client.ready(), /wasm 404/);
    assert.equal(worker.terminated, true);
});

test('the engine follows a switch reported by the worker', async () => {
    const client = new DecoderClient(() => new FakeWorker((m) => (m.type === 'init'
        ? { engine: 'native', acceptsBitmap: true }
        : { results: [], luma: null, engine: 'zxing', acceptsBitmap: false })), CONFIG);
    await client.ready();
    await client.decode({ data: { buffer: new ArrayBuffer(4) } }, false);
    assert.deepEqual(client.info, { engine: 'zxing', acceptsBitmap: false });
});

/** A worker that never answers. */
class SilentWorker {
    constructor() {
        this.terminated = false;
    }

    postMessage() {}

    terminate() {
        this.terminated = true;
    }
}

test('a worker that never answers init times out and is stopped', async (t) => {
    mock.timers.enable({ apis: ['setTimeout'] });
    t.after(() => mock.timers.reset());
    const worker = new SilentWorker();
    const client = new DecoderClient(() => worker, CONFIG);
    const ready = client.ready();
    mock.timers.tick(INIT_TIMEOUT_MS);
    await assert.rejects(ready, { name: 'TimeoutError' });
    assert.equal(worker.terminated, true);
    assert.equal(client.error.name, 'TimeoutError');
});

test('a decode that never answers times out, fails the decoder and closes the frame', async (t) => {
    mock.timers.enable({ apis: ['setTimeout'] });
    t.after(() => mock.timers.reset());
    const worker = new FakeWorker((m) => (m.type === 'init' ? { engine: 'native', acceptsBitmap: true } : undefined));
    worker.postMessage = function (message) {
        this.messages.push(message);
        if (message.type === 'init') {
            queueMicrotask(() => this.onmessage({ data: { id: message.id, engine: 'native', acceptsBitmap: true } }));
        }
    };
    const client = new DecoderClient(() => worker, CONFIG);
    await client.ready();

    let closed = false;
    const bitmap = { close: () => { closed = true; } };
    const decoding = client.decode(bitmap, false);
    // setImmediate is not mocked: wait until the decode request was sent.
    while (worker.messages.length < 2) await new Promise((resolve) => setImmediate(resolve));
    mock.timers.tick(DECODE_TIMEOUT_MS);
    await assert.rejects(decoding, { name: 'TimeoutError' });
    assert.equal(closed, true);
    assert.equal(worker.terminated, true);
    assert.notEqual(client.error, null);
});

test('a worker that crashes later fails the decoder', async () => {
    let worker;
    const client = new DecoderClient(() => (worker = new FakeWorker(nativeDecoder)), CONFIG);
    await client.ready();
    worker.onerror({ message: 'out of memory' });
    assert.match(String(client.error), /out of memory/);
    await assert.rejects(client.ready(), /out of memory/);
});

test('a frame that cannot be sent is closed', async () => {
    const client = new DecoderClient(() => new FakeWorker(nativeDecoder), CONFIG);
    await client.ready();
    client.close();
    let closed = false;
    await assert.rejects(client.decode({ close: () => { closed = true; } }, false), /closed/);
    assert.equal(closed, true);
});

test('messages that are not replies are ignored', async () => {
    let worker;
    const client = new DecoderClient(() => (worker = new FakeWorker(nativeDecoder)), CONFIG);
    await client.ready();
    worker.onmessage({ data: null });
    worker.onmessage({ data: { hello: 'world' } });
    worker.onmessage({ data: { id: 999, result: 'stray' } });
    assert.deepEqual(client.info, { engine: 'native', acceptsBitmap: true });
});

test('close() rejects what is pending and stops the worker', async () => {
    let worker;
    const client = new DecoderClient(() => (worker = new FakeWorker(nativeDecoder)), CONFIG);
    const ready = client.ready();
    client.close();
    await assert.rejects(ready, /closed/);
    assert.equal(worker.terminated, true);
    await assert.rejects(client.ready(), /closed/);
});

test('the loading notice never shortens a longer time limit, and a no-limit decode stays unlimited', async () => {
    const loadingOnly = () => new FakeWorker((m) => (m.type === 'init' ? { engine: 'native', acceptsBitmap: true } : { loading: true }));
    const timers = mock.timers;
    timers.enable({ apis: ['setTimeout'] });
    try {
        const longer = new DecoderClient(loadingOnly, CONFIG);
        await longer.ready();
        let settled = false;
        longer.decode({ data: { buffer: new ArrayBuffer(4) } }, false, INIT_TIMEOUT_MS * 2).then(() => { settled = true; }, () => { settled = true; });
        await new Promise((r) => queueMicrotask(r));
        await new Promise((r) => queueMicrotask(r));
        timers.tick(INIT_TIMEOUT_MS + 1);
        await Promise.resolve();
        assert.equal(settled, false, 'still within the longer limit after the start-up time');
        timers.tick(INIT_TIMEOUT_MS * 2);
        await new Promise((r) => setImmediate(r));
        assert.equal(settled, true, 'rejected once the longer limit passed');

        const unlimited = new DecoderClient(loadingOnly, CONFIG);
        await unlimited.ready();
        let done = false;
        unlimited.decode({ data: { buffer: new ArrayBuffer(4) } }, false, Infinity).then(() => { done = true; }, () => { done = true; });
        await new Promise((r) => queueMicrotask(r));
        await new Promise((r) => queueMicrotask(r));
        timers.tick(INIT_TIMEOUT_MS * 10);
        await new Promise((r) => setImmediate(r));
        assert.equal(done, false, 'Infinity stays unlimited after the loading notice');
    } finally {
        timers.reset();
    }
});

test('a worker file that did not load: the error says what to do; a crash keeps its own message', async () => {
    const failing = (event) => new DecoderClient(() => {
        const worker = new FakeWorker(() => null);
        worker.postMessage = () => queueMicrotask(() => worker.onerror(event));
        return worker;
    }, CONFIG);
    // Browsers send an event without a message when the file cannot be loaded.
    await assert.rejects(failing({ type: 'error' }).ready(), (error) => /did not load/.test(error.message)
        && error.message.includes("optimizeDeps: { exclude: ['qr-camera-scanner'] }")
        && error.message.includes('llms.txt'));
    await assert.rejects(failing({ type: 'error', message: 'Uncaught TypeError: x' }).ready(), { message: 'Uncaught TypeError: x' });
});
