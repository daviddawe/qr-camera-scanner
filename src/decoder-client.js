/**
 * The page side of the decode worker: starts it, sends frames, matches
 * replies to requests, and remembers a failed start instead of retrying it
 * on every frame. Internal to the package; `_` members (not `#private`, see
 * scanner.js) may change in any release.
 *
 * @module qr-camera-scanner/decoder-client
 */

/**
 * @typedef {{ engine: 'native' | 'zxing', acceptsBitmap: boolean }} DecoderInfo
 * @typedef {{ data: string, format: string, cornerPoints: Array<{ x: number, y: number }> }} DecodedCode
 * @typedef {{ results: DecodedCode[], luma: number | null }} DecodeReply every code found ([] when none)
 */

/**
 * How long the worker may take to start, including downloading and compiling
 * the WebAssembly (about 400 kB compressed) on a slow connection.
 */
export const INIT_TIMEOUT_MS = 30_000;

/** How long one frame may take to decode before the worker is given up. */
export const DECODE_TIMEOUT_MS = 10_000;

/**
 * The longest delay a browser timer can wait (2^31 - 1 ms, about 24.8
 * days); a longer one fires at once. Longer time limits, Infinity included,
 * therefore mean no time limit at all.
 */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * The error when the browser could not load the worker file (it gives no
 * reason of its own). For the developer, who mostly meets it right after
 * installing, so it names the usual cause and where to find the others.
 */
const WORKER_NOT_LOADED = 'The decoder worker did not load. In the dev server of Vite 7 or older, add '
    + "optimizeDeps: { exclude: ['qr-camera-scanner'] } to the Vite config. "
    + 'Other causes: see "Troubleshooting" in node_modules/qr-camera-scanner/llms.txt.';

/**
 * @param {string} message
 * @returns {Error}
 */
function timeoutError(message) {
    const error = new Error(message);
    error.name = 'TimeoutError';
    return error;
}

/**
 * Talks to one decode worker at a time: starts it, sends frames, and turns
 * its replies, timeouts and failures into promises.
 */
export class DecoderClient {
    /** @type {() => Worker} */
    _createWorker;
    /** @type {{ wasmUrl: string, preferNative: boolean, formats: string[] }} */
    _config;
    /** @type {Worker | null} */
    _worker = null;
    /** @type {Promise<DecoderInfo> | null} */
    _ready = null;
    /** @type {DecoderInfo | null} */
    _info = null;
    /** @type {unknown} */
    _error = null;
    _nextId = 0;
    /** @type {Map<number, { resolve: (value: any) => void, reject: (reason: unknown) => void, extend: () => void }>} */
    _pending = new Map();
    _closed = false;
    /** Counts workers started, so events from an earlier one are recognised. */
    _workerGeneration = 0;

    /**
     * @param {() => Worker} createWorker
     * @param {{ wasmUrl: string, preferNative: boolean, formats: string[] }} config
     */
    constructor(createWorker, config) {
        this._createWorker = createWorker;
        this._config = config;
    }

    /** The running decoder, or null before it is ready. */
    get info() {
        return this._info;
    }

    /** Why the decoder could not start, or null. Stays set until reset(). */
    get error() {
        return this._error;
    }

    /**
     * Starts the worker once and resolves when it is ready to decode. After a
     * failure the same rejection is returned until reset().
     *
     * @returns {Promise<DecoderInfo>}
     */
    ready() {
        if (this._ready) return this._ready;
        if (this._closed) return Promise.reject(new Error('Decoder closed'));

        /** @type {Worker} */
        let worker;
        try {
            worker = this._createWorker();
        } catch (error) {
            return this._fail(error);
        }
        this._worker = worker;
        // Events from a worker that was replaced or stopped are ignored. A
        // number, not object identity: through a reactive Proxy the stored
        // worker may come back wrapped.
        const generation = ++this._workerGeneration;
        const current = () => generation === this._workerGeneration && this._worker !== null;
        worker.onmessage = (event) => {
            if (current()) this._settle(event.data);
        };
        worker.onerror = (event) => {
            if (!current()) return;
            // The worker script crashed (then there is a message) or did not
            // load: it will not answer again.
            this._fail(new Error((event && event.message) || WORKER_NOT_LOADED));
        };

        // formats is copied: read through a reactive Proxy it is a Proxy
        // itself, which cannot be sent to a worker.
        const init = { type: 'init', ...this._config, formats: [...this._config.formats] };
        const ready = this._request(init, [], INIT_TIMEOUT_MS).then(
            (reply) => {
                this._info = { engine: reply.engine, acceptsBitmap: !!reply.acceptsBitmap };
                return this._info;
            },
            (error) => (this._closed ? Promise.reject(error) : this._fail(error)),
        );
        ready.catch(() => {}); // callers get the rejection; none may be waiting
        this._ready = ready;
        return ready;
    }

