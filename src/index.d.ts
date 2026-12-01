export interface Region {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface Box {
    left: number;
    top: number;
    width: number;
    height: number;
}

export interface Point {
    x: number;
    y: number;
}

export interface ScanResult {
    /** The decoded text. */
    data: string;
    /** The barcode format, as BarcodeDetector names it (e.g. 'qr_code'). */
    format: string;
    /** Corners of the code, in camera picture pixels. */
    cornerPoints: Point[];
}

export type FacingMode = 'environment' | 'user';

export type ObjectFit = 'cover' | 'contain' | 'fill' | 'none' | 'scale-down';

export interface DecoderInfo {
    /** 'native': the browser's BarcodeDetector; 'zxing': ZXing-C++ WebAssembly. */
    engine: 'native' | 'zxing';
    /** Whether frames go to the worker as ImageBitmap (else ImageData copied on the main thread). */
    acceptsBitmap: boolean;
}

export interface QrCameraScannerOptions {
    /** 'environment' (default), 'user' or a deviceId. */
    camera?: FacingMode | string;
    /**
     * Barcode formats to read, as BarcodeDetector names them (default
     * ['qr_code']). The browser's detector is used only if it supports all of
     * them; ZXing reads every common 1D and 2D format.
     */
    formats?: string[];
    /** Reads per second at most, 0.1-120 (default 10; an invalid value falls back to it). */
    maxScansPerSecond?: number;
    /** Ideal camera picture size (default 1280 x 720). */
    width?: number;
    height?: number;
    /** Extra getUserMedia video constraints (e.g. frameRate), merged over the scanner's own. */
    videoConstraints?: MediaTrackConstraints | null;
    /**
     * What is read when no region applies: null (default) the whole picture;
     * a number (0.05 to 1) a middle square of that share of the shorter side.
     */
    centerRegionShare?: number | null;
    /**
     * What to read: an element drawn over the video (only the camera pixels
     * under it are read; the video's CSS object-fit is taken into account,
     * object-position is assumed centered), a function returning a region in
     * camera pixels (returning null reads nothing for that frame), or null
     * for the default area (the whole picture; see centerRegionShare). An
     * element with no size, or outside the picture, also gives the default area.
     */
    region?: HTMLElement | ((video: HTMLVideoElement) => Region | null) | null;
    /** Show the front camera mirrored (default true). */
    mirrorFrontCamera?: boolean;
    /** Focus and expose on the scan area where the camera allows it (default true). */
    meterOnRegion?: boolean;
    /** Release the camera while the page is hidden, reopen when shown (default true). */
    releaseWhenHidden?: boolean;
    /** Use the browser's BarcodeDetector when it supports every requested format (default true). */
    preferNative?: boolean;
    /** URL of zxing_reader.wasm (default: the copy shipped next to the worker, bundled with it). */
    wasmUrl?: string | null;
    /** Custom worker factory, e.g. `() => new Worker(workerUrl, { type: 'module' })` for the `qr-camera-scanner/worker` entry. */
    workerFactory?: (() => Worker) | null;
    /** Decode or camera errors after start() (a decoder that fails to load is reported once). */
    onError?: ((error: unknown) => void) | null;
    /**
     * Report a code again only after it was out of view this long (ms); every
     * read of it restarts the wait. 0 (default) reports every read.
     */
    repeatQuietMs?: number;
    /**
     * Called when the scan area turns too dark to read (for darkForMs) and when
     * it is light again. Measured in the worker about once a second; off
     * without this callback (or collectStats).
     */
    onDarkChange?: ((dark: boolean) => void) | null;
    /** Mean brightness (0-255) below which the scan area counts as dark (default 50). */
    darkThreshold?: number;
    /** How long it must stay dark before onDarkChange(true) (default 2000 ms). */
    darkForMs?: number;
    /** How often the brightness is measured, at most (default 1000 ms). */
    darkCheckIntervalMs?: number;
    /**
     * Called when the camera delivers fewer than slowFps pictures a second (for
     * slowForMs) and when it is back to speed. Some phones throttle the camera
     * itself, for example under battery saver; a page cannot change that, but
     * it can tell the user. Counted from the video's frame count; off without
     * this callback (or collectStats), and in browsers without
     * getVideoPlaybackQuality().
     */
    onSlowChange?: ((slow: boolean) => void) | null;
    /** Pictures a second below which the camera counts as slow (default 8). */
    slowFps?: number;
    /** How long it must stay slow before onSlowChange(true) (default 4000 ms). */
    slowForMs?: number;
    /** How often the picture rate is sampled (default 1000 ms). */
    slowCheckIntervalMs?: number;
    /** Keep read statistics for stats() (default false: nothing is counted, stats() is null). */
    collectStats?: boolean;
    /** The window stats() rates and read times are taken over (default 2000 ms). */
    statsWindowMs?: number;
}

/** The default of every option. */
export declare const DEFAULT_OPTIONS: Readonly<Required<QrCameraScannerOptions>>;

export interface ScannerStats {
    /** Reads per second over the stats window (statsWindowMs). */
    readsPerSecond: number;
    /** How long a read took (frame copy + decode) over the stats window, ms. */
    readMs: { avg: number; max: number };
    /** Totals since the scanner was made. */
    reads: number;
    codes: number;
    errors: number;
    /** Last measured mean brightness of the scan area, 0-255. */
    luma: number | null;
    engine: 'native' | 'zxing' | null;
    picture: { width: number; height: number };
    /** The frame rate the camera reports it was set to. */
    frameRate: number | null;
    /** Pictures a second the video actually received, last sample; null before the second one. */
    cameraFps: number | null;
    facingMode: FacingMode | null;
    region: Region | null;
    torch: boolean;
    /** The zoom last set through setZoom(), or null. */
    zoom: number | null;
}

export type CameraErrorKind = 'permission' | 'no-camera' | 'in-use' | 'unsupported' | 'insecure' | 'unknown';

export declare class QrCameraScanner {
    /**
     * @param onDecode called with each new code. Return false (synchronously)
     * to decline it ("not now"): it is offered again on a following read
     * instead of counting as handled. A returned Promise counts as accepted;
     * if it rejects, the error goes to onError.
     * @throws TypeError when `video` is not a video element or `onDecode` not a function
     */
    constructor(video: HTMLVideoElement, onDecode: (result: ScanResult) => boolean | void | Promise<unknown>, options?: QrCameraScannerOptions);

    /**
     * The cameras. Labels (and sometimes ids) come only after the camera was
     * allowed, so call it after start(); a label may be ''.
     */
    static listCameras(): Promise<Array<{ id: string; label: string }>>;

    readonly video: HTMLVideoElement;
    /** The options in effect (defaults filled in). */
    readonly options: Required<QrCameraScannerOptions>;
    /** Facing of the running camera, when known. */
    readonly facingMode: FacingMode | null;
    /** The live video track, or null. */
    readonly track: MediaStreamTrack | null;
    /** 'native' or 'zxing' once the decoder is ready (follows a switch to ZXing). */
    readonly engine: 'native' | 'zxing' | null;
    /** Whether the scan area is too dark to read (measured with onDarkChange or collectStats). */
    readonly isDark: boolean;
    /** Whether the camera delivers too few pictures a second (measured with onSlowChange or collectStats). */
    readonly isSlow: boolean;

    /** Read statistics; null unless collectStats is on. */
    stats(): ScannerStats | null;

    /** The next read of the last reported code is reported again (repeatQuietMs). */
    forgetLastCode(): void;
    /** The repeat quiet time starts over now. */
    restartQuiet(): void;

    /**
     * Opens the camera and starts reading; rejects with the browser's camera
     * error, leaving the camera off. Also retries a decoder that failed to
     * load. Called while the page is hidden, the camera opens once it is shown.
     */
    start(): Promise<void>;
    /**
     * Resolves once the decoder runs; rejects when its worker or WebAssembly
     * cannot load or does not answer in time. The camera is then turned off
     * and onError told once, until start() is called again.
     */
    decoderReady(): Promise<DecoderInfo>;
    /** Stops reading; the camera stays on. */
    pause(): void;
    resume(): void;
    /** Camera off; start() opens it again. */
    stop(): void;
    /** stop() and release the worker; the scanner cannot start again. */
    destroy(): void;
    /** Switch camera; on failure the previous camera is reopened and the error rethrown. */
    setCamera(camera: FacingMode | string): Promise<void>;

    hasTorch(): boolean;
    isTorchOn(): boolean;
    /**
     * Resolves to whether the torch is on now. A camera that ignores
     * torch: false is reopened to turn its light off; rejects with the
     * camera's error if that fails.
     */
    setTorch(on: boolean): Promise<boolean>;
    toggleTorch(): Promise<boolean>;

    zoomRange(): { min: number; max: number; step: number } | null;
    /** Resolves to the camera's zoom now, or null without zoom or when the camera refused. */
    setZoom(value: number): Promise<number | null>;

    /** The area read, in camera pixels. */
    scanRegion(): Region | null;
    /** Applies focus/exposure, zoom and torch in one call (done on every new stream); false when refused. */
    applySettings(): Promise<boolean>;
}

/** What went wrong when the camera would not open, for an app to word in its own language. */
export declare function cameraErrorKind(error: unknown): CameraErrorKind;

export declare class RepeatFilter {
    constructor(quietMs: number, now?: () => number);
    quietMs: number;
    now: () => number;
    /** When each remembered code was last seen. */
    seen: Map<string, number>;
    /** The last code reported and accepted. */
    lastCode: string | null;
    /** When the last reported code was last seen, or 0. */
    readonly lastSeenAt: number;
    /** Whether a read should be reported (a repeat within the quiet time is not, and restarts the wait). */
    offer(data: string): boolean;
    /** After a report; accepted false means the app declined it. */
    settle(data: string, accepted: boolean): void;
    forget(): void;
    restartQuiet(): void;
}

export declare class ReadStats {
    constructor(windowMs?: number, now?: () => number);
    windowMs: number;
    record(ms: number, outcome?: { found?: boolean; failed?: boolean; luma?: number | null }): void;
    snapshot(): Pick<ScannerStats, 'readsPerSecond' | 'readMs' | 'reads' | 'codes' | 'errors' | 'luma'>;
}

export declare class DarkWatch {
    constructor(threshold: number, forMs: number);
    threshold: number;
    forMs: number;
    darkSince: number | null;
    readonly dark: boolean;
    /** Feed a brightness reading; returns whether `dark` changed. */
    update(luma: number, now: number): boolean;
    reset(): boolean;
}

export declare class SlowWatch {
    constructor(minFps: number, forMs: number);
    minFps: number;
    forMs: number;
    /** Pictures a second over the last step, or null before the second sample. */
    readonly fps: number | null;
    slowSince: number | null;
    readonly slow: boolean;
    /** Feed the video's running frame count; returns whether  changed. */
    update(totalFrames: number, now: number): boolean;
    reset(): boolean;
}

export declare function centerRegion(width: number, height: number, share?: number): Region;

/** The camera pixels under a frame box drawn over the video, for the video's object-fit. */
export declare function frameRegion(
    picture: { width: number; height: number },
    videoBox: Box,
    frameBox: Box,
    mirrored?: boolean,
    fit?: ObjectFit,
): Region | null;

export default QrCameraScanner;
