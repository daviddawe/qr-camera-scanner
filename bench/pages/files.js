// Every library's own "scan a picture" call, as its README shows, on the same
// files. window.benchFiles() runs all picked files through all libraries and
// returns, per file and library, the codes found (or the error) and the time.
import { BrowserQRCodeReader } from '@zxing/browser';
import { Html5Qrcode } from 'html5-qrcode';
import QrScanner from 'qr-scanner';
import { scanImage } from '../../src/index.js';

const LIBRARIES = {
    ours: async (file) => (await scanImage(file)).map((code) => code.data),
    'html5-qrcode': async (file) => [(await new Html5Qrcode('html5-qrcode-reader').scanFileV2(file, false)).decodedText],
    'qr-scanner': async (file) => [(await QrScanner.scanImage(file, { returnDetailedScanResult: true })).data],
    'zxing-browser': async (file) => {
        const url = URL.createObjectURL(file);
        try {
            return [(await new BrowserQRCodeReader().decodeFromImageUrl(url)).getText()];
        } finally {
            URL.revokeObjectURL(url);
        }
    },
};

window.benchFiles = async () => {
    const out = [];
    for (const file of document.getElementById('files').files) {
        for (const [name, scan] of Object.entries(LIBRARIES)) {
            const started = performance.now();
            let found = [];
            let error = null;
            try {
                found = await scan(file);
            } catch (e) {
                error = String((e && (e.message || e.name)) || e).slice(0, 80);
            }
            out.push({ file: file.name, library: name, found, error, ms: Math.round(performance.now() - started) });
        }
    }
    return out;
};
