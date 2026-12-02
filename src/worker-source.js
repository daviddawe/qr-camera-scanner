/**
 * Where the decoder comes from by default: the worker module and the ZXing
 * WebAssembly file shipped next to this file. Resolved with import.meta.url,
 * so bundlers find and copy both. Shared by the camera scanner and
 * scanImage(), so they always load the same files.
 *
 * @module qr-camera-scanner/worker-source
 */

/** The bundled zxing_reader.wasm (never a CDN). */
export const DEFAULT_WASM_URL = new URL('./zxing_reader.wasm', import.meta.url).href;

/** Starts the bundled decode worker. */
export function createDefaultWorker() {
    return new Worker(new URL('./decode-worker.js', import.meta.url), { type: 'module' });
}
