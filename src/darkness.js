/**
 * Whether the scan area has been too dark to read for a while: a cue to
 * offer the torch, or to ask for more light. Fed with the mean brightness
 * (0-255) of the scan area, which the decoder worker measures.
 *
 * @module qr-camera-scanner/darkness
 */
export class DarkWatch {
    /**
     * @param {number} threshold mean brightness below which the area is dark
     * @param {number} forMs how long it must stay dark
     */
    constructor(threshold, forMs) {
        this.threshold = threshold;
        this.forMs = forMs;
        /** @type {number | null} */
        this.darkSince = null;
        this.dark = false;
    }

    /**
     * @param {number} luma mean brightness, 0-255
     * @param {number} now ms
     * @returns {boolean} whether `dark` changed
     */
    update(luma, now) {
        const below = luma < this.threshold;
        if (!below) {
            this.darkSince = null;
        } else if (this.darkSince === null) {
            this.darkSince = now;
        }
        return this._set(below && now - this.darkSince >= this.forMs);
    }

    /** No picture to judge (paused, stream changed). @returns {boolean} whether `dark` changed */
    reset() {
        this.darkSince = null;
        return this._set(false);
    }

    _set(dark) {
        if (dark === this.dark) return false;
        this.dark = dark;
        return true;
    }
}
