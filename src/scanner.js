/**
 * QrCameraScanner: camera, read loop and decoder, put together.
 *
 * Internal state lives in `_`-prefixed members rather than `#private`
 * fields on purpose: apps keep scanner instances in reactive state (Vue,
 * Alpine, MobX), which wraps them in a Proxy, and `#private` access through a
 * Proxy throws. `_` members are not part of the API and may change in any
 * release; only what index.d.ts declares is.
 *
 * Invariants:
 * - Camera operations (open on start, switch, torch-off reopen, reopen after
 *   the page was hidden) run one at a time through `_exclusive()`.
 * - At most one read is pending or in flight (`_frameRequest`,
 *   `_throttleTimer`, `_reading`); every read ends by asking for the next.
 * - The camera is never kept on without a reason: not while the page is
 *   hidden (releaseWhenHidden), not after a failed start, not when the
 *   decoder cannot load.
 *
 * @module qr-camera-scanner/scanner
 */
import {
    advancedConstraints,
    cameraChoice,
    capabilitiesOf,
    facingModeOf,
    hasTorch,
    openStream,
    sameCamera,
    settingsOf,
    stopStream,
    videoConstraintsFor,
    videoTrackOf,
    zoomRangeOf,
} from './camera.js';
import { DarkWatch } from './darkness.js';
import { DecoderClient } from './decoder-client.js';
import { resolveOptions } from './defaults.js';
import { FrameGrabber } from './frame-grabber.js';
import { centerRegion, contentBox, frameRegion } from './region.js';
import { RepeatFilter } from './repeat.js';
import { scanImage } from './scan-image.js';
import { SlowWatch } from './slowness.js';
import { ReadStats } from './stats.js';
import { createDefaultWorker, defaultWasmUrl } from './worker-source.js';

/**
 * @typedef {import('./region.js').Region} Region
 * @typedef {import('./camera.js').FacingMode} FacingMode
 * @typedef {import('./camera.js').CameraChoice} CameraChoice
 * @typedef {import('./decoder-client.js').DecoderInfo} DecoderInfo
 * @typedef {{ data: string, format: string, cornerPoints: Array<{ x: number, y: number }> }} ScanResult
 * @typedef {ReturnType<typeof resolveOptions>} ScannerOptions
 */

/** HTMLMediaElement.HAVE_CURRENT_DATA: a frame can be drawn. */
const HAVE_CURRENT_DATA = 2;

/**
 * @param {unknown} value
 * @returns {value is PromiseLike<unknown>}
 */
function isThenable(value) {
    return value !== null && (typeof value === 'object' || typeof value === 'function') && typeof value.then === 'function';
}

/**
 * Scans QR codes and other barcodes from the camera into `onDecode`, with
 * the decoding in a Web Worker. See README.md and llms.txt.
 */
export class QrCameraScanner {
    /** @type {HTMLVideoElement} */
    _video;
    /** @type {ScannerOptions} */
    _options;
    /** @type {(result: ScanResult) => boolean | void} */
    _onDecode;
    /** @type {CameraChoice} */
    _camera;
    /** Counts cameras chosen while stopped, so that an older switch, still running, cannot undo them. */
    _choiceWhileStopped = 0;
    /** What the open stream was opened for. @type {CameraChoice | null} */
    _streamCamera = null;
    /** @type {FacingMode | null} */
    _facingMode = null;
    /** @type {MediaStream | null} */
    _stream = null;

    _active = false;
    _paused = false;
    _suspended = false;
    _destroyed = false;

    /** Tail of the queue camera operations run through, one at a time. */
    _cameraQueue = Promise.resolve();
    /** Identifies the latest start() call, so an older failing one cannot undo a newer one. */
    _startToken = 0;
    /** Counts stop() calls, so that a start() can tell it was stopped while the camera opened. */
    _stops = 0;

