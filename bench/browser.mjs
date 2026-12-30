// Shared by the bench runners: a static server for dist/, a headless Chrome
// to drive, and a minimal Chrome DevTools Protocol client.
//
// CHROME (path to Chrome or Chromium) and CDP_PORT (its debugging port) can
// be set in the environment; otherwise Chrome is looked for in its usual
// places on Windows, macOS and Linux.
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect as connectTcp } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PAGE_PORT = 5199;
export const CDP_PORT = Number(process.env.CDP_PORT || 9222);
/** Where Chrome or Chromium is usually installed. */
const CHROME_PLACES = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
];
const CHROME = process.env.CHROME || CHROME_PLACES.find((place) => existsSync(place));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.json': 'application/json' };
const dist = fileURLToPath(new URL('./dist', import.meta.url));

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Serves dist/ on PAGE_PORT. @returns {Promise<import('node:http').Server>} */
export async function serveDist() {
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
    return server;
}

/** A CDP connection: send(method, params), on(listener) for events, close(). */
export async function connect(wsUrl) {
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

/** Whether anything answers on the debugging port. */
function portInUse() {
    return new Promise((resolve) => {
        const socket = connectTcp(CDP_PORT, '127.0.0.1');
        socket.on('connect', () => { socket.destroy(); resolve(true); });
        socket.on('error', () => resolve(false));
    });
}

/** Ends Chrome and deletes its profile. */
async function endChrome(chrome, profile) {
    chrome.kill();
    await sleep(1000);
    try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
        console.warn(`Could not delete ${profile}: ${error.message}`);
    }
}

/**
 * Starts a headless Chrome with its own temporary profile. Refuses when the
 * debugging port is taken: the bench would drive, and then close, a browser
 * that is not its own.
 *
 * @param {string} profileName part of the profile folder name
 * @param {string[]} [extraArgs] more command-line switches
 * @returns {Promise<{ chrome: import('node:child_process').ChildProcess, browserWs: string, profile: string }>}
 */
export async function launchChrome(profileName, extraArgs = []) {
    if (!CHROME) {
        throw new Error('Chrome was not found in its usual places: set CHROME to the path of Chrome or Chromium');
    }
    if (await portInUse()) {
        throw new Error(`Port ${CDP_PORT} is in use, maybe by another browser: set CDP_PORT to a free port`);
    }
    const profile = mkdtempSync(join(tmpdir(), `qr-bench-profile-${profileName}-`));
    let spawnError = null;
    const chrome = spawn(CHROME, [
        '--headless=new',
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${profile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=800,600',
        ...extraArgs,
        'about:blank',
    ], { stdio: 'ignore' });
    chrome.on('error', (error) => { spawnError = error; });
    for (let i = 0; i < 100 && !spawnError; i++) {
        try {
            const v = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json();
            return { chrome, browserWs: v.webSocketDebuggerUrl, profile };
        } catch {
            await sleep(200);
        }
    }
    await endChrome(chrome, profile);
    throw new Error(`Chrome did not start (${spawnError ? spawnError.message : 'no answer'}); check CHROME (${CHROME}) and that port ${CDP_PORT} is free (CDP_PORT)`);
}

/** Opens a new tab and connects to it. @returns {Promise<{ page: Awaited<ReturnType<typeof connect>>, targetId: string }>} */
export async function openTab() {
    const target = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
    return { page: await connect(target.webSocketDebuggerUrl), targetId: target.id };
}

/** Closes a tab opened with openTab(). */
export async function closeTab(targetId) {
    await fetch(`http://127.0.0.1:${CDP_PORT}/json/close/${targetId}`).catch(() => {});
}

/** Closes the browser from launchChrome() and deletes its profile. */
export async function closeChrome({ chrome, browserWs, profile }) {
    try {
        const browser = await connect(browserWs);
        await browser.send('Browser.close');
    } catch { /* already gone */ }
    await endChrome(chrome, profile);
}
