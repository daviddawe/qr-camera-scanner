// Writes the benchmark's fake-camera videos (Y4M, 1280x720, 30 fps, 2 s loop)
// into videos/, one per scene. Chrome plays them as the camera with
// --use-file-for-fake-video-capture, so every library sees the same frames.
// The payload of each scene is in scenes.json, written next to them.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import QRCode from 'qrcode';
import { greyPng } from './png.mjs';

const W = 1280;
const H = 720;
const FPS = 30;
const FRAMES = 60; // a 2 s loop, seamless for the moving scene
const BLACK = 16;
const WHITE = 235;
const OUT = new URL('./videos/', import.meta.url);
/** The damaged scene's smudge, as a share of the code's width (see calibrate-damage.mjs). */
const DAMAGE_SHARE = Number(process.env.DAMAGE_SHARE || 0.2);
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
/** --only=a,b: just these scenes. --png: one frame per scene as videos/frame-<scene>.png, no video. */
const ONLY = args.only ? args.only.split(',') : null;
const PNG_ONLY = 'png' in args;

/** Deterministic noise, so every run of the generator writes the same files. */
function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 2 ** 32;
    };
}

function gauss(random) {
    return Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());
}

/** Solves the homography that maps the unit square's corners to quad (4 points, clockwise from top left). */
function homography(quad) {
    const src = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
        const [x, y] = src[i];
        const [u, v] = quad[i];
        A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
        b.push(u);
        A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
        b.push(v);
    }
    // Gaussian elimination
    for (let c = 0; c < 8; c++) {
        let p = c;
        for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
        [A[c], A[p]] = [A[p], A[c]];
        [b[c], b[p]] = [b[p], b[c]];
        for (let r = 0; r < 8; r++) {
            if (r === c) continue;
            const f = A[r][c] / A[c][c];
            for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
            b[r] -= f * b[c];
        }
    }
    const h = b.map((v, i) => v / A[i][i]);
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

function invert3(m) {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det,
        B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
        C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/**
 * Draws one code into the Y plane.
 * @param {Uint8Array} y plane
 * @param {{ size: number, data: Uint8Array }} modules from QRCode.create
 * @param {number[][]} quad where the code (with a 4-module quiet zone) lands
 * @param {boolean} inverted light modules on dark
 */
function drawCode(y, modules, quad, inverted) {
    const n = modules.size + 8;
    const inv = invert3(homography(quad));
    const xs = quad.map((p) => p[0]);
    const ys = quad.map((p) => p[1]);
    const x0 = Math.max(0, Math.floor(Math.min(...xs)));
    const x1 = Math.min(W - 1, Math.ceil(Math.max(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys)));
    const y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
    const dark = inverted ? WHITE : BLACK;
    const light = inverted ? BLACK : WHITE;
    for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
            const X = px + 0.5;
            const Y = py + 0.5;
            const w = inv[6] * X + inv[7] * Y + inv[8];
            const u = (inv[0] * X + inv[1] * Y + inv[2]) / w;
            const v = (inv[3] * X + inv[4] * Y + inv[5]) / w;
            if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
            const mx = Math.floor(u * n) - 4;
            const my = Math.floor(v * n) - 4;
            const on = mx >= 0 && my >= 0 && mx < modules.size && my < modules.size
                && modules.data[my * modules.size + mx];
            y[py * W + px] = on ? dark : light;
        }
    }
}

/** An upright square of side `side` centred on (cx, cy), optionally rotated by `deg`. */
function square(cx, cy, side, deg = 0) {
    const r = (deg * Math.PI) / 180;
    const h = side / 2;
    return [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, y]) => [
        cx + x * Math.cos(r) - y * Math.sin(r),
        cy + x * Math.sin(r) + y * Math.cos(r),
    ]);
}

function boxBlur(y, radius) {
    const tmp = new Uint8Array(y.length);
    const span = radius * 2 + 1;
    for (let row = 0; row < H; row++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += y[row * W + Math.min(W - 1, Math.max(0, k))];
        for (let x = 0; x < W; x++) {
            tmp[row * W + x] = sum / span;
            const add = Math.min(W - 1, x + radius + 1);
            const drop = Math.max(0, x - radius);
            sum += y[row * W + add] - y[row * W + drop];
        }
    }
    for (let x = 0; x < W; x++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += tmp[Math.min(H - 1, Math.max(0, k)) * W + x];
        for (let row = 0; row < H; row++) {
            y[row * W + x] = sum / span;
            const add = Math.min(H - 1, row + radius + 1);
            const drop = Math.max(0, row - radius);
            sum += tmp[add * W + x] - tmp[drop * W + x];
        }
    }
}

/** A plain, slightly textured background, like a table or a coat. */
function background(y, random) {
    for (let i = 0; i < y.length; i++) {
        const x = i % W;
        const row = (i / W) | 0;
        y[i] = 110 + 18 * Math.sin(x / 37) * Math.cos(row / 53) + random() * 6;
    }
}

