/**
 * qr-camera-scanner: a camera barcode scanner for the web that never freezes
 * the page. The frame copy and decoding run in a Web Worker; see README.md.
 *
 * @module qr-camera-scanner
 */
import { QrCameraScanner } from './scanner.js';

export { QrCameraScanner };
export { DEFAULT_OPTIONS } from './defaults.js';
export { cameraErrorKind } from './errors.js';
export { centerRegion, frameRegion } from './region.js';
export { DarkWatch } from './darkness.js';
export { SlowWatch } from './slowness.js';
export { ReadStats } from './stats.js';
export { RepeatFilter } from './repeat.js';

export default QrCameraScanner;
