import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReadStats } from '../src/stats.js';

function stats() {
    const clock = { t: 0 };
    return { s: new ReadStats(2000, () => clock.t), clock };
}

test('rate and read times over the window', () => {
    const { s, clock } = stats();
    for (let i = 0; i < 20; i++) {
        clock.t = i * 100; // 10 reads per second
        s.record(i % 2 ? 80 : 40);
    }
    const snap = s.snapshot();
    assert.equal(snap.readsPerSecond, 10);
    assert.equal(snap.readMs.avg, 60);
    assert.equal(snap.readMs.max, 80);
    assert.equal(snap.reads, 20);
});

test('old reads leave the window, totals stay', () => {
    const { s, clock } = stats();
    s.record(500);
    clock.t = 5000;
    s.record(20);
    const snap = s.snapshot();
    assert.equal(snap.readMs.max, 20);
    assert.equal(snap.readsPerSecond, 0.5);
    assert.equal(snap.reads, 2);
});

test('codes, errors and the last brightness', () => {
    const { s } = stats();
    s.record(10, { found: true, luma: 120.4 });
    s.record(10, { failed: true });
    s.record(10, { luma: null });
    const snap = s.snapshot();
    assert.equal(snap.codes, 1);
    assert.equal(snap.errors, 1);
    assert.equal(snap.luma, 120);
});

test('empty window', () => {
    const { s } = stats();
    assert.deepEqual(s.snapshot().readMs, { avg: 0, max: 0 });
    assert.equal(s.snapshot().luma, null);
});
