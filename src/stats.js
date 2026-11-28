/**
 * Read statistics over a sliding window: how often the scanner reads and how
 * long a read takes (frame copy + decode). For finding out why scanning
 * feels slow on a given device. Only kept with the collectStats option.
 *
 * @module qr-camera-scanner/stats
 */
export class ReadStats {
    /**
     * @param {number} [windowMs] the window rates and times are taken over
     * @param {() => number} [now]
     */
    constructor(windowMs = 2000, now = () => performance.now()) {
        this.windowMs = windowMs;
        this.now = now;
        /** @type {Array<{ at: number, ms: number }>} */
        this.recent = [];
        this.reads = 0;
        this.codes = 0;
        this.errors = 0;
        /** @type {number | null} */
        this.luma = null;
    }

    /**
     * @param {number} ms how long the read took
     * @param {{ found?: boolean, failed?: boolean, luma?: number | null }} [outcome]
     */
    record(ms, outcome = {}) {
        const at = this.now();
        this.recent.push({ at, ms });
        this.reads++;
        if (outcome.found) this.codes++;
        if (outcome.failed) this.errors++;
        if (outcome.luma != null) this.luma = outcome.luma;
        this._trim(at);
    }

    /**
     * @returns {{ readsPerSecond: number, readMs: { avg: number, max: number }, reads: number, codes: number, errors: number, luma: number | null }}
     */
    snapshot() {
        this._trim(this.now());
        let sum = 0;
        let max = 0;
        for (const read of this.recent) {
            sum += read.ms;
            max = Math.max(max, read.ms);
        }
        const count = this.recent.length;
        return {
            readsPerSecond: Math.round((count / (this.windowMs / 1000)) * 10) / 10,
            readMs: { avg: count ? Math.round(sum / count) : 0, max: Math.round(max) },
            reads: this.reads,
            codes: this.codes,
            errors: this.errors,
            luma: this.luma == null ? null : Math.round(this.luma),
        };
    }

    _trim(now) {
        while (this.recent.length && now - this.recent[0].at > this.windowMs) {
            this.recent.shift();
        }
    }
}
