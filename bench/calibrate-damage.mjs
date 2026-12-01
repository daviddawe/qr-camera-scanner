// Finds the damaged scene's smudge size: renders its frame with growing
// smudges and decodes each with ZXing-C++ (zxing-wasm, the engine of this
// package, react-qr-scanner and vue-qrcode-reader). The scene should be hard
// but readable for a good decoder, so use the largest size it still reads.
//   node calibrate-damage.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { prepareZXingModule, readBarcodes } from '../node_modules/zxing-wasm/dist/es/reader/index.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const wasm = fileURLToPath(new URL('../node_modules/zxing-wasm/dist/reader/zxing_reader.wasm', import.meta.url));
await prepareZXingModule({ overrides: { wasmBinary: readFileSync(wasm).buffer }, fireImmediately: true });
const expected = 'https://example.com/t/damaged-0008';

for (const share of [0.12, 0.16, 0.2, 0.24, 0.28]) {
    execFileSync(process.execPath, ['make-videos.mjs', '--only=damaged', '--png'], { cwd: here, env: { ...process.env, DAMAGE_SHARE: String(share) } });
    const png = readFileSync(new URL('./videos/frame-damaged.png', import.meta.url));
    const results = await readBarcodes(new Uint8Array(png), { formats: ['QRCode'] });
    const read = results.some((r) => r.isValid && r.text === expected);
    console.log(`smudge ${Math.round(share * 100)}% of the width (${Math.round(share * share * 100)}% of the area): ${read ? 'read' : 'NOT read'}`);
}