    /** Bumped whenever reading stops or the stream changes; a stale read checks it and quits. */
    _generation = 0;
    /** @type {number | null} */
    _frameRequest = null;
    _frameRequestIsVideo = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    _throttleTimer = null;
    _reading = false;
    _lastReadAt = -Infinity;
    _lastMeasureAt = -Infinity;

    _torch = false;
    /** @type {number | null} */
    _zoom = null;

    /** @type {DecoderClient} */
    _decoder;
    _frames = new FrameGrabber();
    /** @type {RepeatFilter} */
    _repeat;
    /** Whether a code is being handed to the app right now (see _deliver). */
    _delivering = false;
    /** Whether the app called forgetLastCode() about the code being handed to it. */
    _forgetDelivered = false;
    /** @type {DarkWatch} */
    _dark;
    /** @type {ReadStats | null} */
    _stats;
    /** @type {SlowWatch} */
    _slow;
    /** @type {ReturnType<typeof setInterval> | null} */
    _slowTimer = null;

    _onVisibilityChange = () => {
        this._handleVisibilityChange();
    };

    _onTrackEnded = () => {
        this._handleTrackEnded();
    };

    /**
     * @param {HTMLVideoElement} video the element the camera is shown in
     * @param {(result: ScanResult) => boolean | void} onDecode called with each new code;
     *   return false (synchronously) to decline it for now: it is reported again later
     *   instead of counting as handled. A returned Promise counts as accepted; if it
     *   rejects, the error goes to onError.
     * @param {Partial<ScannerOptions>} [options]
     */
    constructor(video, onDecode, options = {}) {
        const isVideo = typeof HTMLVideoElement === 'function'
            ? video instanceof HTMLVideoElement
            : !!video && typeof video.play === 'function';
        if (!isVideo) {
            throw new TypeError('QrCameraScanner: the first argument must be a <video> element');
        }
        if (typeof onDecode !== 'function') {
            throw new TypeError('QrCameraScanner: onDecode must be a function');
        }

        this._video = video;
        this._onDecode = onDecode;
        this._options = resolveOptions(options);
        this._camera = cameraChoice(this._options.camera);
        this._decoder = new DecoderClient(this._options.workerFactory || createDefaultWorker, {
            wasmUrl: this._options.wasmUrl || defaultWasmUrl(),
            preferNative: this._options.preferNative,
            formats: this._options.formats,
        });
        this._repeat = new RepeatFilter(this._options.repeatQuietMs);
        this._dark = new DarkWatch(this._options.darkThreshold, this._options.darkForMs);
        this._stats = this._options.collectStats ? new ReadStats(this._options.statsWindowMs) : null;
        this._slow = new SlowWatch(this._options.slowFps, this._options.slowForMs);

        video.muted = true;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.setAttribute('muted', '');

        document.addEventListener('visibilitychange', this._onVisibilityChange);
    }

    /**
     * The cameras. Browsers give labels (and sometimes ids) only once the
     * camera was allowed, so call it after start(); a label may be ''.
     *
     * @returns {Promise<Array<{ id: string, label: string }>>}
     */
    static async listCameras() {
        const devices = globalThis.navigator && navigator.mediaDevices;
        if (!devices || typeof devices.enumerateDevices !== 'function') return [];
        return (await devices.enumerateDevices())
            .filter((device) => device.kind === 'videoinput')
            .map((device) => ({ id: device.deviceId, label: device.label || '' }));
    }

    /**
     * Reads every code in a still picture (a picked file, an <img>, a canvas,
     * an ImageBitmap or ImageData), without a camera. See scan-image.js.
     *
     * @param {import('./scan-image.js').ScanImageSource} image
     * @param {Partial<typeof import('./scan-image.js').SCAN_IMAGE_DEFAULTS>} [options]
     * @returns {Promise<ScanResult[]>}
     */
    static scanImage(image, options) {
        return scanImage(image, options);
    }

