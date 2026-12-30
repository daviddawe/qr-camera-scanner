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
     * @type {string | null} null: the bundled zxing_reader.wasm (located in
     * worker-source.js with import.meta.url, so bundlers can find it).
     */
    wasmUrl: null,
    /** @type {(() => Worker) | null} null: the bundled decode-worker.js (started by worker-source.js). */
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
 * Defaults of scanImage(). The decoder settings are the scanner's own;
 * each is described in llms.txt and src/index.d.ts.
 */
export const SCAN_IMAGE_DEFAULTS = Object.freeze({
    formats: DEFAULT_OPTIONS.formats,
    /**
     * Longest side, in pixels, a picture is scaled down to before decoding.
     * Infinity: never scaled, at the caller's own risk (a 50-megapixel photo
     * can take seconds and hundreds of MB).
     */
    maxSide: 2048,
    /** How long the decode step may take; Infinity: no limit. */
    timeoutMs: 30_000,
    preferNative: DEFAULT_OPTIONS.preferNative,
    wasmUrl: DEFAULT_OPTIONS.wasmUrl,
    workerFactory: DEFAULT_OPTIONS.workerFactory,
});

/**
 * `options` over `defaults`. A value left undefined gives the default, as
 * if it was not given (wrappers pass their own optional settings on), and so
 * does null, unless null is a setting of its own (then it is the default).
 *
 * @template {object} T
 * @param {T} defaults
 * @param {Partial<T> | null} options
 * @returns {T}
 */
function withDefaults(defaults, options) {
    const given = Object.entries(options || {}).filter(([, value]) => value != null);
    return { ...defaults, ...Object.fromEntries(given) };
}

/**
 * The formats to read: a copy of the given list, or of the default when it
 * is missing or empty.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
function formatsOf(value) {
    return Array.isArray(value) && value.length ? value.map(String) : [...DEFAULT_OPTIONS.formats];
}

/**
 * A size or time limit: a number of at least 1, Infinity (no limit)
 * included; anything else gives `fallback`.
 *
 * @param {unknown} value
 * @param {number} fallback
 * @returns {number}
 */
function limitOf(value, fallback) {
    if (typeof value !== 'number' && typeof value !== 'string') return fallback; // not true -> 1
    const number = Number(value);
    return number >= 1 ? number : fallback;
}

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
    const merged = withDefaults(DEFAULT_OPTIONS, options);
    const d = DEFAULT_OPTIONS;

    return {
        ...merged,
        formats: formatsOf(merged.formats),
        maxScansPerSecond: numberIn(merged.maxScansPerSecond, 0.1, 120, d.maxScansPerSecond),
        width: numberIn(merged.width, 1, 16384, d.width),
        height: numberIn(merged.height, 1, 16384, d.height),
        centerRegionShare: merged.centerRegionShare == null ? null : numberIn(merged.centerRegionShare, 0.05, 1, d.centerRegionShare),
        // Infinity: a code is reported once, ever.
        repeatQuietMs: merged.repeatQuietMs === Infinity ? Infinity : numberIn(merged.repeatQuietMs, 0, Number.MAX_SAFE_INTEGER, d.repeatQuietMs),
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

/**
 * scanImage() options with defaults filled in; invalid limits fall back to
 * their default, as for the scanner.
 *
 * @param {Partial<typeof SCAN_IMAGE_DEFAULTS>} [options]
 * @returns {typeof SCAN_IMAGE_DEFAULTS}
 */
export function resolveScanImageOptions(options = {}) {
    const merged = withDefaults(SCAN_IMAGE_DEFAULTS, options);
    const d = SCAN_IMAGE_DEFAULTS;
    return {
        ...merged,
        formats: formatsOf(merged.formats),
        maxSide: limitOf(merged.maxSide, d.maxSide),
        timeoutMs: limitOf(merged.timeoutMs, d.timeoutMs),
        preferNative: merged.preferNative !== false,
    };
}
