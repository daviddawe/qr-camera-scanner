import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advancedConstraints, cameraChoice, facingModeOf, hasTorch, videoConstraintsFor, zoomRangeOf } from '../src/camera.js';

/**
 * A stand-in MediaStreamTrack.
 *
 * @param {{ capabilities?: object, settings?: object, label?: string }} [spec]
 */
function track({ capabilities = {}, settings = {}, label = '' } = {}) {
    return { label, getCapabilities: () => capabilities, getSettings: () => settings };
}

test('cameraChoice: facing modes and device ids', () => {
    assert.deepEqual(cameraChoice('environment'), { facingMode: 'environment' });
    assert.deepEqual(cameraChoice('user'), { facingMode: 'user' });
    assert.deepEqual(cameraChoice('abc123'), { deviceId: 'abc123' });
});

test('videoConstraintsFor: ideal size and facing, exact device, extras merged last', () => {
    const size = { width: 1280, height: 720 };
    assert.deepEqual(videoConstraintsFor(cameraChoice('user'), size), {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        facingMode: { ideal: 'user' },
    });
    assert.deepEqual(videoConstraintsFor(cameraChoice('dev1'), size).deviceId, { exact: 'dev1' });
    const extra = videoConstraintsFor(cameraChoice('environment'), { ...size, videoConstraints: { frameRate: { ideal: 30 }, width: { ideal: 640 } } });
    assert.deepEqual(extra.frameRate, { ideal: 30 });
    assert.deepEqual(extra.width, { ideal: 640 });
});

test('hasTorch: by capability or by setting', () => {
    assert.equal(hasTorch(null), false);
    assert.equal(hasTorch(track()), false);
    assert.equal(hasTorch(track({ capabilities: { torch: true } })), true);
    assert.equal(hasTorch(track({ settings: { torch: false } })), true);
});

test('zoomRangeOf', () => {
    assert.equal(zoomRangeOf(track()), null);
    assert.deepEqual(zoomRangeOf(track({ capabilities: { zoom: { min: 1, max: 5, step: 0.1 } } })), { min: 1, max: 5, step: 0.1 });
});

test('facingModeOf: reported, then label, then requested', () => {
    assert.equal(facingModeOf(track({ settings: { facingMode: 'user' } }), cameraChoice('environment')), 'user');
    assert.equal(facingModeOf(track({ label: 'Front Camera' }), cameraChoice('environment')), 'user');
    assert.equal(facingModeOf(track({ label: 'camera2 0' }), cameraChoice('environment')), 'environment');
    assert.equal(facingModeOf(track({ label: 'camera2 1, facing front' }), cameraChoice('environment')), 'user');
    assert.equal(facingModeOf(track({ label: 'FaceTime HD Camera' }), cameraChoice('environment')), 'user');
    assert.equal(facingModeOf(track({ label: 'cam_front' }), cameraChoice('environment')), 'user');
    assert.equal(facingModeOf(track({ label: 'InternalFrontCamera' }), cameraChoice('environment')), 'user');
    assert.equal(facingModeOf(track({ label: 'Surface Camera Rear' }), cameraChoice('environment')), 'environment', 'no "face" in "Surface"');
    assert.equal(facingModeOf(track(), cameraChoice('dev1')), null);
});

test('advancedConstraints: one set per supported setting', () => {
    const sets = advancedConstraints({
        capabilities: { exposureMode: ['manual', 'continuous'], focusMode: ['continuous'], zoom: { min: 1, max: 4 } },
        supported: { pointsOfInterest: true },
        meter: true,
        pointOfInterest: { x: 0.5, y: 0.4 },
        zoom: 2,
        torchAvailable: true,
        torch: false,
    });
    assert.deepEqual(sets, [
        { exposureMode: 'continuous' },
        { focusMode: 'continuous' },
        { pointsOfInterest: [{ x: 0.5, y: 0.4 }] },
        { zoom: 2 },
        { torch: false },
    ]);
});

test('advancedConstraints: nothing the camera cannot do', () => {
    const sets = advancedConstraints({
        capabilities: {},
        supported: {},
        meter: true,
        pointOfInterest: { x: 0.5, y: 0.5 },
        zoom: 2,
        torchAvailable: false,
        torch: true,
    });
    assert.deepEqual(sets, []);
});

test('advancedConstraints: a zoom outside this camera\'s range is brought into it', () => {
    const zoomed = (zoom) => advancedConstraints({
        capabilities: { zoom: { min: 1, max: 4 } }, supported: {}, meter: false, pointOfInterest: null, zoom, torchAvailable: false, torch: false,
    });
    assert.deepEqual(zoomed(9), [{ zoom: 4 }]);
    assert.deepEqual(zoomed(0.5), [{ zoom: 1 }]);
    assert.deepEqual(zoomed(2), [{ zoom: 2 }]);
});