    // --- state -------------------------------------------------------------

    /** The video element. */
    get video() {
        return this._video;
    }

    /** The options in effect, defaults filled in. */
    get options() {
        return this._options;
    }

    /** The live video track, or null. */
    get track() {
        return videoTrackOf(this._stream);
    }

    /** Which way the running camera faces, when known. */
    get facingMode() {
        return this._facingMode;
    }

    /** 'native' or 'zxing' once the decoder runs, else null. */
    get engine() {
        return this._decoder.info ? this._decoder.info.engine : null;
    }

    /** Whether the scan area is too dark to read (measured with onDarkChange or collectStats). */
    get isDark() {
        return this._dark.dark;
    }

    /**
     * Whether the camera delivers too few pictures a second (measured with
     * onSlowChange or collectStats). Some phones throttle the camera itself,
     * for example under battery saver; the page cannot change that, only say so.
     */
    get isSlow() {
        return this._slow.slow;
    }

    /**
     * Read statistics, or null unless the collectStats option is on: reads
     * per second and read time (frame copy + decode) over the stats window,
     * totals, brightness, decoder, camera picture and scan area.
     */
    stats() {
        if (!this._stats) return null;
        const settings = settingsOf(this.track);
        return {
            ...this._stats.snapshot(),
            engine: this.engine,
            picture: { width: this._video.videoWidth, height: this._video.videoHeight },
            frameRate: settings.frameRate ? Math.round(settings.frameRate) : null,
            cameraFps: this._slow.fps === null ? null : Math.round(this._slow.fps),
            facingMode: this._facingMode,
            region: this._safeScanRegion(),
            torch: this.isTorchOn(),
            zoom: this._zoom,
        };
    }

    // --- lifecycle ---------------------------------------------------------

    /**
     * Opens the camera and starts reading. Rejects with the browser's camera
     * error, leaving the camera off. Also retries a decoder that failed to
     * load. Called while the page is hidden, the camera opens once it is
     * shown. If stop() or destroy() is called before the camera opened,
     * start() resolves without opening it, also when opening it fails. With
     * the camera already open, a video that lost its picture or was paused by
     * the browser (taken out of the page and put back) shows it again.
     */
    async start() {
        if (this._destroyed) throw new Error('QrCameraScanner: destroyed');
        const token = ++this._startToken;
        const stops = this._stops;
        this._active = true;
        this._paused = false;
        this._suspended = false; // re-set by _openCamera while the page is hidden
        this._decoder.reset();
        const loading = this._decoder.ready(); // while the camera opens
        try {
            await this._exclusive(async () => {
                // The app stopped the track itself, which sends no event, or
                // this is the camera from before stop(), opened late.
                const unusable = this._stream
                    && ((this.track && this.track.readyState === 'ended') || !sameCamera(this._streamCamera, this._camera));
                if (unusable) {
                    this._cancelRead();
                    this._releaseStream();
                }
                if (!this._stream && this._active && !this._suspended) {
                    await this._openCamera(this._camera);
                } else if (this._stream) {
                    await this._replay();
                }
            });
        } catch (error) {
            if (stops !== this._stops) return; // stopped meanwhile: nobody is waiting for this camera
            if (token === this._startToken) {
                this._active = false;
                this._cancelRead(); // a running scanner may fail here too, see _replay()
                this._releaseStream();
            }
            throw error;
        }
        // Not left to the next read, which may never come (paused). After
        // this start() has settled, so that onError has the last word; a
        // newer start() looks after itself.
        loading.catch(() => setTimeout(() => {
            if (token === this._startToken) this._handleDecoderFailure();
        }));
        this._scheduleRead();
    }

