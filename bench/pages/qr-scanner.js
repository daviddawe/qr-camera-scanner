// qr-scanner (nimiq), as its README: new QrScanner(video, onDecode, { returnDetailedScanResult: true }).
import QrScanner from 'qr-scanner';
import { onRead, startClock } from './harness.js';

window.benchStart = async () => {
    startClock();
    const scanner = new QrScanner(document.getElementById('view'), (result) => { onRead(result.data); }, { returnDetailedScanResult: true });
    await scanner.start();
};
