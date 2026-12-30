/**
 * Decode worker: reads barcodes from frames off the page's main thread.
 *
 * Uses the browser's BarcodeDetector when it supports every requested
 * format, otherwise ZXing-C++ compiled to WebAssembly (barcode-detector's
 * ponyfill). The pixel copy happens here too, so the page never blocks on it.
 *
 * Protocol (every reply carries the request's `id`):
 *
 *   → { type: 'init', wasmUrl, preferNative, formats }
 *   ← { engine, acceptsBitmap }
 *
 *   → { type: 'decode', image, measure, transparent }
 *                                                  image: ImageBitmap | ImageData; transparent: it
 *                                                  may have transparent parts, so when nothing is
 *                                                  found, read again with a background behind them
 *   ← { loading: true }                            optional: switching to ZXing, more time needed
 *   ← { results: [{ data, format, cornerPoints }, ...], luma, engine, acceptsBitmap }
 *                                                  every code found, [] when none
 *
 *   ← { error, fatal }                             on failure; fatal: this worker cannot decode any more
 *
 * `engine` comes with every decode reply because a native detector that
 * fails at runtime is replaced by ZXing.
 *
 * @module qr-camera-scanner/worker
 */
import { BarcodeDetector as ZXingDetector, prepareZXingModule } from 'barcode-detector/ponyfill';

/** Side of the thumbnail, or of the grid of pixels, the brightness is measured on. */
const LUMA_SAMPLE_SIDE = 16;
/** ITU-R BT.601 luma weights. */
const LUMA_WEIGHTS = Object.freeze({ r: 0.299, g: 0.587, b: 0.114 });
/**
 * Put behind a picture's transparent parts, in this order, when nothing is
 * found without: white for dark codes, black for light ones.
 */
const BACKGROUNDS = Object.freeze([255, 0]);
/** Errors after which a native detector is given up for ZXing. */
const NATIVE_DETECTOR_BROKEN = /not implemented|service unavailable/i;

/** @type {{ detect(image: ImageBitmapSource): Promise<any[]> } | null} */
let detector = null;
/** @type {'native' | 'zxing' | null} */
let engine = null;
/** @type {string | null} */
let wasmUrl = null;
/** @type {string[]} */
let formats = ['qr_code'];
/** @type {OffscreenCanvas | null} */
let lumaCanvas = null;

/**
 * Switches to ZXing and loads its WebAssembly right away, so a file that
 * cannot load fails init instead of every read.
 */
async function useZXing() {
    // Never barcode-detector's default location (a public CDN).
    if (!wasmUrl) {
        throw new Error('qr-camera-scanner: no wasmUrl for the ZXing decoder');
    }
    try {
        await prepareZXingModule({
            fireImmediately: true,
            overrides: {
                locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
            },
        });
    } catch (error) {
        throw new Error(`The decoder file ${wasmUrl} did not load. See "Troubleshooting" in `
            + `node_modules/qr-camera-scanner/llms.txt. (${(error && error.message) || error})`);
    }
    detector = new ZXingDetector({ formats });
    engine = 'zxing';
}

/**
 * @returns {Promise<boolean>} whether a native detector reading every requested format was set up
 */
async function useNative() {
    if (typeof self.BarcodeDetector !== 'function') return false;
    try {
        const supported = await self.BarcodeDetector.getSupportedFormats();
        if (!formats.every((format) => supported.includes(format))) return false;
        detector = new self.BarcodeDetector({ formats });
        engine = 'native';
        return true;
    } catch {
        return false;
    }
}

function state() {
    return {
        engine,
        // ZXing reads an ImageBitmap through an OffscreenCanvas (Safari 16.4+);
        // without one the page sends ImageData.
        acceptsBitmap: engine === 'native' || typeof OffscreenCanvas === 'function',
    };
}

/**
 * @param {{ wasmUrl?: string, preferNative?: boolean, formats?: string[] }} message
 */
async function init(message) {
    wasmUrl = message.wasmUrl || null;
    if (Array.isArray(message.formats) && message.formats.length) {
        formats = message.formats;
    }
    if (!(message.preferNative !== false && (await useNative()))) {
        await useZXing();
    }
    return state();
}

/**
 * @param {ImageBitmap | ImageData} image
 * @returns {image is ImageData}
 */
function isImageData(image) {
    return typeof ImageData === 'function' && image instanceof ImageData;
}

/**
 * Mean brightness (0-255) of the image, or null if it cannot be read here.
 *
 * @param {ImageBitmap | ImageData} image
 * @returns {number | null}
 */
