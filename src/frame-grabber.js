/**
 * Copies the scan area out of the current video frame.
 *
 * Preferred: an ImageBitmap from createImageBitmap(), which the browser
 * produces without blocking the main thread and which is handed to the worker
 * as is. Fallback: drawImage + getImageData on a canvas, a synchronous copy on
 * the main thread, for browsers without video sources for createImageBitmap
 * or a decoder that cannot read bitmaps. Internal to the package; `_` members
 * (not `#private`, see scanner.js) may change in any release.
 *
 * @module qr-camera-scanner/frame-grabber
 */

/**
 * @typedef {import('./region.js').Region} Region
 */

/**
 * createImageBitmap failures in a row before the canvas copy takes over for
 * good. A browser that cannot do it fails every time; a passing failure (a
 * frame caught between two streams) must not end the off-thread copy.
 */
export const BITMAP_FAILURE_LIMIT = 3;

/**
 * Copies the scan area of the current video frame, as an ImageBitmap when
 * the browser and decoder allow it, otherwise as ImageData.
 */
export class FrameGrabber {
    _bitmapUsable = typeof globalThis.createImageBitmap === 'function';
    _bitmapFailures = 0;
    /** @type {HTMLCanvasElement | null} */
    _canvas = null;

    /** Whether frames are still copied off the main thread. */
    get usesBitmaps() {
        return this._bitmapUsable;
    }

    /**
     * @param {HTMLVideoElement} video
     * @param {Region} region
     * @param {boolean} decoderAcceptsBitmap
     * @returns {Promise<ImageBitmap | ImageData>}
     */
    async grab(video, region, decoderAcceptsBitmap) {
        if (this._bitmapUsable && decoderAcceptsBitmap) {
            try {
                const bitmap = await createImageBitmap(video, region.x, region.y, region.width, region.height);
                this._bitmapFailures = 0;
                return bitmap;
            } catch {
                this._bitmapFailures++;
                if (this._bitmapFailures >= BITMAP_FAILURE_LIMIT) {
                    this._bitmapUsable = false;
                }
            }
        }
        return this._copyOnCanvas(video, region);
    }

    /**
     * @param {HTMLVideoElement} video
     * @param {Region} region
     * @returns {ImageData}
     */
    _copyOnCanvas(video, region) {
        const canvas = this._canvas || (this._canvas = document.createElement('canvas'));
        if (canvas.width !== region.width) canvas.width = region.width;
        if (canvas.height !== region.height) canvas.height = region.height;
        const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
        context.drawImage(video, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height);
        return context.getImageData(0, 0, region.width, region.height);
    }
}
