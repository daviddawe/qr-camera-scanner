// A minimal greyscale PNG encoder, for looking at generated frames and
// feeding them to a decoder. No dependencies.
import { deflateSync } from 'node:zlib';

function crc32(buf) {
    let c = ~0;
    for (const byte of buf) {
        c ^= byte;
        for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return ~c >>> 0;
}

function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
}

/**
 * @param {number} width
 * @param {number} height
 * @param {Uint8Array} grey one byte per pixel, row by row
 * @returns {Buffer} the PNG file
 */
export function greyPng(width, height, grey) {
    const raw = Buffer.alloc((width + 1) * height);
    for (let r = 0; r < height; r++) {
        raw[r * (width + 1)] = 0; // filter: none
        Buffer.from(grey.buffer, grey.byteOffset + r * width, width).copy(raw, r * (width + 1) + 1);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 0; // greyscale
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', ihdr),
        chunk('IDAT', deflateSync(raw)),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}
