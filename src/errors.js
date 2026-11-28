/**
 * Camera errors, sorted into kinds.
 *
 * @module qr-camera-scanner/errors
 */

/**
 * What went wrong when the camera would not open, as one of a few kinds, so
 * an app can word it in its own language:
 *
 * - 'permission'  the user or the browser blocked the camera
 * - 'no-camera'   there is no camera
 * - 'in-use'      another app holds the camera (or the OS refused it)
 * - 'unsupported' the camera cannot do what was asked
 * - 'insecure'    the page is not HTTPS/localhost, so there is no camera API
 * - 'unknown'     anything else
 *
 * @param {unknown} error what start() or setCamera() rejected with
 * @returns {'permission' | 'no-camera' | 'in-use' | 'unsupported' | 'insecure' | 'unknown'}
 */
export function cameraErrorKind(error) {
    const name = error && typeof error === 'object' ? error.name : '';
    switch (name) {
        case 'NotAllowedError':
        case 'PermissionDeniedError':
        case 'SecurityError':
            return 'permission';
        case 'NotFoundError':
        case 'DevicesNotFoundError':
            return 'no-camera';
        case 'NotReadableError':
        case 'TrackStartError':
            return 'in-use';
        case 'OverconstrainedError':
        case 'ConstraintNotSatisfiedError':
            return 'unsupported';
        case 'NotSupportedError':
            return typeof globalThis.isSecureContext === 'boolean' && !globalThis.isSecureContext ? 'insecure' : 'unsupported';
        default:
            return 'unknown';
    }
}
