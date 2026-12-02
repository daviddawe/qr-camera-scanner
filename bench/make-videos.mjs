// Writes the benchmark's fake-camera videos (Y4M, 1280x720, 30 fps, 2 s loop)
// into videos/, one per scene. Chrome plays them as the camera with
// --use-file-for-fake-video-capture, so every library sees the same frames.
// The payload of each scene is in scenes.json, written next to them.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { background, boxBlur, drawCode, exposure, picture, qrModules, rng, square, tilted } from './draw.mjs';
import { greyPng } from './png.mjs';

const W = 1280;
const H = 720;
const FPS = 30;
const FRAMES = 60; // a 2 s loop, seamless for the moving scene
const OUT = new URL('./videos/', import.meta.url);
/** The damaged scene's smudge, as a share of the code's width (see calibrate-damage.mjs). */
const DAMAGE_SHARE = Number(process.env.DAMAGE_SHARE || 0.2);
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
/** --only=a,b: just these scenes. --png: one frame per scene as videos/frame-<scene>.png, no video. */
const ONLY = args.only ? args.only.split(',') : null;
const PNG_ONLY = 'png' in args;

const CX = W / 2;
const CY = H / 2;
const loop = (f) => (2 * Math.PI * f) / FRAMES;

/** Each scene: a name, its payloads and how frame f is drawn. */
const SCENES = [
    { name: 'still', payloads: ['https://example.com/t/still-0001'], draw: (p, f, m) => drawCode(p, m[0], square(CX, CY, 320)) },
    {
        name: 'moving',
        payloads: ['https://example.com/t/moving-0002'],
        draw: (p, f, m) => drawCode(p, m[0], square(CX + 150 * Math.sin(loop(f)), CY + 30 * Math.cos(loop(f)), 300, 6 * Math.sin(loop(f)))),
    },
    { name: 'small', payloads: ['https://example.com/t/small-0003'], draw: (p, f, m) => drawCode(p, m[0], square(CX, CY, 120)) },
    {
        name: 'angle',
        payloads: ['https://example.com/t/angle-0004'],
        // tilted away (perspective) and turned 20 degrees
        draw: (p, f, m) => drawCode(p, m[0], tilted(square(CX, CY, 340, 20), 0.78)),
    },
    { name: 'blurry', payloads: ['https://example.com/t/blurry-0005'], draw: (p, f, m) => drawCode(p, m[0], square(CX, CY, 300)), blur: 3 },
    { name: 'dim', payloads: ['https://example.com/t/dim-0006'], draw: (p, f, m) => drawCode(p, m[0], square(CX, CY, 300)), dim: true },
    { name: 'inverted', payloads: ['https://example.com/t/inverted-0007'], draw: (p, f, m) => drawCode(p, m[0], square(CX, CY, 300), { inverted: true }) },
    {
        name: 'damaged',
        payloads: ['https://example.com/t/damaged-0008'],
        // a dark smudge over the data area, away from the finder patterns;
        // its size (share of the code's width) is set by calibrate-damage.mjs:
        // the largest one ZXing-C++ still reads
        draw: (p, f, m) => {
            drawCode(p, m[0], square(CX, CY, 300));
            const side = 300 * DAMAGE_SHARE;
            for (let py = CY + 10; py < CY + 10 + side; py++) {
                for (let px = CX - side / 2; px < CX + side / 2; px++) p.data[Math.round(py) * W + Math.round(px)] = 60;
            }
        },
    },
    {
        name: 'offcenter',
        payloads: ['https://example.com/t/offcenter-0011'],
        // fully in the picture, but in its right quarter, outside a centred read area
        draw: (p, f, m) => drawCode(p, m[0], square(CX + 380, CY, 260)),
    },
    {
        name: 'two',
        payloads: ['https://example.com/t/two-left-0009', 'https://example.com/t/two-right-0010'],
        draw: (p, f, m) => {
            drawCode(p, m[0], square(CX - 190, CY, 260));
            drawCode(p, m[1], square(CX + 190, CY, 260));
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
    const modules = scene.payloads.map(qrModules);
    const random = rng(42);
    const file = PNG_ONLY ? null : openSync(new URL(`${scene.name}.y4m`, OUT), 'w');
    if (file !== null) writeSync(file, header);
    const frame = picture(W, H);
    for (let f = 0; f < (PNG_ONLY ? PNG_FRAME + 1 : FRAMES); f++) {
        background(frame, random);
        scene.draw(frame, f, modules);
        if (scene.blur) boxBlur(frame, scene.blur);
        exposure(frame, random, scene.dim ? { gain: 0.16, noise: 3 } : { noise: 2 });
        if (file !== null) {
            writeSync(file, 'FRAME\n');
            writeSync(file, frame.data);
            writeSync(file, chroma);
        } else if (f === PNG_FRAME) {
            writeFileSync(new URL(`frame-${scene.name}.png`, OUT), greyPng(W, H, frame.data));
        }
    }
    if (file !== null) closeSync(file);
    manifest[scene.name] = scene.payloads;
    console.log('wrote', scene.name);
}
if (!PNG_ONLY) writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
