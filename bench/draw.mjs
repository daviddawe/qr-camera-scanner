// Drawing for the bench's generated pictures and camera videos: QR codes in
// perspective, cards, blur, glare, light and sensor noise, on greyscale
// pictures ({ data: Uint8Array, width, height }). Deterministic: the same
// calls draw the same pixels on every machine.
import QRCode from 'qrcode';

/** Ink and paper, in video levels (16-235). */
export const BLACK = 16;
export const WHITE = 235;

/** @typedef {{ data: Uint8Array, width: number, height: number }} Picture */

/** @returns {Picture} */
export function picture(width, height) {
    return { data: new Uint8Array(width * height), width, height };
}

/** Deterministic random numbers in [0, 1). */
export function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 2 ** 32;
    };
}

/** A normally distributed number (mean 0, deviation 1). */
export function gauss(random) {
    return Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());
}

/** The modules of a QR code (error correction M, the common default). */
export function qrModules(text) {
    return QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;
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
 * Calls paint(u, v, index) for every pixel inside quad, with (u, v) in [0, 1)
 * the position inside it (perspective-correct).
 */
function eachPixelIn(pic, quad, paint) {
    const inv = invert3(homography(quad));
    const xs = quad.map((p) => p[0]);
    const ys = quad.map((p) => p[1]);
    const x0 = Math.max(0, Math.floor(Math.min(...xs)));
    const x1 = Math.min(pic.width - 1, Math.ceil(Math.max(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys)));
    const y1 = Math.min(pic.height - 1, Math.ceil(Math.max(...ys)));
    for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
            const X = px + 0.5;
            const Y = py + 0.5;
            const w = inv[6] * X + inv[7] * Y + inv[8];
            const u = (inv[0] * X + inv[1] * Y + inv[2]) / w;
            const v = (inv[3] * X + inv[4] * Y + inv[5]) / w;
            if (u >= 0 && u < 1 && v >= 0 && v < 1) paint(u, v, py * pic.width + px);
        }
    }
}

/**
 * Draws a QR code into quad.
 *
 * @param {Picture} pic
 * @param {{ size: number, data: Uint8Array }} modules from qrModules()
 * @param {number[][]} quad where the code and its light margin land
 * @param {{ inverted?: boolean, margin?: number }} [options] inverted: light
 *   modules on dark; margin: light modules around the code (4 is the standard)
 */
export function drawCode(pic, modules, quad, { inverted = false, margin = 4 } = {}) {
    const n = modules.size + 2 * margin;
    const dark = inverted ? WHITE : BLACK;
    const light = inverted ? BLACK : WHITE;
    eachPixelIn(pic, quad, (u, v, i) => {
        const mx = Math.floor(u * n) - margin;
        const my = Math.floor(v * n) - margin;
        const on = mx >= 0 && my >= 0 && mx < modules.size && my < modules.size && modules.data[my * modules.size + mx];
        pic.data[i] = on ? dark : light;
    });
}

/** Fills quad with one grey level (a card, a smudge). */
export function fillQuad(pic, quad, value) {
    eachPixelIn(pic, quad, (u, v, i) => {
        pic.data[i] = value;
    });
}

/** A square of side `side` centred on (cx, cy), turned by `deg`. */
export function square(cx, cy, side, deg = 0) {
    return rectangle(cx, cy, side, side, deg);
}

/** A rectangle centred on (cx, cy), turned by `deg`. */
export function rectangle(cx, cy, width, height, deg = 0) {
    const r = (deg * Math.PI) / 180;
    const w = width / 2;
    const h = height / 2;
    return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => [
        cx + x * Math.cos(r) - y * Math.sin(r),
        cy + x * Math.sin(r) + y * Math.cos(r),
    ]);
}

/** quad tilted away at its top edge (perspective): the top shrinks to `share` of its width. */
export function tilted(quad, share) {
    const cx = quad.reduce((s, p) => s + p[0], 0) / 4;
    const cy = quad.reduce((s, p) => s + p[1], 0) / 4;
    const toward = (p, k) => [cx + (p[0] - cx) * k, cy + (p[1] - cy) * k];
    return [toward(quad[0], share), toward(quad[1], share), quad[2], quad[3]];
}

