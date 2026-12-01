// qr-camera-scanner with its defaults (README "Use", minus the drawn frame: default centre region).
import QrCameraScanner from '../../src/index.js';
import { onRead, startClock } from './harness.js';

window.benchStart = async () => {
    startClock();
    const scanner = new QrCameraScanner(document.getElementById('view'), (result) => { onRead(result.data); });
    window.benchScanner = scanner;
    await scanner.start();
};
