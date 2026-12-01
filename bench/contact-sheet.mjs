// Writes videos/contact-sheet.png: frame 15 of every scene, quarter size, to
// check the generated videos by eye.
import { openSync, readSync, closeSync, writeFileSync, readFileSync } from 'node:fs';
import { greyPng } from './png.mjs';

const W = 1280;
const H = 720;
const FRAME = 15;
const SCALE = 4;
const COLS = 3;
const dir = new URL('./videos/', import.meta.url);
const scenes = Object.keys(JSON.parse(readFileSync(new URL('scenes.json', dir), 'utf8')));

const cw = W / SCALE;
const ch = H / SCALE;
const rows = Math.ceil(scenes.length / COLS);
const sheet = new Uint8Array(cw * COLS * ch * rows);
const frameBytes = 6 + W * H * 1.5;

scenes.forEach((name, index) => {
    const fd = openSync(new URL(`${name}.y4m`, dir), 'r');
    const head = Buffer.alloc(200);
    readSync(fd, head, 0, 200, 0);
    const headerLength = head.indexOf(10) + 1;
    const y = Buffer.alloc(W * H);
    readSync(fd, y, 0, W * H, headerLength + FRAME * frameBytes + 6);
    closeSync(fd);
    const ox = (index % COLS) * cw;
    const oy = Math.floor(index / COLS) * ch;
    for (let r = 0; r < ch; r++) {
        for (let c = 0; c < cw; c++) sheet[(oy + r) * cw * COLS + ox + c] = y[r * SCALE * W + c * SCALE];
    }
});

writeFileSync(new URL('contact-sheet.png', dir), greyPng(cw * COLS, ch * rows, sheet));
console.log('scenes:', scenes.join(', '));
