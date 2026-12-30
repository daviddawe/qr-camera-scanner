/**
 * Reads every code in still pictures: photos or files the user picked,
 * <img>, <canvas>, ImageBitmap, ImageData. No camera, no <video>, no camera
 * permission. Decodes in a worker with the same decoder as the camera
 * scanner (the browser's BarcodeDetector, else the bundled ZXing
 * WebAssembly, never a CDN).
 *
 * ImageScanner keeps one worker for many pictures; scanImage() is a one-off
 * ImageScanner, closed when done.
 *
 * @module qr-camera-scanner/scan-image
 */
import { DecoderClient } from './decoder-client.js';
import { resolveScanImageOptions, SCAN_IMAGE_DEFAULTS } from './defaults.js';
import { createDefaultWorker, defaultWasmUrl } from './worker-source.js';

/**
 * @typedef {import('./decoder-client.js').DecodedCode} ScanResult
 * @typedef {Blob | HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap | ImageData | SVGImageElement | VideoFrame} ScanImageSource
 * @typedef {{ width: number, height: number }} Size
 * @typedef {{ bitmap: ImageBitmap, scaleX: number, scaleY: number }} OpenedPicture
 *   scaleX/Y: picture pixels per bitmap pixel, from the sizes actually produced
 */

/** What ImageScanner's close signal resolves to. */
const CLOSED = Symbol('closed');

/** @returns {Error} */
function closedError() {
    return new Error('ImageScanner: closed');
}

/**
 * @param {unknown} value
 * @param {string} name a global constructor, which may not exist here
 * @returns {boolean}
 */
function isA(value, name) {
    const type = /** @type {any} */ (globalThis)[name];
    return typeof type === 'function' && value instanceof type;
}

/**
 * Resolves once the <img> has loaded (its size is known; its pixels need not
 * be unpacked yet), rejects if it cannot load.
 *
 * @param {HTMLImageElement} img
 * @returns {Promise<void>}
 */
function loaded(img) {
    const failed = () => new DOMException('The image could not be loaded', 'InvalidStateError');
    if (img.complete) {
        return img.naturalWidth ? Promise.resolve() : Promise.reject(failed());
    }
    return new Promise((resolve, reject) => {
        const done = (ok) => () => {
            img.removeEventListener('load', onLoad);
            img.removeEventListener('error', onError);
            if (ok) resolve(); else reject(failed());
        };
        const onLoad = done(true);
        const onError = done(false);
        img.addEventListener('load', onLoad);
        img.addEventListener('error', onError);
    });
}

/**
 * The size of a picture that is already decoded pixels, else null. These are
 * also the pictures an app may draw over or close right after asking for a scan.
 *
 * @param {ScanImageSource} image
 * @returns {Size | null}
 */
function pixelSizeOf(image) {
    if (isA(image, 'ImageData') || isA(image, 'ImageBitmap') || isA(image, 'HTMLCanvasElement') || isA(image, 'OffscreenCanvas')) {
        const { width, height } = /** @type {ImageData} */ (image);
        return { width, height };
    }
    if (isA(image, 'VideoFrame')) {
        const frame = /** @type {VideoFrame} */ (image);
        return { width: frame.displayWidth, height: frame.displayHeight };
    }
    return null;
}

/** @param {HTMLImageElement} img @returns {Size} */
const naturalSize = (img) => ({ width: img.naturalWidth, height: img.naturalHeight });

/**
 * A bitmap of the picture whose longest side (per `size`) is at most
 * `maxSide`. Only that side is asked for; the browser scales the other to
 * keep the picture's own proportions, so a picture it turned differently
 * (a photo's stored rotation) comes back in a different shape and can be
 * noticed, instead of being squeezed into the asked shape.
 *
 * @param {ImageBitmapSource} source
 * @param {Size} size the picture's size, as far as known
 * @param {number} maxSide
 * @returns {Promise<ImageBitmap>}
 */
function bitmapOf(source, size, maxSide) {
    if (!(Math.max(size.width, size.height) > maxSide)) return createImageBitmap(source);
    const side = Math.max(1, Math.round(maxSide));
    return createImageBitmap(source, size.width >= size.height
        ? { resizeWidth: side, resizeQuality: 'high' }
        : { resizeHeight: side, resizeQuality: 'high' });
}

/** @param {{ width: number, height: number }} a @returns {number} */
const longSide = (a) => Math.max(a.width, a.height);

/**
 * The bitmap drawn smaller on a canvas, for a browser that ignores
 * createImageBitmap's resize options. Null without a canvas to draw on.
 *
 * @param {ImageBitmap} bitmap
 * @param {number} maxSide
 * @returns {Promise<ImageBitmap | null>}
 */
