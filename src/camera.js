/**
 * Camera helpers: opening a stream, reading a track's abilities, and building
 * the one constraint set the scanner applies. No scanner state lives here.
 *
 * @module qr-camera-scanner/camera
 */

/**
 * @typedef {'environment' | 'user'} FacingMode
 * @typedef {{ facingMode: FacingMode } | { deviceId: string }} CameraChoice
 */

/**
 * Track labels that name a front camera when the facing mode is not
 * reported. "Face" only at the start of a word: "Surface" is a brand.
 */
const FRONT_CAMERA_LABEL = /front|user|\bface/i;

/**
 * 'environment' and 'user' select by facing mode; anything else is a deviceId.
 *
 * @param {FacingMode | string} camera
 * @returns {CameraChoice}
 */
export function cameraChoice(camera) {
    return camera === 'environment' || camera === 'user' ? { facingMode: camera } : { deviceId: String(camera) };
}

/**
 * Whether two choices ask for the same camera.
 *
 * @param {CameraChoice} a
 * @param {CameraChoice} b
 * @returns {boolean}
 */
export function sameCamera(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The getUserMedia video constraints for a camera choice. Size and facing are
 * `ideal`, so a camera that cannot match still opens; a deviceId is `exact`.
 *
 * @param {CameraChoice} choice
 * @param {{ width: number, height: number, videoConstraints?: MediaTrackConstraints | null }} options
 * @returns {MediaTrackConstraints}
 */
export function videoConstraintsFor(choice, options) {
    /** @type {MediaTrackConstraints} */
    const video = {
        width: { ideal: options.width },
        height: { ideal: options.height },
    };
    if ('deviceId' in choice) {
        video.deviceId = { exact: choice.deviceId };
    } else {
        video.facingMode = { ideal: choice.facingMode };
    }
    return { ...video, ...(options.videoConstraints || {}) };
}

/**
 * Opens a camera stream. Rejects with the browser's own error; without a
 * camera API at all (an insecure page) with a NotSupportedError.
 *
 * @param {MediaTrackConstraints} video
 * @returns {Promise<MediaStream>}
 */
export function openStream(video) {
    const devices = globalThis.navigator && navigator.mediaDevices;
    if (!devices || typeof devices.getUserMedia !== 'function') {
        return Promise.reject(new DOMException('Camera API not available (insecure context?)', 'NotSupportedError'));
    }
    return devices.getUserMedia({ video, audio: false });
}

/**
 * @param {MediaStream | null} stream
 */
export function stopStream(stream) {
    if (stream) {
        stream.getTracks().forEach((track) => track.stop());
    }
}

/**
 * @param {MediaStream | null} stream
 * @returns {MediaStreamTrack | null}
 */
export function videoTrackOf(stream) {
    return stream ? stream.getVideoTracks()[0] || null : null;
}

/**
 * @param {MediaStreamTrack | null} track
 * @returns {Record<string, any>}
 */
export function capabilitiesOf(track) {
    return track && typeof track.getCapabilities === 'function' ? track.getCapabilities() : {};
}

/**
 * @param {MediaStreamTrack | null} track
 * @returns {Record<string, any>}
 */
export function settingsOf(track) {
    return track && typeof track.getSettings === 'function' ? track.getSettings() : {};
}

/**
 * Whether the track has a torch: it reports the capability, or (some
 * browsers) only a torch setting.
 *
 * @param {MediaStreamTrack | null} track
 * @returns {boolean}
 */
export function hasTorch(track) {
    return !!track && (!!capabilitiesOf(track).torch || 'torch' in settingsOf(track));
}

/**
 * @param {MediaStreamTrack | null} track
 * @returns {{ min: number, max: number, step: number } | null}
 */
export function zoomRangeOf(track) {
    const zoom = capabilitiesOf(track).zoom;
    return zoom ? { min: zoom.min, max: zoom.max, step: zoom.step } : null;
}

/**
 * Which way the track's camera faces: the reported setting, else a guess
 * from its label, else what was asked for.
 *
 * @param {MediaStreamTrack | null} track
 * @param {CameraChoice} requested
 * @returns {FacingMode | null}
 */
export function facingModeOf(track, requested) {
    const reported = settingsOf(track).facingMode;
    if (reported === 'user' || reported === 'environment') {
        return reported;
    }
    if (track && FRONT_CAMERA_LABEL.test(track.label || '')) {
        return 'user';
    }
    return 'facingMode' in requested ? requested.facingMode : null;
}

/**
 * The `advanced` constraint list for everything the scanner sets on a camera:
 * continuous exposure and focus, a point of interest, zoom and torch. One set
 * per setting, so a camera that lacks one still takes the others. The zoom is
 * brought into this camera's range: it may have been set on another camera,
 * and a browser can refuse the whole list over a value out of range.
 *
 * @param {object} input
 * @param {Record<string, any>} input.capabilities track.getCapabilities()
 * @param {Record<string, any>} input.supported navigator.mediaDevices.getSupportedConstraints()
 * @param {boolean} input.meter focus and expose on the scan area
 * @param {{ x: number, y: number } | null} input.pointOfInterest 0..1 of the picture
 * @param {number | null} input.zoom
 * @param {boolean} input.torchAvailable
 * @param {boolean} input.torch
 * @returns {MediaTrackConstraintSet[]}
 */
export function advancedConstraints({ capabilities, supported, meter, pointOfInterest, zoom, torchAvailable, torch }) {
    const advanced = [];
    if (meter) {
        if (Array.isArray(capabilities.exposureMode) && capabilities.exposureMode.includes('continuous')) {
            advanced.push({ exposureMode: 'continuous' });
        }
        if (Array.isArray(capabilities.focusMode) && capabilities.focusMode.includes('continuous')) {
            advanced.push({ focusMode: 'continuous' });
        }
        if (supported.pointsOfInterest && pointOfInterest) {
            advanced.push({ pointsOfInterest: [pointOfInterest] });
        }
    }
    if (capabilities.zoom && zoom != null) {
        advanced.push({ zoom: Math.min(Math.max(zoom, capabilities.zoom.min), capabilities.zoom.max) });
    }
    if (torchAvailable) {
        advanced.push({ torch });
    }
    return /** @type {MediaTrackConstraintSet[]} */ (advanced);
}
