/**
 * Scanner options: defaults and validation.
 *
 * @module qr-camera-scanner/defaults
 */

/**
 * @typedef {import('./region.js').Region} Region
 * @typedef {'environment' | 'user'} FacingMode
 */

/**
 * Default value of every option. Each is described in llms.txt ("Options")
 * and src/index.d.ts.
 */
export const DEFAULT_OPTIONS = Object.freeze({
    /** @type {FacingMode | string} 'environment', 'user' or a deviceId. */
    camera: 'environment',
    /** Barcode formats to read, as BarcodeDetector names them. */
    formats: Object.freeze(['qr_code']),
    /** Upper bound on reads per second. Every read costs one frame copy. */
    maxScansPerSecond: 10,
    /** Ideal camera picture size; a bigger picture costs more per read. */
    width: 1280,
    height: 720,
    /** @type {MediaTrackConstraints | null} Extra getUserMedia video constraints, merged last. */
    videoConstraints: null,
    /** @type {HTMLElement | ((video: HTMLVideoElement) => Region | null) | null} */
    region: null,
    /**
     * @type {number | null} What is read when no region applies: null, the
     * whole picture; a number, a middle square of that share of the shorter side.
     */
    centerRegionShare: null,
    mirrorFrontCamera: true,
    meterOnRegion: true,
    releaseWhenHidden: true,
    preferNative: true,
    /**
     * @type {string | null} null: the zxing_reader.wasm next to scanner.js
     * (resolved there with import.meta.url, so bundlers can find it).
     */
    wasmUrl: null,
    /** @type {(() => Worker) | null} null: the bundled decode-worker.js (created in scanner.js). */
    workerFactory: null,
    /** @type {((error: unknown) => void) | null} */
    onError: null,
    repeatQuietMs: 0,
    /** @type {((dark: boolean) => void) | null} */
    onDarkChange: null,
    darkThreshold: 50,
    darkForMs: 2000,
    darkCheckIntervalMs: 1000,
    /** @type {((slow: boolean) => void) | null} */
    onSlowChange: null,
    slowFps: 8,
    slowForMs: 4000,
    slowCheckIntervalMs: 1000,
    collectStats: false,
    statsWindowMs: 2000,
});

/**
 * `value` if it is a finite number within [min, max], otherwise `fallback`.
 *
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function numberIn(value, min, max, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number >= min && number <= max ? number : fallback;
}

/**
 * Defaults filled in and numeric options brought into range. Invalid numbers
 * fall back to their default rather than throwing: a typo in a timing option
 * should not take the camera down.
 *
 * @param {Partial<typeof DEFAULT_OPTIONS>} [options]
 * @returns {typeof DEFAULT_OPTIONS}
 */
export function resolveOptions(options = {}) {
    const merged = { ...DEFAULT_OPTIONS, ...options };
    const d = DEFAULT_OPTIONS;
    const formats = Array.isArray(merged.formats) && merged.formats.length
        ? merged.formats.map(String)
        : [...d.formats];

    return {
        ...merged,
        formats,
        maxScansPerSecond: numberIn(merged.maxScansPerSecond, 0.1, 120, d.maxScansPerSecond),
        width: numberIn(merged.width, 1, 16384, d.width),
        height: numberIn(merged.height, 1, 16384, d.height),
        centerRegionShare: merged.centerRegionShare == null ? null : numberIn(merged.centerRegionShare, 0.05, 1, d.centerRegionShare),
        repeatQuietMs: numberIn(merged.repeatQuietMs, 0, Number.MAX_SAFE_INTEGER, d.repeatQuietMs),
        darkThreshold: numberIn(merged.darkThreshold, 0, 255, d.darkThreshold),
        darkForMs: numberIn(merged.darkForMs, 0, Number.MAX_SAFE_INTEGER, d.darkForMs),
        darkCheckIntervalMs: numberIn(merged.darkCheckIntervalMs, 50, Number.MAX_SAFE_INTEGER, d.darkCheckIntervalMs),
        slowFps: numberIn(merged.slowFps, 0.1, 120, d.slowFps),
        slowForMs: numberIn(merged.slowForMs, 0, Number.MAX_SAFE_INTEGER, d.slowForMs),
        slowCheckIntervalMs: numberIn(merged.slowCheckIntervalMs, 100, 60_000, d.slowCheckIntervalMs),
        // Every read in the window is kept, so the window may be at most a
        // minute (a longer value falls back to the default, like any other).
        statsWindowMs: numberIn(merged.statsWindowMs, 100, 60_000, d.statsWindowMs),
    };
}
