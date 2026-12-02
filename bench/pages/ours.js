// qr-camera-scanner with its defaults (README "Use", minus the drawn frame).
// The marks show where start-up time goes: camera playing, decoder ready.
import QrCameraScanner from '../../src/index.js';
import { mark, onRead, startClock } from './harness.js';

window.benchStart = async () => {
    startClock();
    const video = document.getElementById('view');
    const scanner = new QrCameraScanner(video, (result) => { onRead(result.data); });
    window.benchScanner = scanner;
    video.addEventListener('playing', () => mark('cameraPlaying'), { once: true });
    const started = scanner.start();
    scanner.decoderReady().then(() => mark('decoderReady'), () => {});
    await started;
    mark('startResolved');
};
