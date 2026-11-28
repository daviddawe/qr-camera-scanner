/**
 * Reports a code once while it stays in front of the camera.
 *
 * People keep holding a code up after it was read. Without this, the same
 * code is reported on every frame. A code is reported again only after it
 * has been out of view for `quietMs` (every read of it restarts the wait).
 * Every recently seen code is remembered, so codes that take turns in view
 * (a screen showing them one after another) are each reported once, not
 * every time they come back.
 *
 * The app may decline a reported code ("not now": busy, a dialog open). A
 * declined code is not remembered, so it is reported again on a later read;
 * codes already remembered keep being quiet while they stay in view (offer()
 * absorbs them before the app sees them).
 *
 * @module qr-camera-scanner/repeat
 */
export class RepeatFilter {
    /**
     * @param {number} quietMs 0 reports every read
     * @param {() => number} [now]
     */
    constructor(quietMs, now = () => Date.now()) {
        this.quietMs = quietMs;
        this.now = now;
        /** When each remembered code was last seen. @type {Map<string, number>} */
        this.seen = new Map();
        /** The last code reported and accepted. @type {string | null} */
        this.lastCode = null;
    }

    /** When the last reported code was last seen, or 0. */
    get lastSeenAt() {
        return this.lastCode === null ? 0 : this.seen.get(this.lastCode) || 0;
    }

    /**
     * Whether a read of `data` should be reported. A remembered code seen
     * within the quiet time is not, and its wait starts over.
     *
     * @param {string} data
     * @returns {boolean}
     */
    offer(data) {
        if (this.quietMs <= 0) return true;
        const now = this.now();
        this._forgetOld(now);
        if (this.seen.has(data)) {
            this.seen.set(data, now);
            return false;
        }
        return true;
    }

    /**
     * After a report; `accepted` false means the app declined it.
     *
     * @param {string} data
     * @param {boolean} accepted
     */
    settle(data, accepted) {
        if (this.quietMs <= 0 || !accepted) return;
        this.seen.set(data, this.now());
        this.lastCode = data;
    }

    /** The next read of the last reported code is reported again (e.g. handling it failed). */
    forget() {
        if (this.lastCode !== null) {
            this.seen.delete(this.lastCode);
        }
        this.lastCode = null;
    }

    /** The quiet time of every remembered code starts over now (e.g. a message about it was dismissed). */
    restartQuiet() {
        const now = this.now();
        for (const code of this.seen.keys()) {
            this.seen.set(code, now);
        }
    }

    /**
     * Drops codes out of view for the quiet time, so memory stays small.
     *
     * @param {number} now
     */
    _forgetOld(now) {
        for (const [code, seenAt] of this.seen) {
            if (now - seenAt >= this.quietMs) {
                this.seen.delete(code);
            }
        }
    }
}
