// Scans still pictures with every library's own "scan a picture" call, in a
// headless Chrome, and prints what each found and how long it took.
//
//   node files.mjs                      the generated set (make-pictures.mjs),
//                                       checked against each picture's code
//   node files.mjs <picture> [...]      your own pictures (nothing to check against)
//
// Prints only; nothing is written (your pictures and their codes stay yours).
// CHROME and CDP_PORT: see browser.mjs.
import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeChrome, closeTab, launchChrome, openTab, PAGE_PORT, serveDist, sleep } from './browser.mjs';

const pictures = fileURLToPath(new URL('./pictures/', import.meta.url));
const files = process.argv.slice(2).map((file) => resolve(file));
/** @type {Record<string, string[]>} file name -> the codes it holds */
const expected = {};
if (!files.length) {
    const manifest = resolve(pictures, 'pictures.json');
    if (!existsSync(manifest)) {
        console.error('No pictures yet: run `node make-pictures.mjs` first, or pass your own pictures.');
        process.exit(1);
    }
    for (const [name, spec] of Object.entries(JSON.parse(readFileSync(manifest, 'utf8')))) {
        expected[`${name}.png`] = spec.payloads;
        files.push(resolve(pictures, `${name}.png`));
    }
}

const server = await serveDist();
const browser = await launchChrome(`files-${Date.now()}`);
try {
    const { page, targetId } = await openTab();
    await page.send('Page.enable');
    await page.send('DOM.enable');
    const loaded = new Promise((r) => page.on((m) => { if (m.method === 'Page.loadEventFired') r(); }));
    await page.send('Page.navigate', { url: `http://127.0.0.1:${PAGE_PORT}/files.html` });
    await Promise.race([loaded, sleep(15000)]);

    const doc = await page.send('DOM.getDocument');
    const input = await page.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#files' });
    await page.send('DOM.setFileInputFiles', { nodeId: input.result.nodeId, files });
    const reply = await page.send('Runtime.evaluate', { expression: 'window.benchFiles()', awaitPromise: true, returnByValue: true });
    const rows = reply.result && reply.result.result && reply.result.result.value;
    if (!Array.isArray(rows)) {
        const why = (reply.result && reply.result.exceptionDetails && reply.result.exceptionDetails.text) || 'no answer';
        throw new Error(`the files page did not run (${why}); build the pages first: npm run build`);
    }

    const short = (text) => (text.length > 28 ? `${text.slice(0, 28)}…` : text);
    const tally = {};
    for (const row of rows) {
        const want = expected[row.file];
        let outcome;
        if (!row.found.length) {
            outcome = `not read${row.error ? ` (${short(row.error)})` : ''}`;
        } else if (want) {
            const right = row.found.filter((code) => want.includes(code));
            const wrong = row.found.length - right.length;
            outcome = `${right.length}/${want.length} read${wrong ? `, ${wrong} WRONG` : ''}`;
            tally[row.library] = tally[row.library] || { read: 0, of: 0, wrong: 0 };
            tally[row.library].wrong += wrong;
        } else {
            outcome = `read ${row.found.map(short).join(', ')}`;
        }
        if (want) {
            tally[row.library] = tally[row.library] || { read: 0, of: 0, wrong: 0 };
            tally[row.library].of += want.length;
            tally[row.library].read += row.found.filter((code) => want.includes(code)).length;
        }
        console.log(`${basename(row.file).padEnd(22)} ${row.library.padEnd(14)} ${String(row.ms).padStart(5)} ms  ${outcome}`);
    }
    if (Object.keys(tally).length) {
        console.log('\ncodes read (of all codes in the set):');
        for (const [library, t] of Object.entries(tally)) console.log(`  ${library.padEnd(14)} ${t.read}/${t.of}${t.wrong ? `, ${t.wrong} wrong` : ''}`);
    }
    page.close();
    await closeTab(targetId);
} finally {
    await closeChrome(browser);
    server.close();
}
