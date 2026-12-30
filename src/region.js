/**
 * Scan regions: the part of the camera picture that is read, in camera pixels.
 *
 * @module qr-camera-scanner/region
 *
 * @typedef {{ x: number, y: number, width: number, height: number }} Region
 * @typedef {{ left: number, top: number, width: number, height: number }} Box
 * @typedef {'cover' | 'contain' | 'fill' | 'none' | 'scale-down'} ObjectFit
 */

/**
 * The middle square of the picture, `share` of its shorter side.
 *
 * @param {number} width camera picture width
 * @param {number} height camera picture height
 * @param {number} [share]
 * @returns {Region}
 */
export function centerRegion(width, height, share = 2 / 3) {
    const side = Math.round(share * Math.min(width, height));
    return {
        x: Math.round((width - side) / 2),
        y: Math.round((height - side) / 2),
        width: side,
        height: side,
    };
}

/**
 * How the picture is scaled into the video box for a CSS object-fit value
 * (object-position: center).
 *
 * @returns {{ scaleX: number, scaleY: number }}
 */
function fitScale(picture, videoBox, fit) {
    const sx = videoBox.width / picture.width;
    const sy = videoBox.height / picture.height;
    switch (fit) {
        case 'fill':
            return { scaleX: sx, scaleY: sy };
        case 'contain':
            return { scaleX: Math.min(sx, sy), scaleY: Math.min(sx, sy) };
        case 'none':
            return { scaleX: 1, scaleY: 1 };
        case 'scale-down': {
            const s = Math.min(1, sx, sy);
            return { scaleX: s, scaleY: s };
        }
        default: // cover
            return { scaleX: Math.max(sx, sy), scaleY: Math.max(sx, sy) };
    }
}

/**
 * Where a video element shows its picture: its box on screen without border
 * and padding.
 *
 * @param {Box} box the element's getBoundingClientRect()
 * @param {Record<string, any>} style its computed style
 * @param {{ width: number, height: number }} layout its offsetWidth and
 *   offsetHeight: a CSS transform can show it at another size, and its border
 *   and padding with it
 * @param {boolean} mirrored flipped by the scanner: its left border and
 *   padding are on the right of the screen
 * @returns {Box}
 */
export function contentBox(box, style, layout, mirrored) {
    const edge = (side, shown) => shown * ((parseFloat(style[`border${side}Width`]) || 0) + (parseFloat(style[`padding${side}`]) || 0));
    const scaleX = layout.width ? box.width / layout.width : 1;
    const scaleY = layout.height ? box.height / layout.height : 1;
    const left = edge('Left', scaleX);
    const right = edge('Right', scaleX);
    const top = edge('Top', scaleY);
    return {
        left: box.left + (mirrored ? right : left),
        top: box.top + top,
        width: box.width - left - right,
        height: box.height - top - edge('Bottom', scaleY),
    };
}

/**
 * The camera pixels under `frameBox` (an element drawn over the video). The
 * video's object-fit decides how the picture sits in its box (cover crops the
 * overflow evenly, contain letterboxes, ...); object-position is assumed
 * centered. A mirrored video (the front camera) shows the picture's right
 * side on the screen's left.
 *
 * Returns null when either box has no size (not laid out, hidden) or the
 * frame lies outside the picture.
 *
 * @param {{ width: number, height: number }} picture camera picture size
 * @param {Box} videoBox the video element on screen, without border and padding
 * @param {Box} frameBox the frame on screen
 * @param {boolean} [mirrored]
 * @param {ObjectFit} [fit] the video's CSS object-fit (default cover)
 * @returns {Region | null}
 */
export function frameRegion(picture, videoBox, frameBox, mirrored = false, fit = 'cover') {
    const { width, height } = picture;
    if (!width || !height || !videoBox.width || !videoBox.height || !frameBox.width || !frameBox.height) {
        return null;
    }

    const { scaleX, scaleY } = fitScale(picture, videoBox, fit);
    // Where the picture's top-left corner sits relative to the video box
    // (negative when cropped, positive when letterboxed).
    const offsetX = (videoBox.width - width * scaleX) / 2;
    const offsetY = (videoBox.height - height * scaleY) / 2;
    const w = frameBox.width / scaleX;
    const h = frameBox.height / scaleY;
    let x = (frameBox.left - videoBox.left - offsetX) / scaleX;
    const y = (frameBox.top - videoBox.top - offsetY) / scaleY;
    if (mirrored) {
        x = width - x - w;
    }

    // Clip to the picture: a frame reaching past the picture's edge reads
    // only what the camera has.
    const left = Math.max(0, Math.round(x));
    const top = Math.max(0, Math.round(y));
    const right = Math.min(width, Math.round(x + w));
    const bottom = Math.min(height, Math.round(y + h));
    if (right <= left || bottom <= top) {
        return null;
    }
    return { x: left, y: top, width: right - left, height: bottom - top };
}
