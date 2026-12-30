import assert from 'node:assert/strict';
import { test } from 'node:test';
import { centerRegion, contentBox, frameRegion } from '../src/region.js';

const LANDSCAPE = { width: 1280, height: 720 };
const PORTRAIT_BOX = { left: 0, top: 0, width: 360, height: 640 };

test('centerRegion is the middle square of two thirds of the short side', () => {
    assert.deepEqual(centerRegion(1280, 720), { x: 400, y: 120, width: 480, height: 480 });
});

test('cover: a portrait box over a landscape picture crops the sides', () => {
    // Scale 640/720; the picture is shown 1138 wide, 389 cropped on each side.
    const region = frameRegion(LANDSCAPE, PORTRAIT_BOX, { left: 80, top: 220, width: 200, height: 200 });
    assert.deepEqual(region, { x: 528, y: 248, width: 225, height: 225 });
});

test('cover is the default fit', () => {
    const frame = { left: 80, top: 220, width: 200, height: 200 };
    assert.deepEqual(frameRegion(LANDSCAPE, PORTRAIT_BOX, frame), frameRegion(LANDSCAPE, PORTRAIT_BOX, frame, false, 'cover'));
});

test('contain: a letterboxed picture, the frame over its middle', () => {
    // Scale 360/1280; the picture is shown 360x202.5, centred vertically at y 218.75.
    const region = frameRegion(LANDSCAPE, PORTRAIT_BOX, { left: 130, top: 270, width: 100, height: 100 }, false, 'contain');
    assert.deepEqual(region, { x: 462, y: 182, width: 356, height: 356 });
});

test('contain: a frame over the letterbox bars reads nothing', () => {
    assert.equal(frameRegion(LANDSCAPE, PORTRAIT_BOX, { left: 0, top: 0, width: 100, height: 100 }, false, 'contain'), null);
});

test('fill: each axis scales on its own', () => {
    const region = frameRegion(LANDSCAPE, PORTRAIT_BOX, { left: 0, top: 0, width: 180, height: 320 }, false, 'fill');
    assert.deepEqual(region, { x: 0, y: 0, width: 640, height: 360 });
});

test('the frame box offset by the video box position', () => {
    const a = frameRegion(LANDSCAPE, PORTRAIT_BOX, { left: 80, top: 220, width: 200, height: 200 });
    const b = frameRegion(LANDSCAPE, { left: 10, top: 50, width: 360, height: 640 }, { left: 90, top: 270, width: 200, height: 200 });
    assert.deepEqual(a, b);
});

test('mirrored reads the opposite side of the picture', () => {
    const leftFrame = { left: 0, top: 220, width: 100, height: 100 };
    const plain = frameRegion(LANDSCAPE, PORTRAIT_BOX, leftFrame);
    const mirrored = frameRegion(LANDSCAPE, PORTRAIT_BOX, leftFrame, true);
    assert.equal(mirrored.y, plain.y);
    // Rounding may differ by a pixel between the two sides.
    assert.ok(Math.abs(mirrored.width - plain.width) <= 1);
    assert.ok(Math.abs(mirrored.x - (1280 - plain.x - plain.width)) <= 1);
    assert.ok(mirrored.x > 640, 'the screen-left frame reads the picture-right half');
});

test('a frame past the picture edge is clipped', () => {
    const region = frameRegion({ width: 640, height: 480 }, { left: 0, top: 0, width: 640, height: 480 }, { left: 600, top: -20, width: 100, height: 100 });
    assert.deepEqual(region, { x: 600, y: 0, width: 40, height: 80 });
});

test('nothing laid out gives null', () => {
    assert.equal(frameRegion(LANDSCAPE, { left: 0, top: 0, width: 0, height: 0 }, { left: 0, top: 0, width: 10, height: 10 }), null);
    assert.equal(frameRegion({ width: 0, height: 0 }, PORTRAIT_BOX, { left: 0, top: 0, width: 10, height: 10 }), null);
});

test('contentBox: border and padding on every side are left out', () => {
    const style = {
        borderLeftWidth: '1px', borderTopWidth: '2px', borderRightWidth: '3px', borderBottomWidth: '4px',
        paddingLeft: '10px', paddingTop: '20px', paddingRight: '30px', paddingBottom: '40px',
    };
    const box = { left: 100, top: 200, width: 344, height: 266 };
    const layout = { width: 344, height: 266 };
    assert.deepEqual(contentBox(box, style, layout, false), { left: 111, top: 222, width: 300, height: 200 });
    assert.deepEqual(contentBox(box, style, layout, true), { left: 133, top: 222, width: 300, height: 200 });
});
