// Runs every library page against every scene video in a separate headless
// Chrome (the video plays as the camera) and appends one JSON line per run
// to results/raw-<stamp>.jsonl.
//
//   node run.mjs [--scenes=still,moving] [--libs=ours,qr-scanner] [--rates=1,4]
//                [--reps=3] [--duration=10000]
//
// CHROME (path to Chrome or Chromium) and CDP_PORT (its debugging port) can
// be set in the environment; the defaults suit Chrome on Windows.
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, appendFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const scenesAll = JSON.parse(readFileSync(join(here, 'videos', 'scenes.json'), 'utf8'));
const SCENES = args.scenes ? args.scenes.split(',') : Object.keys(scenesAll);
const LIBS = args.libs ? args.libs.split(',') : ['ours', 'html5-qrcode', 'zxing-browser', 'qr-scanner', 'react-qr-scanner', 'vue-qrcode-reader'];
const RATES = (args.rates || '1,4').split(',').map(Number);
const REPS = Number(args.reps || 3);
const DURATION = Number(args.duration || 10000);
const WARMUP = 4000;
const PAGE_PORT = 5199;
const CDP_PORT = Number(process.env.CDP_PORT || 9222);
const CHROME = process.env.CHROME || 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe';

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
mkdirSync(join(here, 'results'), { recursive: true });
const outFile = join(here, 'results', `raw-${stamp}.jsonl`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- static server for dist/ ----------------------------------------------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.json': 'application/json' };
const dist = join(here, 'dist');
const server = createServer((req, res) => {
    const path = join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!path.startsWith(dist) || !existsSync(path) || statSync(path).isDirectory()) {
        res.writeHead(404).end();
        return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    createReadStream(path).pipe(res);
});
await new Promise((r) => server.listen(PAGE_PORT, '127.0.0.1', r));

// --- CDP ----------------------------------------------------------------
async function connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    const listeners = new Set();
    ws.onmessage = (m) => {
        const msg = JSON.parse(m.data);
        if (msg.id && pending.has(msg.id)) {
            pending.get(msg.id)(msg);
            pending.delete(msg.id);
        } else if (msg.method) {
            listeners.forEach((fn) => fn(msg));
        }
    };
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    const send = (method, params = {}) => new Promise((r) => {
        const n = ++id;
        pending.set(n, r);
        ws.send(JSON.stringify({ id: n, method, params }));
    });
    return { send, on: (fn) => listeners.add(fn), close: () => ws.close() };
}

async function launchChrome(video, scene) {
    const profile = join(tmpdir(), `qr-bench-profile-${scene}-${stamp}`);
    const chrome = spawn(CHROME, [
        '--headless=new',
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${profile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-video-capture=${video}`,
        '--autoplay-policy=no-user-gesture-required',
        '--window-size=800,600',
        'about:blank',
    ], { stdio: 'ignore' });
    for (let i = 0; i < 100; i++) {
        try {
            const v = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json();
            return { chrome, browserWs: v.webSocketDebuggerUrl };
        } catch {
            await sleep(200);
        }
    }
    throw new Error('Chrome did not start');
}

async function oneRun(lib, rate, duration) {
    const target = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
    const page = await connect(target.webSocketDebuggerUrl);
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
        await sleep(Math.max(0, duration - 0));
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
        await fetch(`http://127.0.0.1:${CDP_PORT}/json/close/${target.id}`).catch(() => {});
        await sleep(500);
    }
}

for (const scene of SCENES) {
    const video = resolve(here, 'videos', `${scene}.y4m`);
    const { chrome, browserWs } = await launchChrome(video, scene);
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
        try {
            const browser = await connect(browserWs);
            await browser.send('Browser.close');
        } catch { /* already gone */ }
        chrome.kill();
        await sleep(1000);
    }
}
server.close();
console.log('results:', relative(here, outFile));
