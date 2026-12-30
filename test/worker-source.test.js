// Where the worker and the .wasm come from by default.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = new URL('../src/worker-source.js', import.meta.url);

test('the bundled .wasm lies next to the source files', async () => {
    const { defaultWasmUrl } = await import(source);
    assert.equal(defaultWasmUrl(), new URL('zxing_reader.wasm', source).href);
});

test('importing works where the file does not know its own address (some bundles); only using the default needs it', async (t) => {
    globalThis.Worker = class {};
    t.after(() => {
        delete globalThis.Worker;
    });
    // What such bundles make of the file: import.meta.url is undefined.
    const bundled = readFileSync(source, 'utf8').replaceAll('import.meta.url', 'undefined');
    const { createDefaultWorker, defaultWasmUrl } = await import(`data:text/javascript,${encodeURIComponent(bundled)}`);
    for (const use of [defaultWasmUrl, createDefaultWorker]) {
        assert.throws(use, (error) => error.message.includes('wasmUrl') && error.message.includes('workerFactory'), use.name);
    }
});

test('a worker the browser refuses keeps the browser\'s own error', async (t) => {
    globalThis.Worker = class {
        constructor() {
            throw new DOMException('refused by the page\'s policy', 'SecurityError');
        }
    };
    t.after(() => {
        delete globalThis.Worker;
    });
    const { createDefaultWorker } = await import(source);
    assert.throws(createDefaultWorker, { name: 'SecurityError' });
});
