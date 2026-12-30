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

            async detect(image) {
                return typeof detected === 'function' ? detected(image) : detected;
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

/** A stand-in ImageData: every pixel from pixel(x, y), as [r, g, b, a]. */
class FakeImageData {
    constructor(width, height, pixel) {
        this.width = width;
        this.height = height;
        this.data = new Uint8ClampedArray(width * height * 4);
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) this.data.set(pixel(x, y), (y * width + x) * 4);
        }
    }
}

test('brightness is measured across the whole picture, not down one edge', async (t) => {
    globalThis.ImageData = FakeImageData;
    t.after(() => {
        delete globalThis.ImageData;
    });
    detected = [];
    // White, with a dark strip of a twentieth on the left. 720 x 1280 is a phone held upright.
    for (const [width, height] of [[720, 1280], [1280, 720], [512, 512], [480, 640], [5, 5]]) {
        const image = new FakeImageData(width, height, (x) => (x < width / 20 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
        const { luma } = await ask({ id: 4, type: 'decode', image, measure: true });
        assert.ok(luma > 200 && luma < 256, `${width}x${height}: ${luma}`);
        // The same strip along the top.
        const top = new FakeImageData(width, height, (x, y) => (y < height / 20 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
        const down = await ask({ id: 4, type: 'decode', image: top, measure: true });
        assert.ok(down.luma > 200 && down.luma < 256, `${width}x${height}, top: ${down.luma}`);
    }
});

test('transparent parts: nothing found in a picture with transparent parts, so it is read again on white', async (t) => {
    globalThis.ImageData = FakeImageData;
    t.after(() => {
        delete globalThis.ImageData;
    });
    const black = (x) => (x === 0 ? [0, 0, 0, 255] : [0, 0, 0, 0]);
    let reads = [];
    detected = (image) => {
        reads.push([...image.data.slice(0, 8)]);
        return reads.length === 2 ? [{ rawValue: 'seen', format: 'qr_code', cornerPoints: [] }] : [];
    };
    const reply = await ask({ id: 5, type: 'decode', image: new FakeImageData(2, 1, black), measure: false, transparent: true });
    assert.deepEqual(reads[1], [0, 0, 0, 255, 255, 255, 255, 255], 'transparent became white, black stayed');
    assert.equal(reply.results[0].data, 'seen');

    reads = [];
    await ask({ id: 6, type: 'decode', image: new FakeImageData(2, 1, black), measure: false });
    assert.equal(reads.length, 1, 'only when asked for (not for camera pictures)');

    reads = [];
    detected = () => {
        reads.push(1);
        return [{ rawValue: 'white on transparent', format: 'qr_code', cornerPoints: [] }];
    };
    const first = await ask({ id: 9, type: 'decode', image: new FakeImageData(2, 1, black), measure: false, transparent: true });
    assert.equal(first.results[0].data, 'white on transparent');
    assert.equal(reads.length, 1, 'found as it is: not read again');

    reads = [];
    detected = (image) => {
        reads.push([...image.data]);
        return [];
    };
    await ask({ id: 10, type: 'decode', image: new FakeImageData(1, 1, () => [100, 0, 200, 51]), measure: false, transparent: true });
    assert.deepEqual(reads[1], [224, 204, 244, 255], 'a fifth of the colour, the rest white');

    reads = [];
    await ask({ id: 7, type: 'decode', image: new FakeImageData(2, 1, () => [9, 9, 9, 255]), measure: false, transparent: true });
    assert.equal(reads.length, 1, 'nothing transparent: not read twice');
});

test('a decoder that reports its own failure as an empty code gives an error, not a code', async () => {
    detected = [{ rawValue: '', format: 'unknown', cornerPoints: [{ x: 0, y: 0 }] }];
    const reply = await ask({ id: 8, type: 'decode', image: { close() {} }, measure: false });
    assert.equal(reply.results, undefined);
    assert.match(reply.error, /could not read/);
});

test('transparent parts: a picture that cannot be copied for the second read has no code, not an error', async (t) => {
    detected = [];
    globalThis.OffscreenCanvas = class {
        getContext() {
            return { drawImage() {}, getImageData() { throw new RangeError('out of memory'); } };
        }
    };
    t.after(() => {
        delete globalThis.OffscreenCanvas;
    });
    const reply = await ask({ id: 11, type: 'decode', image: { width: 9, height: 9, close() {} }, measure: false, transparent: true });
    assert.deepEqual(reply.results, []);
});

test('transparent parts: a light code with soft edges, lost on white too, is read on black; the first copy is not mixed in', async (t) => {
    globalThis.ImageData = FakeImageData;
    t.after(() => {
        delete globalThis.ImageData;
    });
    const reads = [];
    detected = (image) => {
        reads.push([...image.data]);
        return reads.length === 3 ? [{ rawValue: 'light', format: 'qr_code', cornerPoints: [] }] : [];
    };
    const half = new FakeImageData(2, 1, (x) => [255, 255, 255, x ? 51 : 0]);
    const reply = await ask({ id: 12, type: 'decode', image: half, measure: false, transparent: true });
    assert.deepEqual(reads[1], [255, 255, 255, 255, 255, 255, 255, 255]);
    assert.deepEqual(reads[2], [0, 0, 0, 255, 51, 51, 51, 255]);
    assert.equal(reply.results[0].data, 'light');
});

test('a .wasm file that does not load: the error names the file and where to look', async () => {
    const reply = await ask({ id: 13, type: 'init', wasmUrl: 'data:application/wasm,missing', preferNative: false, formats: ['qr_code'] });
    assert.match(reply.error, /did not load/);
    assert.ok(reply.error.includes('data:application/wasm,missing'), reply.error);
    assert.ok(reply.error.includes('llms.txt'), reply.error);
});
