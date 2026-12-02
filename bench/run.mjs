// Runs every library page against every scene video in a separate headless
// Chrome (the video plays as the camera) and appends one JSON line per run
// to results/raw-<stamp>.jsonl.
//
//   node run.mjs [--scenes=still,moving] [--libs=ours,qr-scanner] [--rates=1,4,6]
//                [--reps=3] [--duration=10000]
//
// CHROME and CDP_PORT: see browser.mjs.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeChrome, closeTab, launchChrome, openTab, PAGE_PORT, serveDist, sleep } from './browser.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const scenesAll = JSON.parse(readFileSync(join(here, 'videos', 'scenes.json'), 'utf8'));
const SCENES = args.scenes ? args.scenes.split(',') : Object.keys(scenesAll);
const LIBS = args.libs ? args.libs.split(',') : ['ours', 'html5-qrcode', 'zxing-browser', 'qr-scanner', 'react-qr-scanner', 'vue-qrcode-reader'];
const RATES = (args.rates || '1,4,6').split(',').map(Number);
const REPS = Number(args.reps || 3);
const DURATION = Number(args.duration || 10000);
const WARMUP = 4000;

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
mkdirSync(join(here, 'results'), { recursive: true });
const outFile = join(here, 'results', `raw-${stamp}.jsonl`);
const server = await serveDist();

async function oneRun(lib, rate, duration) {
    const { page, targetId } = await openTab();
    try {
        await page.send('Page.enable');
        await page.send('Performance.enable');
        await page.send('Emulation.setCPUThrottlingRate', { rate });
        const loaded = new Promise((r) => page.on((m) => { if (m.method === 'Page.loadEventFired') r(); }));
        await page.send('Page.navigate', { url: `http://127.0.0.1:${PAGE_PORT}/${lib}.html` });
        await Promise.race([loaded, sleep(15000)]);
        const metric = async () => Object.fromEntries((await page.send('Performance.getMetrics')).result.metrics.map((m) => [m.name, m.value]));
        const m0 = await metric();
        const started = page.send('Runtime.evaluate', { expression: 'window.benchStart().then(() => "ok", (e) => "error: " + (e && (e.message || e.name) || e))', awaitPromise: true, returnByValue: true });
        const startResult = await Promise.race([started.then((r) => r.result && r.result.result && r.result.result.value), sleep(duration).then(() => 'still starting')]);
        await sleep(duration);
        const summary = (await page.send('Runtime.evaluate', { expression: 'window.benchSummary()', returnByValue: true })).result.result.value;
        const m1 = await metric();
        return {
            start: startResult,
            summary,
            mainThreadTaskMs: (m1.TaskDuration - m0.TaskDuration) * 1000,
            scriptMs: (m1.ScriptDuration - m0.ScriptDuration) * 1000,
            heapMb: m1.JSHeapUsedSize / 1048576,
        };
    } finally {
        page.close();
        await closeTab(targetId);
        await sleep(500);
    }
}

for (const scene of SCENES) {
    const video = resolve(here, 'videos', `${scene}.y4m`);
    const browser = await launchChrome(`${scene}-${stamp}`, [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-video-capture=${video}`,
        '--autoplay-policy=no-user-gesture-required',
    ]);
    console.log(`scene ${scene}`);
    try {
        for (const lib of LIBS) {
            await oneRun(lib, 1, WARMUP).catch((e) => console.log('  warm-up failed', lib, e.message));
            for (const rate of RATES) {
                for (let rep = 1; rep <= REPS; rep++) {
                    let result;
                    try {
                        result = await oneRun(lib, rate, DURATION);
                    } catch (e) {
                        result = { start: 'harness error: ' + e.message };
                    }
                    const expected = scenesAll[scene];
                    const reads = (result.summary && result.summary.reads) || [];
                    const correct = reads.filter((r) => expected.includes(r.text));
                    const line = {
                        scene, lib, rate, rep, durationMs: DURATION, expected,
                        firstReadMs: correct.length ? Math.round(correct[0].t) : null,
                        correctReads: correct.length,
                        distinctCorrect: [...new Set(correct.map((r) => r.text))].length,
                        wrongReads: reads.length - correct.length,
                        ...result,
                    };
                    appendFileSync(outFile, JSON.stringify(line) + '\n');
                    console.log(`  ${lib.padEnd(18)} x${rate} #${rep}  first ${line.firstReadMs ?? '-'} ms  ok ${line.correctReads}  wrong ${line.wrongReads}  steady TBT ${result.summary ? Math.round(result.summary.steady.totalBlockingMs) : '-'}  gap ${result.summary ? Math.round(result.summary.steady.worstFrameGapMs) : '-'}  start-up gap ${result.summary ? Math.round(result.summary.startup.worstFrameGapMs) : '-'}  main ${Math.round(result.mainThreadTaskMs || 0)} ms  ${result.start}`);
                }
            }
        }
    } finally {
        await closeChrome(browser);
    }
}
server.close();
console.log('results:', relative(here, outFile));
