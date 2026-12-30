import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const inRepo = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

/**
 * The licence texts of the third-party code the built demo contains: what
 * ships in the package, plus the decoder's JavaScript (barcode-detector and
 * zxing-wasm, one author and licence), which the build bundles. Linked in
 * the page's footer; only the built demo has the file.
 */
const licences = {
    name: 'licences',
    generateBundle() {
        this.emitFile({
            type: 'asset',
            fileName: 'THIRD_PARTY_LICENSES.txt',
            source: [
                readFileSync(inRepo('THIRD_PARTY_LICENSES'), 'utf8'),
                'The barcode-detector and zxing-wasm JavaScript in this demo:\n',
                readFileSync(inRepo('node_modules/barcode-detector/LICENSE'), 'utf8'),
            ].join('\n'),
        });
    },
};

// The demo, built the way an app would bundle the package: the worker and
// the ZXing WebAssembly are emitted as hashed files and served from the same
// origin. base './' so it works under any path (GitHub Pages: /<repo>/).
export default defineConfig({
    root: 'demo',
    base: './',
    plugins: [licences],
    build: {
        outDir: 'dist',
        emptyOutDir: true,
    },
    server: {
        // Only what the demo needs: the rest of the folder can hold private
        // files, and `--host` would offer them to the whole network.
        fs: { allow: ['demo', 'src', 'node_modules'].map(inRepo) },
    },
});