    /**
     * Resolves to { engine, acceptsBitmap } once the decoder runs. Rejects
     * when its worker or WebAssembly cannot load or does not answer in time;
     * the camera is then turned off and onError told once. start() tries
     * again. start() does not wait for this, so the camera shows meanwhile.
     *
     * @returns {Promise<DecoderInfo>}
     */
    async decoderReady() {
        const { engine, acceptsBitmap } = await this._decoder.ready();
        return { engine, acceptsBitmap };
    }

    /** Stops reading; the camera stays on. */
    pause() {
        this._paused = true;
        this._cancelRead();
    }

    /** Reads again after pause(). */
    resume() {
        if (!this._active) return;
        this._paused = false;
        this._scheduleRead();
    }

    /** Camera off and reading stopped; start() opens it again. */
    stop() {
        this._stops++;
        this._active = false;
        this._suspended = false;
        this._cancelRead();
        this._releaseStream();
    }

    /** stop() and release the decoder; the scanner cannot start again. */
    destroy() {
        if (this._destroyed) return;
        this.stop();
        this._destroyed = true;
        document.removeEventListener('visibilitychange', this._onVisibilityChange);
        this._decoder.close();
    }

    // --- camera ------------------------------------------------------------

    /**
     * Switches camera ('environment', 'user' or a deviceId). Phones open one
     * camera at a time, so the old stream stops first; if the new camera
     * fails, the previous one is reopened and the error rethrown. Before
     * start(), only remembers the choice.
     *
     * @param {FacingMode | string} camera
     */
    async setCamera(camera) {
        const next = cameraChoice(camera);
        if (!this._active) {
            this._camera = next;
            this._choiceWhileStopped++;
            return;
        }
        const choice = this._choiceWhileStopped;
        await this._exclusive(async () => {
            if (choice !== this._choiceWhileStopped) return; // stopped and chosen anew meanwhile
            if (!this._active) {
                this._camera = next;
                return;
            }
            const previous = this._camera;
            this._camera = next;
            this._cancelRead();
            this._releaseStream();
            try {
                await this._openCamera(next);
            } catch (error) {
                if (choice !== this._choiceWhileStopped) throw error; // the newer choice stands
                this._camera = previous;
                try {
                    await this._openCamera(previous); // does nothing if stopped, destroyed or hidden meanwhile
                } catch {
                    // Neither camera opens: the caller gets the first error, and track is null.
                }
                throw error;
            } finally {
                this._scheduleRead();
            }
        });
    }

    /** Whether the current camera has a torch. */
    hasTorch() {
        return hasTorch(this.track);
    }

    isTorchOn() {
        return this._torch && this.hasTorch();
    }

    /**
     * Torch on or off. A camera that ignores torch: false is reopened (old
     * stream first) to turn its light off; rejects with the camera's error if
     * that fails.
     *
     * @param {boolean} on
     * @returns {Promise<boolean>} whether the torch is on now
     */
    setTorch(on) {
        return this._exclusive(() => this._applyTorch(!!on));
    }

    /**
     * Switches the torch to the opposite of its state when this call's turn
     * comes, so quick repeated taps alternate.
     *
     * @returns {Promise<boolean>} whether the torch is on now
     */
    toggleTorch() {
        return this._exclusive(() => this._applyTorch(!this._torch));
    }

    /**
     * Runs inside `_exclusive()`.
     *
     * @param {boolean} on
     * @returns {Promise<boolean>}
     */
    async _applyTorch(on) {
        if (!this.hasTorch()) {
            this._torch = false;
            return false;
        }
        const previous = this._torch;
        this._torch = on;
        if (!(await this.applySettings())) {
            this._torch = previous;
            return this.isTorchOn();
        }
        if (!on && settingsOf(this.track).torch) {
            this._cancelRead();
            this._releaseStream();
            try {
                await this._openCamera(this._camera);
            } catch (error) {
                if (this._active) this._report(error); // the scanner has no camera now; the app may offer start()
                throw error;
            } finally {
                this._scheduleRead();
            }
        }
        return this.isTorchOn();
    }

