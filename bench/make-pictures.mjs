// Writes the bench's still "photos" into pictures/: a QR code in the
// situations real photos bring (a ticket in dim light, a shaky hand, wrong
// focus, far away, darkness, glare, a phone in dark mode, turned, damaged,
// two codes, a 48-megapixel photo). Each has a known code, in
// pictures/pictures.json; overview.png shows them all small.
// Deterministic: every machine draws the same pixels.
//
//   node make-pictures.mjs [--only=ticket-dim,glare]
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import {
    BLACK, WHITE, background, boxBlur, drawCode, exposure, fillQuad, glare, motionBlur, picture, qrModules, rectangle, rng, square, tilted, turned,
} from './draw.mjs';
import { greyPng } from './png.mjs';

const OUT = new URL('./pictures/', import.meta.url);
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const ONLY = args.only ? args.only.split(',') : null;

/** A phone photo in portrait: 12 megapixels. */
const PHOTO = { width: 3024, height: 4032 };
const CARD = 34;

/**
 * A common printed ticket: a dark card, the code light with a margin of
 * only one module, turned and tilted, on a table.
 */
function ticket(pic, modules) {
    const cx = pic.width * 0.45;
    const cy = pic.height * 0.42;
    fillQuad(pic, tilted(rectangle(cx, cy, 1300, 2400, 28), 0.9), CARD);
    drawCode(pic, modules, tilted(square(cx + 80, cy + 260, 640, 28), 0.9), { margin: 1 });
}

/** The ticket photo, then `finish` (blur, glare, light). */
function ticketPhoto(finish) {
    return (random, modules) => {
        const pic = picture(PHOTO.width, PHOTO.height);
        background(pic, random, 150);
        ticket(pic, modules[0]);
        return finish(pic, random) || pic;
    };
}

/** Dim room light, as indoors at an evening event. */
const dim = (pic, random) => exposure(pic, random, { gain: 0.55, noise: 3 });

const PICTURES = [
    { name: 'ticket-dim', about: 'printed ticket, dim room, turned and tilted', draw: ticketPhoto(dim) },
    {
        name: 'shake-light', about: 'the same, a slightly shaky hand (10 px)',
        draw: ticketPhoto((pic, random) => { motionBlur(pic, 10, 30); dim(pic, random); }),
    },
    {
        name: 'shake-heavy', about: 'the same, a shaky hand (30 px)',
        draw: ticketPhoto((pic, random) => { motionBlur(pic, 30, 30); dim(pic, random); }),
    },
    {
        name: 'shake-extreme', about: 'the same, a very shaky hand (45 px): more than any decoder here reads, like real blurred photos',
        draw: ticketPhoto((pic, random) => { motionBlur(pic, 45, 30); dim(pic, random); }),
    },
    {
        name: 'out-of-focus', about: 'the same, focused on the table',
        draw: ticketPhoto((pic, random) => { boxBlur(pic, 5); boxBlur(pic, 5); dim(pic, random); }),
    },
    {
        name: 'very-dark', about: 'the same, a dark venue: little light, much noise',
        draw: ticketPhoto((pic, random) => exposure(pic, random, { gain: 0.18, noise: 6 })),
    },
    {
        name: 'glare', about: 'the same, a lamp reflected over part of the code',
        draw: ticketPhoto((pic, random) => { glare(pic, PHOTO.width * 0.47, PHOTO.height * 0.47, 330, 0.85); dim(pic, random); }),
    },
    {
        name: 'sideways', about: 'the same, the picture turned a quarter (its pixels; no EXIF rotation note)',
        draw: ticketPhoto((pic, random) => { dim(pic, random); return turned(pic, 1); }),
    },
    {
        name: 'upside-down', about: 'the same, the picture upside down (its pixels; no EXIF rotation note)',
        draw: ticketPhoto((pic, random) => { dim(pic, random); return turned(pic, 2); }),
    },
    {
        name: 'far-away', about: 'a small code in a big photo (200 px)',
        draw: (random, modules) => {
            const pic = picture(PHOTO.width, PHOTO.height);
            background(pic, random, 150);
            drawCode(pic, modules[0], square(1900, 1300, 200, -8));
            exposure(pic, random, { gain: 0.8, noise: 2 });
            return pic;
        },
    },
    {
        name: 'phone-dark-mode', about: 'a ticket on a phone screen in dark mode: light code on dark',
        draw: (random, modules) => {
            const pic = picture(PHOTO.width, PHOTO.height);
            background(pic, random, 120);
            fillQuad(pic, tilted(rectangle(1512, 2016, 1500, 3000, -6), 0.95), BLACK + 4);
            drawCode(pic, modules[0], tilted(square(1512, 1900, 900, -6), 0.95), { inverted: true, margin: 2 });
            exposure(pic, random, { gain: 0.9, noise: 2 });
            return pic;
        },
    },
    {
        name: 'damaged', about: 'a printed code with a smudge over a fifth of its width',
        draw: (random, modules) => {
            const pic = picture(PHOTO.width, PHOTO.height);
            background(pic, random, 150);
            drawCode(pic, modules[0], square(1512, 2016, 900));
            fillQuad(pic, square(1512, 2016 + 30 + 90, 180), 60);
            exposure(pic, random, { gain: 0.8, noise: 2 });
            return pic;
        },
    },
    {
        name: 'two-codes', about: 'two codes side by side on one sheet',
        payloads: 2,
        draw: (random, modules) => {
            const pic = picture(PHOTO.width, PHOTO.height);
            background(pic, random, 150);
            fillQuad(pic, rectangle(1512, 2016, 2700, 1500, 3), WHITE - 10);
            drawCode(pic, modules[0], square(870, 2016, 900, 3));
            drawCode(pic, modules[1], square(2150, 2050, 900, 3));
            exposure(pic, random, { gain: 0.8, noise: 2 });
            return pic;
        },
    },
    {
        name: 'huge-48mp', about: 'a sharp 48-megapixel photo (8000 x 6000)',
        draw: (random, modules) => {
            const pic = picture(8000, 6000);
            background(pic, random, 150);
            drawCode(pic, modules[0], square(4300, 2800, 900, 12));
            exposure(pic, random, { gain: 0.85, noise: 2 });
            return pic;
        },
    },
];

