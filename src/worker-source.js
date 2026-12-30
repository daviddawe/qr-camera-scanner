/**
 * Where the decoder comes from by default: the worker module and the ZXing
 * WebAssembly file shipped next to this file. Resolved with import.meta.url,
 * so bundlers find and copy both. Shared by the camera scanner and
 * scanImage(), so they always load the same files.
 *
 * @module qr-camera-scanner/worker-source
 */

/** Why the bundled files cannot be used in a bundle that does not know its own address (e.g. esbuild's iife output). */
const NO_ADDRESS = 'qr-camera-scanner: this bundle does not know its own address, so it cannot find the worker '
    + 'and the .wasm file. Pass both options, workerFactory and wasmUrl, with files you serve yourself.';

/**
 * Address of the bundled zxing_reader.wasm (never a CDN). Worked out only when
 * it is needed: some bundles do not know their own address, and importing the
 * package must not fail there.
 *
 * @returns {string}
 */
export function defaultWasmUrl() {
    try {
        return new URL('./zxing_reader.wasm', import.meta.url).href;
    } catch {
        throw new Error(NO_ADDRESS);
    }
}

/** Starts the bundled decode worker. */
export function createDefaultWorker() {
    try {
        return new Worker(new URL('./decode-worker.js', import.meta.url), { type: 'module' });
    } catch (error) {
        throw error instanceof TypeError ? new Error(NO_ADDRESS) : error; // else the browser refused the worker
    }
}