    /** { min, max, step } of the current camera's zoom, or null. */
    zoomRange() {
        return zoomRangeOf(this.track);
    }

    /**
     * Zoom, clamped to zoomRange(); applied again to later streams.
     *
     * @param {number} value
     * @returns {Promise<number | null>} the camera's zoom now (as it reports it, else
     *   the value set), or null without zoom or when the camera refused
     */
    async setZoom(value) {
        const range = this.zoomRange();
        if (!range) return null;
        const previous = this._zoom;
        this._zoom = Math.min(Math.max(Number(value), range.min), range.max);
        if (!(await this.applySettings())) {
            this._zoom = previous;
            return null;
        }
        const reported = settingsOf(this.track).zoom;
        return typeof reported === 'number' ? reported : this._zoom;
    }

    /**
     * The scan area in camera pixels: under the region element (through the
     * video's object-fit), from the region function, or else the default
     * area: the whole picture, or with centerRegionShare a middle square. An
     * element with no size, or outside the picture, also gives the default area.
     *
     * @returns {Region | null}
     */
    scanRegion() {
        const video = this._video;
        const picture = { width: video.videoWidth, height: video.videoHeight };
        if (!picture.width || !picture.height) return null;

        const region = this._options.region;
        if (typeof region === 'function') {
            return region(video);
        }
        if (region && typeof region.getBoundingClientRect === 'function') {
            const style = getComputedStyle(video);
            const fit = /** @type {import('./region.js').ObjectFit} */ (style.objectFit);
            const mirrored = this._mirrored();
            const layout = { width: video.offsetWidth, height: video.offsetHeight };
            const shown = contentBox(video.getBoundingClientRect(), style, layout, mirrored);
            const mapped = frameRegion(picture, shown, region.getBoundingClientRect(), mirrored, fit);
            if (mapped) return mapped;
        }
        const share = this._options.centerRegionShare;
        return share == null
            ? { x: 0, y: 0, width: picture.width, height: picture.height }
            : centerRegion(picture.width, picture.height, share);
    }

    /**
     * Applies everything the scanner sets on the camera in one call:
     * focus/exposure on the scan area, zoom and torch. One call because a
     * later call can drop an earlier one's settings on some cameras. Done by
     * itself on every new stream.
     *
     * @returns {Promise<boolean>} false when the camera refused
     */
    async applySettings() {
        const track = this.track;
        if (!track || typeof track.applyConstraints !== 'function') return false;

        const devices = navigator.mediaDevices;
        const supported = devices && typeof devices.getSupportedConstraints === 'function' ? devices.getSupportedConstraints() : {};
        const advanced = advancedConstraints({
            capabilities: capabilitiesOf(track),
            supported,
            meter: this._options.meterOnRegion,
            pointOfInterest: supported.pointsOfInterest ? this._regionCenter() : null,
            zoom: this._zoom,
            torchAvailable: this.hasTorch(),
            torch: this._torch,
        });
        if (!advanced.length) return true;
        try {
            await track.applyConstraints({ advanced });
            return true;
        } catch {
            return false;
        }
    }

    // --- repeat filter -----------------------------------------------------

    /**
     * The next read of the last reported code is reported again, even while
     * it stays in view (repeatQuietMs), e.g. when handling it failed. Inside
     * onDecode, the last code is the one being handled.
     */
    forgetLastCode() {
        if (this._delivering) {
            this._forgetDelivered = true; // not remembered yet: _deliver() leaves it out
        } else {
            this._repeat.forget();
        }
    }

    /**
     * The repeat quiet time starts over now, e.g. when a message about the
     * last code was dismissed while the code is still held up.
     */
    restartQuiet() {
        this._repeat.restartQuiet();
    }

    // --- internals: camera -------------------------------------------------

