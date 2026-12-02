import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const pages = ['ours', 'html5-qrcode', 'zxing-browser', 'qr-scanner', 'react-qr-scanner', 'vue-qrcode-reader', 'files'];

export default defineConfig({
    root: resolve(import.meta.dirname, 'pages'),
    base: './',
    build: {
        outDir: resolve(import.meta.dirname, 'dist'),
        emptyOutDir: true,
        rollupOptions: {
            input: Object.fromEntries(pages.map((name) => [name, resolve(import.meta.dirname, 'pages', `${name}.html`)])),
        },
    },
    server: { fs: { allow: [resolve(import.meta.dirname, '..')] } },
});