const code = (text) => QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;
const CX = W / 2;
const CY = H / 2;

/** Each scene: a name, its payloads and how frame f is drawn. */
const SCENES = [
    { name: 'still', payloads: ['https://example.com/t/still-0001'], draw: (y, f, m) => drawCode(y, m[0], square(CX, CY, 320), false) },
    {
        name: 'moving',
        payloads: ['https://example.com/t/moving-0002'],
        draw: (y, f, m) => drawCode(y, m[0], square(CX + 150 * Math.sin((2 * Math.PI * f) / FRAMES), CY + 30 * Math.cos((2 * Math.PI * f) / FRAMES), 300, 6 * Math.sin((2 * Math.PI * f) / FRAMES)), false),
    },
    { name: 'small', payloads: ['https://example.com/t/small-0003'], draw: (y, f, m) => drawCode(y, m[0], square(CX, CY, 120), false) },
    {
        name: 'angle',
        payloads: ['https://example.com/t/angle-0004'],
        // tilted away (perspective) and turned 20 degrees
        draw: (y, f, m) => {
            const q = square(CX, CY, 340, 20);
            const shrink = (p, k) => [CX + (p[0] - CX) * k, CY + (p[1] - CY) * k];
            drawCode(y, m[0], [shrink(q[0], 0.78), shrink(q[1], 0.78), q[2], q[3]], false);
        },
    },
    { name: 'blurry', payloads: ['https://example.com/t/blurry-0005'], draw: (y, f, m) => drawCode(y, m[0], square(CX, CY, 300), false), blur: 3 },
    { name: 'dim', payloads: ['https://example.com/t/dim-0006'], draw: (y, f, m) => drawCode(y, m[0], square(CX, CY, 300), false), dim: true },
    { name: 'inverted', payloads: ['https://example.com/t/inverted-0007'], draw: (y, f, m) => drawCode(y, m[0], square(CX, CY, 300), true) },
    {
        name: 'damaged',
        payloads: ['https://example.com/t/damaged-0008'],
        // a dark smudge over the data area, away from the finder patterns;
        // its size (share of the code's width) is set by calibrate-damage.mjs:
        // the largest one ZXing-C++ still reads
        draw: (y, f, m) => {
            drawCode(y, m[0], square(CX, CY, 300), false);
            const side = 300 * DAMAGE_SHARE;
            for (let py = CY + 10; py < CY + 10 + side; py++) {
                for (let px = CX - side / 2; px < CX + side / 2; px++) y[Math.round(py) * W + Math.round(px)] = 60;
            }
        },
    },
    {
        name: 'offcenter',
        payloads: ['https://example.com/t/offcenter-0011'],
        // fully in the picture, but in its right quarter, outside a centred read area
        draw: (y, f, m) => drawCode(y, m[0], square(CX + 380, CY, 260), false),
    },
    {
        name: 'two',
        payloads: ['https://example.com/t/two-left-0009', 'https://example.com/t/two-right-0010'],
        draw: (y, f, m) => {
            drawCode(y, m[0], square(CX - 190, CY, 260), false);
            drawCode(y, m[1], square(CX + 190, CY, 260), false);
        },
    },
];

mkdirSync(OUT, { recursive: true });
const header = `YUV4MPEG2 W${W} H${H} F${FPS}:1 Ip A1:1 C420jpeg\n`;
const chroma = new Uint8Array((W / 2) * (H / 2) * 2).fill(128);
const manifestFile = new URL('scenes.json', OUT);
const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {};
/** The frame written by --png (a quarter into the loop, the moving code off centre). */
const PNG_FRAME = 15;

for (const scene of SCENES.filter((s) => !ONLY || ONLY.includes(s.name))) {
    const modules = scene.payloads.map(code);
    const random = rng(42);
    const file = PNG_ONLY ? null : openSync(new URL(`${scene.name}.y4m`, OUT), 'w');
    if (file !== null) writeSync(file, header);
    const y = new Uint8Array(W * H);
    for (let f = 0; f < (PNG_ONLY ? PNG_FRAME + 1 : FRAMES); f++) {
        background(y, random);
        scene.draw(y, f, modules);
        if (scene.blur) boxBlur(y, scene.blur);
        for (let i = 0; i < y.length; i++) {
            let v = y[i];
            if (scene.dim) v = BLACK + (v - BLACK) * 0.16 + gauss(random) * 3;
            else v += gauss(random) * 2; // sensor noise
            y[i] = Math.max(0, Math.min(255, v));
        }
        if (file !== null) {
            writeSync(file, 'FRAME\n');
            writeSync(file, y);
            writeSync(file, chroma);
        } else if (f === PNG_FRAME) {
            writeFileSync(new URL(`frame-${scene.name}.png`, OUT), greyPng(W, H, y));
        }
    }
    if (file !== null) closeSync(file);
    manifest[scene.name] = scene.payloads;
    console.log('wrote', scene.name);
}
if (!PNG_ONLY) writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