    /**
     * Runs `task` after every camera operation before it has finished.
     *
     * @template T
     * @param {() => Promise<T>} task
     * @returns {Promise<T>}
     */
    _exclusive(task) {
        const run = this._cameraQueue.then(task, task);
        this._cameraQueue = run.then(() => {}, () => {});
        return run;
    }

    /**
     * Opens `choice` and shows it, unless the scanner is stopped or destroyed
     * (then nothing happens) or the page is hidden (then the camera is not
     * even asked for; it opens when the page is shown).
     *
     * @param {CameraChoice} choice
     */
    async _openCamera(choice) {
        if (!this._active || this._destroyed) return;
        if (this._options.releaseWhenHidden && document.hidden) {
            this._suspended = true;
            return;
        }
        const stream = await openStream(videoConstraintsFor(choice, this._options));
        await this._useStream(stream, choice);
    }

    /**
     * Shows `stream` in the video, or lets it go at once if the scanner was
     * stopped, destroyed or the page hidden while the camera was opening.
     *
     * @param {MediaStream} stream
     * @param {CameraChoice} choice
     */
    async _useStream(stream, choice) {
        this._cancelRead();
        this._releaseStream();
        if (!this._active || this._destroyed) {
            stopStream(stream);
            return;
        }
        if (this._options.releaseWhenHidden && document.hidden) {
            stopStream(stream);
            this._suspended = true; // opened again when the page is shown
            return;
        }

        this._stream = stream;
        this._streamCamera = choice;
        const track = this.track;
        if (track && typeof track.addEventListener === 'function') {
            track.addEventListener('ended', this._onTrackEnded);
        }
        this._facingMode = facingModeOf(track, choice);
        this._showStream();
        try {
            await this._video.play();
        } catch (error) {
            if (this._stream !== stream) return; // replaced by a newer stream mid-play
            this._releaseStream(); // not playing: release the camera rather than leave it on unread
            throw error;
        }
        if (this._stream === stream) {
            this._startSlowWatch();
            if (!(await this.applySettings()) && this._stream === stream) {
                const wanted = this._torch;
                this._torch = !!settingsOf(this.track).torch; // refused: what the light really does
                // One refused setting takes the others with it: without the torch the rest may pass.
                if (wanted && !this._torch) await this.applySettings();
            }
        }
    }

    /** Puts the open camera on the video, mirrored if it is a front camera. */
    _showStream() {
        this._video.style.transform = this._mirrored() ? 'scaleX(-1)' : '';
        if (this._video.srcObject !== this._stream) this._video.srcObject = this._stream;
    }

    /**
     * Makes the video show and play the open camera, if it does not: another
     * scanner on it was used meanwhile, or the browser paused it. Runs inside
     * `_exclusive()`; play() on an empty video would never settle.
     */
    async _replay() {
        const stream = this._stream;
        this._showStream();
        if (!this._video.paused) return;
        try {
            await this._video.play();
        } catch (error) {
            if (this._stream === stream) throw error; // else released meanwhile (stopped, hidden)
        }
    }

    /** Stops the camera and empties the video, unless another scanner shows its camera there now. */
    _releaseStream() {
        this._stopSlowWatch();
        const track = this.track;
        if (track && typeof track.removeEventListener === 'function') {
            track.removeEventListener('ended', this._onTrackEnded);
        }
        const stream = this._stream;
        stopStream(stream);
        this._stream = null;
        if (stream && this._video.srcObject === stream) {
            this._video.srcObject = null;
        }
    }

    /** The camera went away by itself (unplugged, taken by another app, revoked). */
    _handleTrackEnded() {
        if (!this._stream) return;
        this._cancelRead();
        this._releaseStream();
        this._report(new DOMException('The camera stopped (disconnected or taken by another app)', 'NotReadableError'));
    }

    _mirrored() {
        return this._options.mirrorFrontCamera && this._facingMode === 'user';
    }

