// The decode worker, run in Node with a stand-in for the browser's
// BarcodeDetector: what it answers to the page.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

const replies = [];
let detected = [];

before(async () => {
    globalThis.self = {
        postMessage: (message) => replies.push(message),
        BarcodeDetector: class {
            static async getSupportedFormats() {
                return ['qr_code'];
            }

            async detect() {
                return detected;
            }
        },
    };
    await import('../src/decode-worker.js');
});

after(() => {
    delete globalThis.self;
});

/** Sends a message to the worker and returns its answer. */
async function ask(message) {
    const before = replies.length;
    await globalThis.self.onmessage({ data: message });
    return replies.slice(before).pop();
}

test('the worker starts on the browser\'s own detector when it reads the formats asked for', async () => {
    const reply = await ask({ id: 1, type: 'init', wasmUrl: '/zxing_reader.wasm', preferNative: true, formats: ['qr_code'] });
    assert.deepEqual(reply, { id: 1, engine: 'native', acceptsBitmap: true });
});

test('every code in the picture is answered, as plain data, and the picture let go', async () => {
    detected = [
        { rawValue: 'first', format: 'qr_code', cornerPoints: [{ x: 1, y: 2 }, { x: 3, y: 4 }], boundingBox: {} },
        { rawValue: 'second', format: 'qr_code', cornerPoints: [{ x: 5, y: 6 }], boundingBox: {} },
    ];
    let closed = false;
    const reply = await ask({ id: 2, type: 'decode', image: { close: () => { closed = true; } }, measure: false });
    assert.deepEqual(reply.results, [
        { data: 'first', format: 'qr_code', cornerPoints: [{ x: 1, y: 2 }, { x: 3, y: 4 }] },
        { data: 'second', format: 'qr_code', cornerPoints: [{ x: 5, y: 6 }] },
    ]);
    assert.equal(reply.id, 2);
    assert.equal(closed, true);
});

test('nothing in the picture: an empty list', async () => {
    detected = [];
    const reply = await ask({ id: 3, type: 'decode', image: { close() {} }, measure: false });
    assert.deepEqual(reply.results, []);
});
