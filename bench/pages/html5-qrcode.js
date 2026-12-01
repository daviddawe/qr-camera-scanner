// html5-qrcode, configured as its README example: fps 10, qrbox 250x250.
import { Html5Qrcode } from 'html5-qrcode';
import { onRead, startClock } from './harness.js';

window.benchStart = async () => {
    startClock();
    const scanner = new Html5Qrcode('view');
    await scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 250, height: 250 } }, (text) => { onRead(text); }, () => {});
};