    /** The middle of the scan area, 0..1 of the picture, for metering. */
    _regionCenter() {
        const region = this._safeScanRegion();
        const { videoWidth, videoHeight } = this._video;
        if (!region || !videoWidth || !videoHeight) return null;
        return {
            x: (region.x + region.width / 2) / videoWidth,
            y: (region.y + region.height / 2) / videoHeight,
        };
    }

    /**
     * scanRegion(), with an error from a user region function reported
     * instead of thrown, so it cannot break the read loop.
     *
     * @returns {Region | null}
     */
    _safeScanRegion() {
        try {
            return this.scanRegion();
        } catch (error) {
            this._report(error);
            return null;
        }
    }

    async _handleVisibilityChange() {
        if (!this._options.releaseWhenHidden || this._destroyed || !this._active) return;
        if (document.hidden) {
            // Also when the camera is still opening: _useStream then lets it go.
            this._suspended = true;
            this._cancelRead();
            this._releaseStream();
            return;
        }
        if (!this._suspended) return;
        this._suspended = false;
        try {
            await this._exclusive(async () => {
                if (this._active && !this._stream && !this._suspended) {
                    await this._openCamera(this._camera);
                }
            });
            this._scheduleRead();
        } catch (error) {
            // Stopped or hidden again meanwhile: nobody is waiting for this camera.
            if (this._active && !this._suspended) this._report(error);
        }
    }

    // --- internals: read loop ----------------------------------------------

    /** Waits for the next video frame, then reads it. At most one read pending or in flight. */
    _scheduleRead() {
        if (!this._active || this._paused || this._suspended || this._destroyed || !this._stream) return;
        if (this._reading || this._frameRequest !== null || this._throttleTimer !== null) return;

        const generation = this._generation;
        const run = () => {
            this._frameRequest = null;
            if (generation === this._generation) this._read();
        };
        const video = this._video;
        if (typeof video.requestVideoFrameCallback === 'function') {
            this._frameRequestIsVideo = true;
            this._frameRequest = video.requestVideoFrameCallback(run);
        } else {
            this._frameRequestIsVideo = false;
            this._frameRequest = requestAnimationFrame(run);
        }
    }

    /** Stops the loop; a read in flight finishes but its result is ignored. */
    _cancelRead() {
        this._generation++;
        this._setDark(this._dark.reset());
        if (this._frameRequest !== null) {
            if (!this._frameRequestIsVideo) {
                cancelAnimationFrame(this._frameRequest);
            } else if (typeof this._video.cancelVideoFrameCallback === 'function') {
                this._video.cancelVideoFrameCallback(this._frameRequest);
            }
            this._frameRequest = null;
        }
        if (this._throttleTimer !== null) {
            clearTimeout(this._throttleTimer);
            this._throttleTimer = null;
        }
    }

    async _read() {
        if (!this._active || this._paused || this._suspended) return;

        const wait = 1000 / this._options.maxScansPerSecond - (performance.now() - this._lastReadAt);
        if (wait > 0) {
            // Too soon: wait, then read the newest frame rather than this one.
            this._throttleTimer = setTimeout(() => {
                this._throttleTimer = null;
                this._scheduleRead();
            }, wait);
            return;
        }

        this._reading = true;
        try {
            await this._readFrame();
        } catch (error) {
            this._report(error); // a bug, not an expected failure: report it and keep reading
        } finally {
            this._reading = false;
        }
        this._scheduleRead();
    }

    /**
     * The decoder failed for good, so nothing can be read: the camera goes
     * off and onError is told, once. In that order, so that an app may call
     * start() from onError. Called wherever the failure shows first.
     */
    _handleDecoderFailure() {
        const error = this._decoder.error;
        if (error === null || !this._active || this._destroyed) return;
        this.stop();
        this._report(error);
    }

