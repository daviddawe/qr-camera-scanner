// Copies ZXing's reader WebAssembly next to the worker, so bundlers serve it
// from the app's own origin (new URL('./zxing_reader.wasm', import.meta.url))
// instead of barcode-detector's default CDN.
//
// The file must match EXPECTED_SHA256, committed here, so any change to the
// shipped binary shows up in code review. It is also checked against the
// hash barcode-detector itself publishes, which catches the two dependencies
// drifting apart. The verified bytes are what is written: no second read.
//
// Updating zxing-wasm / barcode-detector: run this script, check the new
// version upstream, then update EXPECTED_SHA256, EXPECTED_VERSION and
// THIRD_PARTY_LICENSES.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** zxing-wasm 3.1.8 reader, as pinned by barcode-detector 3.2.5. */
const EXPECTED_SHA256 = '8451d7fe72f3d8e9ced56c7b6805e8bab88a0c218bfcd25c47c0a999e8188f3d';
const EXPECTED_VERSION = '3.1.8';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'node_modules', 'barcode-detector', 'package.json'));
const target = join(root, 'src', 'zxing_reader.wasm');

function fail(message) {
    console.error(`qr-camera-scanner: ${message}`);
    process.exit(1);
}

let source;
try {
    source = require.resolve('zxing-wasm/reader/zxing_reader.wasm');
} catch {
    fail('zxing-wasm/reader/zxing_reader.wasm not found; run npm install first');
}

const bytes = readFileSync(source);
const actual = createHash('sha256').update(bytes).digest('hex');
if (actual !== EXPECTED_SHA256) {
    fail(`zxing_reader.wasm has SHA-256 ${actual}, expected ${EXPECTED_SHA256} (see the comment at the top of this script)`);
}

const { ZXING_WASM_SHA256, ZXING_WASM_VERSION } = await import('barcode-detector/ponyfill');
if (ZXING_WASM_SHA256 !== EXPECTED_SHA256 || ZXING_WASM_VERSION !== EXPECTED_VERSION) {
    fail(`barcode-detector expects zxing-wasm ${ZXING_WASM_VERSION} (${ZXING_WASM_SHA256}); this package was verified with ${EXPECTED_VERSION}`);
}

writeFileSync(target, bytes);
console.log(`qr-camera-scanner: copied zxing_reader.wasm (zxing-wasm ${EXPECTED_VERSION}, sha256 ${actual})`);
