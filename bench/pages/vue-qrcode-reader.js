// vue-qrcode-reader, as its README: <qrcode-stream @detect="onDetect"> with defaults.
import { createApp, h } from 'vue';
import { QrcodeStream } from 'vue-qrcode-reader';
import { onRead, startClock } from './harness.js';

window.benchStart = async () => {
    startClock();
    createApp({
        render: () => h(QrcodeStream, { onDetect: (codes) => { codes.forEach((code) => onRead(code.rawValue)); } }),
    }).mount('#view');
};
