/**
 * Whether the camera has been delivering too few pictures a second for a
 * while: a cue to tell the user. Some phones throttle the camera itself (for
 * example under battery saver) and a page cannot change that, but it can
 * explain it. Fed with the video's running frame count
 * (getVideoPlaybackQuality().totalVideoFrames), not with a frame callback, so
 * it adds no second loop next to the read loop. A count that never leaves 0
 * is no reading: some browsers (Firefox) do not count camera pictures.
 *
 * @module qr-camera-scanner/slowness
 */
export class SlowWatch {
    /**
     * @param {number} minFps pictures a second below which the camera is slow
     * @param {number} forMs how long it must stay slow
     */
    constructor(minFps, forMs) {
        this.minFps = minFps;
        this.forMs = forMs;
        /** Pictures a second over the last step, or null while there is nothing to compare. */
        this.fps = null;
        this.slow = false;
        /** @type {number | null} */
        this.slowSince = null;
        /** @type {number | null} */
        this._lastTotal = null;
        /** @type {number | null} */
        this._lastAt = null;
    }

    /**
     * @param {number} totalFrames the video's running frame count
     * @param {number} now ms
     * @returns {boolean} whether `slow` changed
     */
    update(totalFrames, now) {
        const lastTotal = this._lastTotal;
        const lastAt = this._lastAt;
        this._lastTotal = totalFrames;
        this._lastAt = now;
        // First sample, a new stream (the count starts over), no time passed or
        // nothing counted so far: nothing to compare yet.
        if (lastTotal === null || lastAt === null || totalFrames < lastTotal || now <= lastAt || totalFrames === 0) {
            return false;
        }

        this.fps = ((totalFrames - lastTotal) * 1000) / (now - lastAt);
        const below = this.fps < this.minFps;
        if (!below) {
            this.slowSince = null;
        } else if (this.slowSince === null) {
            this.slowSince = now;
        }
        return this._set(below && now - this.slowSince >= this.forMs);
    }

    /** No camera to judge (stopped, hidden, stream changed). @returns {boolean} whether `slow` changed */
    reset() {
        this.fps = null;
        this.slowSince = null;
        this._lastTotal = null;
        this._lastAt = null;
        return this._set(false);
    }

    _set(slow) {
        if (slow === this.slow) return false;
        this.slow = slow;
        return true;
    }
}