/** A plain, slightly textured background, like a table or a coat. */
export function background(pic, random, base = 110) {
    const { data, width } = pic;
    for (let i = 0; i < data.length; i++) {
        const x = i % width;
        const row = (i / width) | 0;
        data[i] = base + 18 * Math.sin(x / 37) * Math.cos(row / 53) + random() * 6;
    }
}

/** Out of focus: a box blur of the given radius (run twice, it looks like a lens blur). */
export function boxBlur(pic, radius) {
    const { data, width: W, height: H } = pic;
    const tmp = new Uint8Array(data.length);
    const span = radius * 2 + 1;
    for (let row = 0; row < H; row++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += data[row * W + Math.min(W - 1, Math.max(0, k))];
        for (let x = 0; x < W; x++) {
            tmp[row * W + x] = sum / span;
            sum += data[row * W + Math.min(W - 1, x + radius + 1)] - data[row * W + Math.max(0, x - radius)];
        }
    }
    for (let x = 0; x < W; x++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += tmp[Math.min(H - 1, Math.max(0, k)) * W + x];
        for (let row = 0; row < H; row++) {
            data[row * W + x] = sum / span;
            sum += tmp[Math.min(H - 1, row + radius + 1) * W + x] - tmp[Math.max(0, row - radius) * W + x];
        }
    }
}

/** A shaky hand: every pixel averaged along a line of `length` pixels at `deg`. */
export function motionBlur(pic, length, deg) {
    const { data, width: W, height: H } = pic;
    const source = data.slice();
    const dx = Math.cos((deg * Math.PI) / 180);
    const dy = Math.sin((deg * Math.PI) / 180);
    const steps = Math.max(1, Math.round(length));
    const offsets = [];
    for (let s = 0; s < steps; s++) {
        const t = s - (steps - 1) / 2;
        offsets.push([Math.round(t * dx), Math.round(t * dy)]);
    }
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            let sum = 0;
            for (const [ox, oy] of offsets) {
                const sx = Math.min(W - 1, Math.max(0, x + ox));
                const sy = Math.min(H - 1, Math.max(0, y + oy));
                sum += source[sy * W + sx];
            }
            data[y * W + x] = sum / steps;
        }
    }
}

/** A lamp reflected on a glossy surface: brightens towards white around (cx, cy). */
export function glare(pic, cx, cy, radius, strength) {
    const { data, width } = pic;
    const r2 = radius * radius;
    for (let y = Math.max(0, Math.floor(cy - radius)); y < Math.min(pic.height, cy + radius); y++) {
        for (let x = Math.max(0, Math.floor(cx - radius)); x < Math.min(width, cx + radius); x++) {
            const d2 = (x - cx) ** 2 + (y - cy) ** 2;
            if (d2 >= r2) continue;
            const k = strength * (1 - d2 / r2);
            const i = y * width + x;
            data[i] = data[i] + (255 - data[i]) * k;
        }
    }
}

/** Light and sensor noise: v -> BLACK + (v - BLACK) * gain, plus noise of the given deviation. */
export function exposure(pic, random, { gain = 1, noise = 2 } = {}) {
    const { data } = pic;
    for (let i = 0; i < data.length; i++) {
        data[i] = Math.max(0, Math.min(255, BLACK + (data[i] - BLACK) * gain + gauss(random) * noise));
    }
}

/** The picture turned a quarter clockwise (`quarters` = 1), half (2) or three quarters (3). */
export function turned(pic, quarters) {
    const q = ((quarters % 4) + 4) % 4;
    if (q === 0) return pic;
    const { width: W, height: H, data } = pic;
    const out = picture(q === 2 ? W : H, q === 2 ? H : W);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            let nx;
            let ny;
            if (q === 1) { nx = H - 1 - y; ny = x; } else if (q === 2) { nx = W - 1 - x; ny = H - 1 - y; } else { nx = y; ny = W - 1 - x; }
            out.data[ny * out.width + nx] = data[y * W + x];
        }
    }
    return out;
}
