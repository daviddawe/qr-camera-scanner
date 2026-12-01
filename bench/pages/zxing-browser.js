// @zxing/browser, as its README: BrowserQRCodeReader.decodeFromVideoDevice with defaults.
import { BrowserQRCodeReader } from '@zxing/browser';
import { onRead, startClock } from './harness.js';

window.benchStart = async () => {
    startClock();
    const reader = new BrowserQRCodeReader();
    await reader.decodeFromVideoDevice(undefined, document.getElementById('view'), (result) => {
        if (result) onRead(result.getText());
    });
};