async function shrinkOnCanvas(bitmap, maxSide) {
    const shrink = longSide(bitmap) / maxSide;
    const width = Math.max(1, Math.round(bitmap.width / shrink));
    const height = Math.max(1, Math.round(bitmap.height / shrink));
    let canvas = null;
    if (typeof OffscreenCanvas === 'function') {
        canvas = new OffscreenCanvas(width, height);
    } else if (typeof document !== 'undefined') {
        canvas = Object.assign(document.createElement('canvas'), { width, height });
    }
    if (!canvas) return null;
    const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
    context.drawImage(bitmap, 0, 0, width, height);
    return createImageBitmap(canvas);
}

/**
 * The bitmap, or a smaller copy of it whose longest side is at most
 * `maxSide` (the bitmap is then closed): through createImageBitmap, and on a
 * canvas if the browser ignored the size asked for.
 *
 * @param {ImageBitmap} bitmap
 * @param {number} maxSide
 * @returns {Promise<ImageBitmap>}
 */
async function withinMaxSide(bitmap, maxSide) {
    if (!(longSide(bitmap) > maxSide)) return bitmap;
    let smaller = await bitmapOf(bitmap, bitmap, maxSide);
    if (longSide(smaller) > maxSide) {
        smaller.close();
        smaller = await shrinkOnCanvas(bitmap, maxSide);
        if (!smaller) return bitmap; // nothing to draw on: read it as it is
    }
    bitmap.close();
    return smaller;
}

/**
 * The picture as an ImageBitmap of our own (the caller's stays theirs),
 * its longest side at most `maxSide`.
 *
 * Decoded pixels (a canvas, a bitmap) are copied before this returns its
 * promise, so what the app does with them next does not matter.
 *
 * @param {ScanImageSource} image
 * @param {number} maxSide
 * @returns {Promise<OpenedPicture>}
 */
async function toBitmap(image, maxSide) {
    if (typeof globalThis.createImageBitmap !== 'function') {
        throw new Error('qr-camera-scanner: this browser cannot read pictures (no createImageBitmap)');
    }
    if (isA(image, 'Blob') && typeof Image === 'function' && typeof URL.createObjectURL === 'function') {
        return openFile(/** @type {Blob} */ (image), maxSide);
    }
    if (isA(image, 'HTMLImageElement')) {
        const img = /** @type {HTMLImageElement} */ (image);
        await loaded(img);
        return openPicture(img, naturalSize(img), maxSide);
    }
    return openPicture(/** @type {ImageBitmapSource} */ (image), pixelSizeOf(image), maxSide);
}

/**
 * Opens a file. An <img> reads its size first, from the file's header, so
 * that it can be opened straight at the smaller size. Files that only an
 * <img> can open (SVG) are then taken from there.
 *
 * @param {Blob} file
 * @param {number} maxSide
 * @returns {Promise<OpenedPicture>}
 */
async function openFile(file, maxSide) {
    const url = URL.createObjectURL(file);
    try {
        const img = new Image();
        img.src = url;
        const readable = await loaded(img).then(() => true, () => false);
        try {
            return await openPicture(file, readable ? naturalSize(img) : null, maxSide);
        } catch (error) {
            if (!readable) throw error;
            return await openPicture(img, naturalSize(img), maxSide);
        }
    } finally {
        URL.revokeObjectURL(url);
    }
}

/**
 * Opens a picture. When its size is known up front, the browser is asked to
 * open it straight at the smaller size; otherwise it is opened in full, then
 * scaled. Corner points are later mapped onto the picture as the browser
 * opened it: with a photo's stored rotation (EXIF) applied or not, which
 * browsers differ on.
 *
 * @param {ImageBitmapSource} source
 * @param {Size | null} known
 * @param {number} maxSide
 * @returns {Promise<OpenedPicture>}
 */
async function openPicture(source, known, maxSide) {
    /** The picture's size as the browser opens it. @type {Size} */
    let size;
    let bitmap;
    if (known && known.width && known.height) {
        size = known;
        bitmap = await bitmapOf(source, size, maxSide);
        // A different shape than asked for: this browser opened the photo
        // without (or with) its stored rotation, unlike the <img> the size
        // came from, so its own size is the turned one. The wrong side was
        // shrunk; withinMaxSide() below brings the other within maxSide.
        const turned = size.width !== size.height && (size.width > size.height) !== (bitmap.width > bitmap.height);
        if (turned) size = { width: known.height, height: known.width };
    } else {
        bitmap = await createImageBitmap(source);
        size = { width: bitmap.width, height: bitmap.height };
    }
    bitmap = await withinMaxSide(bitmap, maxSide);
    return { bitmap, scaleX: size.width / bitmap.width, scaleY: size.height / bitmap.height };
}

/**
 * Closes a picture nobody will read, as soon as it is there.
 *
 * @param {Promise<OpenedPicture>} pending
 */
function letGo(pending) {
    pending.then(({ bitmap }) => bitmap.close(), () => {});
}

/**
 * The bitmap as ImageData, for a decoder that cannot read bitmaps.
 *
 * @param {ImageBitmap} bitmap closed here
 * @returns {ImageData}
 */
function toImageData(bitmap) {
    try {
        const canvas = typeof OffscreenCanvas === 'function'
            ? new OffscreenCanvas(bitmap.width, bitmap.height)
            : Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
        const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height);
    } finally {
        bitmap.close();
    }
}

