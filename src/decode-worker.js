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
 *   → { type: 'decode', image, measure }          image: ImageBitmap | ImageData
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

/** Side of the thumbnail the brightness is measured on. */
const LUMA_SAMPLE_SIDE = 16;
/** Pixels sampled from ImageData when there is no OffscreenCanvas to scale with. */
const LUMA_SAMPLE_COUNT = 256;
/** ITU-R BT.601 luma weights. */
const LUMA_WEIGHTS = Object.freeze({ r: 0.299, g: 0.587, b: 0.114 });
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
    await prepareZXingModule({
        fireImmediately: true,
        overrides: {
            locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
        },
    });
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
 * Mean brightness (0-255) of the image, or null if it cannot be read here.
 *
 * @param {ImageBitmap | ImageData} image
 * @returns {number | null}
 */
function meanLuma(image) {
    let pixels;
    let stride = 4;
    if (typeof ImageData === 'function' && image instanceof ImageData) {
        pixels = image.data;
        stride = Math.max(1, Math.floor(pixels.length / 4 / LUMA_SAMPLE_COUNT)) * 4;
    } else if (typeof OffscreenCanvas === 'function') {
        lumaCanvas = lumaCanvas || new OffscreenCanvas(LUMA_SAMPLE_SIDE, LUMA_SAMPLE_SIDE);
        const context = /** @type {OffscreenCanvasRenderingContext2D} */ (lumaCanvas.getContext('2d', { willReadFrequently: true }));
        context.drawImage(image, 0, 0, LUMA_SAMPLE_SIDE, LUMA_SAMPLE_SIDE);
        pixels = context.getImageData(0, 0, LUMA_SAMPLE_SIDE, LUMA_SAMPLE_SIDE).data;
    } else {
        return null;
    }
    let sum = 0;
    let count = 0;
    for (let i = 0; i < pixels.length; i += stride) {
        sum += LUMA_WEIGHTS.r * pixels[i] + LUMA_WEIGHTS.g * pixels[i + 1] + LUMA_WEIGHTS.b * pixels[i + 2];
        count++;
    }
    return count ? sum / count : null;
}

/** An error after which this worker can no longer decode; the page then gives it up. */
class FatalError extends Error {}

/**
 * @param {ImageBitmap | ImageData} image closed afterwards when it is a bitmap
 * @param {number} id the request, for the "loading" notice
 */
async function decode(image, id) {
    try {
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
            const results = await decode(image, message.id);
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