    /**
     * Decodes one frame. The image is transferred to the worker; if it never
     * gets there, it is closed here. A decode that does not answer in time,
     * or a worker that reports it can no longer decode, fails the decoder
     * (the worker is stopped; reset() allows a new start). While the worker
     * switches to ZXing mid-decode (loading its WebAssembly), the start-up
     * time limit applies, or `timeoutMs` if that is longer.
     *
     * @param {ImageBitmap | ImageData} image
     * @param {boolean} measure also measure the frame's mean brightness
     * @param {number} [timeoutMs] how long the decode may take; longer than a
     *   timer can wait (Infinity included) means no limit
     * @param {boolean} [transparent] the image may have transparent parts: when
     *   nothing is found, read again with a background behind them
     * @returns {Promise<DecodeReply>}
     */
    async decode(image, measure, timeoutMs = DECODE_TIMEOUT_MS, transparent = false) {
        let reply;
        try {
            await this.ready();
            const transfer = 'close' in image ? [image] : [image.data.buffer];
            reply = await this._request({ type: 'decode', image, measure, transparent }, /** @type {Transferable[]} */ (transfer), timeoutMs);
        } catch (error) {
            if ('close' in image) image.close(); // no-op if it was transferred
            if (error instanceof Error && (error.name === 'TimeoutError' || /** @type {any} */ (error).fatal)) {
                this._fail(error);
            }
            throw error;
        }
        if (reply.engine) {
            // The worker may have replaced a failing native detector with ZXing.
            this._info = { engine: reply.engine, acceptsBitmap: !!reply.acceptsBitmap };
        }
        return { results: Array.isArray(reply.results) ? reply.results : [], luma: reply.luma == null ? null : reply.luma };
    }

    /** Forgets a failed start, so the next ready() tries again. */
    reset() {
        if (this._error === null) return;
        this._error = null;
        this._ready = null;
    }

    /** Stops the worker for good. */
    close() {
        this._closed = true;
        this._terminate();
        this._rejectAll(new Error('Decoder closed'));
        this._ready = Promise.reject(new Error('Decoder closed'));
        this._ready.catch(() => {});
    }

    /**
     * @param {unknown} error
     * @returns {Promise<never>}
     */
    _fail(error) {
        this._error = error;
        this._info = null;
        this._terminate();
        this._rejectAll(error);
        const failed = Promise.reject(error);
        failed.catch(() => {}); // the rejection is for callers of ready(); none may be waiting
        this._ready = failed;
        return failed;
    }

    _terminate() {
        if (this._worker) {
            this._worker.terminate();
            this._worker = null;
            this._workerGeneration++;
        }
    }

    /**
     * @param {Record<string, unknown>} message
     * @param {Transferable[]} transfer
     * @param {number} timeoutMs
     * @returns {Promise<any>}
     */
    _request(message, transfer, timeoutMs) {
        return new Promise((resolve, reject) => {
            if (!this._worker) {
                reject(new Error(this._closed ? 'Decoder closed' : 'Decoder not running'));
                return;
            }
            const id = ++this._nextId;
            /** @type {ReturnType<typeof setTimeout>} */
            let timer;
            const arm = (ms) => {
                clearTimeout(timer);
                if (!(ms <= MAX_TIMER_MS)) return; // no limit (also NaN)
                timer = setTimeout(() => {
                    if (this._pending.delete(id)) {
                        reject(timeoutError(`Decoder did not answer within ${ms} ms`));
                    }
                }, ms);
            };
            const entry = {
                resolve: (value) => {
                    clearTimeout(timer);
                    resolve(value);
                },
                reject: (reason) => {
                    clearTimeout(timer);
                    reject(reason);
                },
                /** The worker is loading ZXing for this request: give it the start-up time (never less than asked). */
                extend: () => arm(Math.max(timeoutMs, INIT_TIMEOUT_MS)),
            };
            this._pending.set(id, entry);
            arm(timeoutMs);
            try {
                this._worker.postMessage({ id, ...message }, transfer);
            } catch (error) {
                this._pending.delete(id); // e.g. a frame that cannot be cloned
                entry.reject(error);
            }
        });
    }

    /**
     * @param {{ id?: number, error?: string, fatal?: boolean, loading?: boolean } & Record<string, any>} reply
     */
    _settle(reply) {
        if (!reply || typeof reply.id !== 'number') return;
        const pending = this._pending.get(reply.id);
        if (!pending) return;
        if (reply.loading) {
            pending.extend();
            return;
        }
        this._pending.delete(reply.id);
        if (reply.error) {
            const error = new Error(reply.error);
            if (reply.fatal) /** @type {any} */ (error).fatal = true;
            pending.reject(error);
        } else {
            pending.resolve(reply);
        }
    }

    /**
     * @param {unknown} error
     */
    _rejectAll(error) {
        for (const { reject } of this._pending.values()) {
            reject(error);
        }
        this._pending.clear();
    }
}