function meanLuma(image) {
    let sample;
    if (isImageData(image)) {
        sample = image; // no OffscreenCanvas to scale it with
    } else if (typeof OffscreenCanvas === 'function') {
        lumaCanvas = lumaCanvas || new OffscreenCanvas(LUMA_SAMPLE_SIDE, LUMA_SAMPLE_SIDE);
        const context = /** @type {OffscreenCanvasRenderingContext2D} */ (lumaCanvas.getContext('2d', { willReadFrequently: true }));
        context.drawImage(image, 0, 0, LUMA_SAMPLE_SIDE, LUMA_SAMPLE_SIDE);
        sample = context.getImageData(0, 0, LUMA_SAMPLE_SIDE, LUMA_SAMPLE_SIDE);
    } else {
        return null;
    }
    const { data, width, height } = sample;
    if (!width || !height) return null;
    let sum = 0;
    for (let row = 0; row < LUMA_SAMPLE_SIDE; row++) {
        const y = Math.floor(((row + 0.5) * height) / LUMA_SAMPLE_SIDE);
        for (let column = 0; column < LUMA_SAMPLE_SIDE; column++) {
            const x = Math.floor(((column + 0.5) * width) / LUMA_SAMPLE_SIDE);
            const i = (y * width + x) * 4;
            sum += LUMA_WEIGHTS.r * data[i] + LUMA_WEIGHTS.g * data[i + 1] + LUMA_WEIGHTS.b * data[i + 2];
        }
    }
    return sum / LUMA_SAMPLE_SIDE ** 2;
}

/**
 * The image's pixels when some of them are transparent, else null; also null
 * when they cannot be looked at here (e.g. too large to copy).
 *
 * @param {ImageBitmap | ImageData} image
 * @returns {ImageData | null}
 */
function transparentPixels(image) {
    let picture;
    if (isImageData(image)) {
        picture = image;
    } else if (typeof OffscreenCanvas === 'function') {
        try {
            const context = /** @type {OffscreenCanvasRenderingContext2D} */ (
                new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true }));
            context.drawImage(image, 0, 0);
            picture = context.getImageData(0, 0, image.width, image.height);
        } catch {
            return null;
        }
    } else {
        return null;
    }
    for (let i = 3; i < picture.data.length; i += 4) {
        if (picture.data[i] !== 255) return picture;
    }
    return null;
}

/**
 * Writes the pixels `from`, with a grey `shade` behind their transparent
 * parts, to `to`.
 *
 * @param {Uint8ClampedArray} from
 * @param {Uint8ClampedArray} to
 * @param {number} shade 0-255
 */
function paintOver(from, to, shade) {
    for (let i = 0; i < from.length; i += 4) {
        const alpha = from[i + 3] / 255;
        for (let channel = i; channel < i + 3; channel++) {
            to[channel] = from[channel] * alpha + shade * (1 - alpha);
        }
        to[i + 3] = 255;
    }
}

/** An error after which this worker can no longer decode; the page then gives it up. */
class FatalError extends Error {}

/**
 * What the detector finds; a native one that is broken is replaced by ZXing.
 *
 * @param {ImageBitmap | ImageData} image
 * @param {number} id the request, for the "loading" notice
 * @returns {Promise<any[]>}
 */
async function detect(image, id) {
    let codes;
    try {
        codes = await detector.detect(image);
    } catch (error) {
        const message = String((error && error.message) || error);
        if (engine !== 'native' || !NATIVE_DETECTOR_BROKEN.test(message)) throw error;
        // Loading ZXing takes longer than one frame may: tell the page.
        self.postMessage({ id, loading: true });
        try {
            await useZXing();
        } catch (loadError) {
            throw new FatalError(String((loadError && loadError.message) || loadError));
        }
        codes = await detector.detect(image);
    }
    // ZXing reports a failure of its own (a picture too large for it) as a
    // code with no text and no format.
    if (codes.some((code) => code.format === 'unknown' && !code.rawValue)) {
        throw new Error('The decoder could not read this picture');
    }
    return codes;
}

/**
 * @param {ImageBitmap | ImageData} image closed afterwards when it is a bitmap
 * @param {number} id the request
 * @param {boolean} transparent the image may have transparent parts. Decoders
 *   ignore transparency and mostly see such parts as black, so a dark code on
 *   them is lost, and a light one with soft edges (scaled down) can be.
 */
async function decode(image, id, transparent) {
    try {
        let codes = await detect(image, id);
        const picture = transparent && !codes.length ? transparentPixels(image) : null;
        if (picture) {
            const original = picture.data.slice();
            for (const shade of BACKGROUNDS) {
                paintOver(original, picture.data, shade);
                codes = await detect(picture, id);
                if (codes.length) break;
            }
        }
        return codes.map((code) => ({
            data: code.rawValue,
            format: code.format,
            cornerPoints: code.cornerPoints.map(({ x, y }) => ({ x, y })),
        }));
    } finally {
        if (image && typeof image.close === 'function') image.close();
    }
}

self.onmessage = async ({ data: message }) => {
    if (!message || typeof message.id !== 'number') {
        // Not from the scanner; still let go of a frame if one came with it.
        if (message && message.image && typeof message.image.close === 'function') message.image.close();
        return;
    }
    const image = message.type === 'decode' ? message.image : null;
    try {
        if (message.type === 'init') {
            self.postMessage({ id: message.id, ...(await init(message)) });
        } else if (message.type === 'decode') {
            if (!image) throw new Error('decode request without an image');
            // Measured first: decoding closes the bitmap.
            const luma = message.measure ? meanLuma(image) : null;
            const results = await decode(image, message.id, !!message.transparent);
            self.postMessage({ id: message.id, results, luma, ...state() });
        }
    } catch (error) {
        if (image && typeof image.close === 'function') image.close();
        self.postMessage({
            id: message.id,
            error: String((error && error.message) || error),
            fatal: error instanceof FatalError,
        });
    }
};
