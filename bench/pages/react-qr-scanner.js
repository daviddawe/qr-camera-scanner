// @yudiel/react-qr-scanner, as its README: <Scanner onScan={...} /> with defaults.
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { Scanner } from '@yudiel/react-qr-scanner';
import { onRead, startClock } from './harness.js';

window.benchStart = async () => {
    startClock();
    createRoot(document.getElementById('view')).render(createElement(Scanner, {
        onScan: (codes) => { codes.forEach((code) => onRead(code.rawValue)); },
        onError: () => {},
    }));
};