/** A small copy (each output pixel the mean of a block), for the overview. */
function thumbnail(pic, width) {
    const scale = pic.width / width;
    const height = Math.round(pic.height / scale);
    const out = picture(width, height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            let sum = 0;
            let count = 0;
            for (let sy = Math.floor(y * scale); sy < Math.floor((y + 1) * scale); sy++) {
                for (let sx = Math.floor(x * scale); sx < Math.floor((x + 1) * scale); sx++) {
                    sum += pic.data[sy * pic.width + sx];
                    count++;
                }
            }
            out.data[y * width + x] = sum / count;
        }
    }
    return out;
}

mkdirSync(OUT, { recursive: true });
const manifestFile = new URL('pictures.json', OUT);
const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {};
/** Overview: thumbnail width, the gap between them, and the slot colour. */
const THUMB = 160;
const GAP = 6;
const SLOT = 225;
const thumbs = [];

/** A picture's random seed, from its name: adding pictures never changes the others. */
function seedOf(name) {
    let hash = 2166136261;
    for (const char of name) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
    return hash;
}

PICTURES.forEach((spec) => {
    if (ONLY && !ONLY.includes(spec.name)) return;
    const payloads = Array.from({ length: spec.payloads || 1 }, (_, k) => `https://example.com/p/${spec.name}${spec.payloads ? `-${k + 1}` : ''}`);
    const pic = spec.draw(rng(seedOf(spec.name)), payloads.map(qrModules));
    writeFileSync(new URL(`${spec.name}.png`, OUT), greyPng(pic.width, pic.height, pic.data));
    manifest[spec.name] = { about: spec.about, size: `${pic.width}x${pic.height}`, payloads };
    thumbs.push(thumbnail(pic, THUMB));
    console.log(`wrote ${spec.name} (${pic.width}x${pic.height})`);
});
writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));

if (!ONLY) {
    // Overview: all pictures small, left to right in rows of seven, in the
    // order above (the README numbers them so); each centred in a slot.
    const cols = 7;
    const slotHeight = Math.max(...thumbs.map((t) => t.height));
    const rows = Math.ceil(thumbs.length / cols);
    const sheet = picture(cols * THUMB + (cols + 1) * GAP, rows * slotHeight + (rows + 1) * GAP);
    sheet.data.fill(255);
    thumbs.forEach((t, i) => {
        const sx = GAP + (i % cols) * (THUMB + GAP);
        const sy = GAP + Math.floor(i / cols) * (slotHeight + GAP);
        for (let y = 0; y < slotHeight; y++) sheet.data.fill(SLOT, (sy + y) * sheet.width + sx, (sy + y) * sheet.width + sx + THUMB);
        const oy = sy + Math.floor((slotHeight - t.height) / 2);
        for (let y = 0; y < t.height; y++) sheet.data.set(t.data.subarray(y * t.width, (y + 1) * t.width), (oy + y) * sheet.width + sx);
    });
    writeFileSync(new URL('overview.png', OUT), greyPng(sheet.width, sheet.height, sheet.data));
    console.log('wrote overview.png');
}
