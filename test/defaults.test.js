import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_OPTIONS, resolveOptions, resolveScanImageOptions, SCAN_IMAGE_DEFAULTS } from '../src/defaults.js';

test('defaults fill in what is not given', () => {
    const options = resolveOptions({ camera: 'user' });
    assert.equal(options.camera, 'user');
    assert.equal(options.maxScansPerSecond, DEFAULT_OPTIONS.maxScansPerSecond);
    assert.deepEqual(options.formats, ['qr_code']);
});

test('invalid numbers fall back to their default', () => {
    const options = resolveOptions({ maxScansPerSecond: 0, repeatQuietMs: -5, darkThreshold: 300, statsWindowMs: 'x', centerRegionShare: 2 });
    assert.equal(options.maxScansPerSecond, DEFAULT_OPTIONS.maxScansPerSecond);
    assert.equal(options.repeatQuietMs, DEFAULT_OPTIONS.repeatQuietMs);
    assert.equal(options.darkThreshold, DEFAULT_OPTIONS.darkThreshold);
    assert.equal(options.statsWindowMs, DEFAULT_OPTIONS.statsWindowMs);
    assert.equal(options.centerRegionShare, DEFAULT_OPTIONS.centerRegionShare);
});

test('centerRegionShare: null (the whole picture) by default, a share when given', () => {
    assert.equal(DEFAULT_OPTIONS.centerRegionShare, null);
    assert.equal(resolveOptions().centerRegionShare, null);
    assert.equal(resolveOptions({ centerRegionShare: 0.5 }).centerRegionShare, 0.5);
    assert.equal(resolveOptions({ centerRegionShare: 0 }).centerRegionShare, null, 'out of range: the default');
});

test('the stats window is capped at a minute', () => {
    assert.equal(resolveOptions({ statsWindowMs: 60_000 }).statsWindowMs, 60_000);
    assert.equal(resolveOptions({ statsWindowMs: 86_400_000 }).statsWindowMs, DEFAULT_OPTIONS.statsWindowMs);
});

test('numeric strings are accepted', () => {
    assert.equal(resolveOptions({ maxScansPerSecond: '5' }).maxScansPerSecond, 5);
});

test('formats: a copy, never the frozen default; empty falls back to QR', () => {
    const custom = resolveOptions({ formats: ['qr_code', 'ean_13'] });
    assert.deepEqual(custom.formats, ['qr_code', 'ean_13']);
    assert.deepEqual(resolveOptions({ formats: [] }).formats, ['qr_code']);
    assert.notEqual(resolveOptions().formats, DEFAULT_OPTIONS.formats);
});

test('the defaults object cannot be changed by accident', () => {
    assert.ok(Object.isFrozen(DEFAULT_OPTIONS));
});

test('scanImage options: limits of at least 1, Infinity allowed; the decoder defaults are the scanner\'s', () => {
    const d = resolveScanImageOptions();
    assert.deepEqual([d.maxSide, d.timeoutMs], [2048, 30_000]);
    assert.deepEqual(d.formats, [...DEFAULT_OPTIONS.formats]);
    assert.equal(SCAN_IMAGE_DEFAULTS.preferNative, DEFAULT_OPTIONS.preferNative);
    const unlimited = resolveScanImageOptions({ maxSide: Infinity, timeoutMs: Infinity });
    assert.deepEqual([unlimited.maxSide, unlimited.timeoutMs], [Infinity, Infinity]);
    const nonsense = resolveScanImageOptions({ maxSide: 0, timeoutMs: 'soon', formats: [], preferNative: 'no' });
    assert.deepEqual([nonsense.maxSide, nonsense.timeoutMs, nonsense.formats, nonsense.preferNative], [2048, 30_000, ['qr_code'], true]);
});

test('undefined, and null where null means nothing, give the default', () => {
    for (const nothing of [undefined, null]) {
        const given = Object.fromEntries(Object.keys(DEFAULT_OPTIONS).map((name) => [name, nothing]));
        assert.deepEqual(resolveOptions(given), resolveOptions(), String(nothing));
        const image = Object.fromEntries(Object.keys(SCAN_IMAGE_DEFAULTS).map((name) => [name, nothing]));
        assert.deepEqual(resolveScanImageOptions(image), resolveScanImageOptions(), String(nothing));
    }
    assert.equal(resolveOptions({ releaseWhenHidden: false }).releaseWhenHidden, false);
});

test('repeatQuietMs: Infinity is kept (a code is reported once, ever)', () => {
    assert.equal(resolveOptions({ repeatQuietMs: Infinity }).repeatQuietMs, Infinity);
});

test('null instead of an options object gives the defaults', () => {
    assert.deepEqual(resolveOptions(null), resolveOptions());
    assert.deepEqual(resolveScanImageOptions(null), resolveScanImageOptions());
});