/**
 * Reads still pictures with one worker, for many pictures in a row. Scans
 * run one at a time, in the order asked, so each time limit counts only
 * its own picture. After a failure (a time limit, a decoder that stopped)
 * the next scan starts a fresh worker. close() when done: it also ends
 * scans still waiting, even one whose picture never loads.
 *
 * `_` members (not `#private`, see scanner.js) may change in any release.
 */
export class ImageScanner {
    /** @type {ReturnType<typeof resolveScanImageOptions>} */
    _options;
    /** @type {DecoderClient} */
    _decoder;
    /** The scan before the next one; scans wait for it. */
    _queue = Promise.resolve();
    _closed = false;
    /**
     * What close() calls to end the scan that is loading its picture: one
     * per scan, removed when it ends, so nothing builds up over many scans.
     * @type {Set<() => void>}
     */
    _onClose = new Set();

    /**
     * @param {Partial<typeof SCAN_IMAGE_DEFAULTS>} [options]
     */
    constructor(options = {}) {
        this._options = resolveScanImageOptions(options);
        const { formats, preferNative, wasmUrl, workerFactory } = this._options;
        this._decoder = new DecoderClient(workerFactory || createDefaultWorker, {
            wasmUrl: wasmUrl || defaultWasmUrl(),
            preferNative,
            formats,
        });
    }

    /**
     * Every code in the picture. Decoded pixels (a canvas, a bitmap,
     * ImageData, a video frame) are copied right away, so the app may draw
     * over or close them; a file or <img> is only opened when its turn
     * comes, so a long list of photos does not fill the memory.
     *
     * @param {ScanImageSource} image
     * @returns {Promise<ScanResult[]>} [] when none; corner points in the
     *   picture's pixels as the browser opened it, also when it was scaled
     */
    scan(image) {
        if (this._closed) return Promise.reject(closedError());
        const copied = pixelSizeOf(image) ? toBitmap(image, this._options.maxSide) : null;
        if (copied) copied.catch(() => {}); // _scan() hands the error to the caller, in turn
        // After the scan before. close() ends that one (it cuts off a picture
        // still loading and stops the decoder), so a waiting scan never hangs.
        const run = this._queue.then(() => this._scan(image, copied));
        this._queue = run.then(() => {}, () => {});
        return run;
    }

    /** Stops the worker; scans running or waiting, and later ones, reject. */
    close() {
        this._closed = true;
        this._onClose.forEach((end) => end());
        this._decoder.close();
    }

    /**
     * @param {ScanImageSource} image
     * @param {Promise<OpenedPicture> | null} copied the picture, when it was copied already
     * @returns {Promise<ScanResult[]>}
     */
    async _scan(image, copied) {
        if (this._closed) {
            if (copied) letGo(copied);
            throw closedError();
        }
        // Loading the picture has no time limit; close() still ends the wait.
        const pending = copied || toBitmap(image, this._options.maxSide);
        /** @type {() => void} */
        let end = () => {};
        const closing = new Promise((resolve) => {
            end = () => resolve(CLOSED);
        });
        this._onClose.add(end);
        let loadedOrClosed;
        try {
            loadedOrClosed = await Promise.race([pending, closing]);
        } finally {
            this._onClose.delete(end);
        }
        if (loadedOrClosed === CLOSED) {
            letGo(pending);
            throw closedError();
        }
        const { bitmap, scaleX, scaleY } = loadedOrClosed;
        let handedOver = false;
        try {
            this._decoder.reset(); // after a failure, start a fresh worker
            await this._decoder.ready();
            // The current engine: a native detector may have been replaced by ZXing since.
            const info = /** @type {import('./decoder-client.js').DecoderInfo} */ (this._decoder.info);
            const input = info.acceptsBitmap ? bitmap : toImageData(bitmap);
            handedOver = true;
            const transparent = !(isA(image, 'Blob') && /** @type {Blob} */ (image).type === 'image/jpeg'); // a JPEG cannot be
            const { results } = await this._decoder.decode(input, false, this._options.timeoutMs, transparent);
            return results.map((result) => ({
                ...result,
                cornerPoints: result.cornerPoints.map(({ x, y }) => ({ x: x * scaleX, y: y * scaleY })),
            }));
        } catch (error) {
            if (this._closed) throw closedError(); // the same answer however far the scan got
            throw error;
        } finally {
            if (!handedOver) bitmap.close();
        }
    }
}

/**
 * Every code in one still picture: a one-off ImageScanner, closed when done.
 *
 * @param {ScanImageSource} image
 * @param {Partial<typeof SCAN_IMAGE_DEFAULTS>} [options]
 * @returns {Promise<ScanResult[]>} [] when none
 */
export async function scanImage(image, options = {}) {
    const scanner = new ImageScanner(options);
    try {
        return await scanner.scan(image);
    } finally {
        scanner.close();
    }
}

export { SCAN_IMAGE_DEFAULTS };