    /** Reads one frame and delivers what it finds. */
    async _readFrame() {
        if (this._video.readyState < HAVE_CURRENT_DATA) return;
        const startedAt = performance.now();
        this._lastReadAt = startedAt; // before the region: one that is null or throws counts as a read too
        const region = this._safeScanRegion();
        if (!region || !region.width || !region.height) return;

        const generation = this._generation;
        const measure = (typeof this._options.onDarkChange === 'function' || this._stats !== null)
            && startedAt - this._lastMeasureAt >= this._options.darkCheckIntervalMs;
        if (measure) this._lastMeasureAt = startedAt;

        let reply = null;
        let failed = false;
        try {
            const info = await this._decoder.ready();
            const image = await this._frames.grab(this._video, region, info.acceptsBitmap);
            reply = await this._decoder.decode(image, measure);
        } catch (error) {
            failed = true;
            if (this._decoder.error !== null) {
                this._handleDecoderFailure(); // also when this read was cancelled (paused)
                return;
            }
            if (!this._destroyed && generation === this._generation) {
                this._report(error);
            }
        }

        if (this._stats) {
            this._stats.record(performance.now() - startedAt, { found: !!(reply && reply.results.length), failed, luma: reply && reply.luma });
        }
        if (generation !== this._generation) return; // stopped, paused or restarted meanwhile

        if (reply && reply.luma !== null) {
            this._setDark(this._dark.update(reply.luma, performance.now()));
        }
        if (reply && reply.results.length) {
            this._deliver(reply.results[0], region); // one code per read; scanImage() returns them all
        }
    }

    /**
     * @param {ScanResult} result corner points relative to `region`
     * @param {Region} region
     */
    _deliver(result, region) {
        if (!this._active || this._paused || !this._repeat.offer(result.data)) return;
        const translated = {
            ...result,
            cornerPoints: result.cornerPoints.map(({ x, y }) => ({ x: x + region.x, y: y + region.y })),
        };
        let accepted = true;
        this._delivering = true;
        this._forgetDelivered = false;
        try {
            const returned = this._onDecode(translated);
            accepted = returned !== false;
            if (isThenable(returned)) {
                returned.then(undefined, (error) => this._report(error));
            }
        } catch (error) {
            this._report(error);
        }
        this._delivering = false;
        this._repeat.settle(result.data, accepted && !this._forgetDelivered);
    }

    // --- internals: camera speed -------------------------------------------

    /** Samples the video's frame count while a stream plays, if anyone asked for it. */
    _startSlowWatch() {
        this._stopSlowWatch();
        const video = this._video;
        const wanted = typeof this._options.onSlowChange === 'function' || this._stats !== null;
        if (!wanted || typeof video.getVideoPlaybackQuality !== 'function') return;
        const sample = () => {
            const total = video.getVideoPlaybackQuality().totalVideoFrames;
            this._setSlow(this._slow.update(total, performance.now()));
        };
        sample();
        this._slowTimer = setInterval(sample, this._options.slowCheckIntervalMs);
    }

    _stopSlowWatch() {
        if (this._slowTimer !== null) {
            clearInterval(this._slowTimer);
            this._slowTimer = null;
        }
        this._setSlow(this._slow.reset());
    }

    /**
     * @param {boolean} changed
     */
    _setSlow(changed) {
        if (!changed || typeof this._options.onSlowChange !== 'function') return;
        try {
            this._options.onSlowChange(this._slow.slow);
        } catch (error) {
            this._report(error);
        }
    }

    /**
     * @param {boolean} changed
     */
    _setDark(changed) {
        if (!changed || typeof this._options.onDarkChange !== 'function') return;
        try {
            this._options.onDarkChange(this._dark.dark);
        } catch (error) {
            this._report(error);
        }
    }

    /**
     * Hands an error to onError. An onError that throws is ignored: it must
     * not break the scanner.
     *
     * @param {unknown} error
     */
    _report(error) {
        if (typeof this._options.onError !== 'function') return;
        try {
            this._options.onError(error);
        } catch {
            // ignored on purpose
        }
    }
}
