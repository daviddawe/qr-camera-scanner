import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SlowWatch } from '../src/slowness.js';

test('slow only after staying below minFps for forMs', () => {
    const watch = new SlowWatch(8, 2000);
    assert.equal(watch.update(0, 0), false, 'first sample: nothing to compare');
    assert.equal(watch.fps, null);
    assert.equal(watch.update(3, 1000), false); // 3 a second, slow since 1000
    assert.equal(watch.fps, 3);
    assert.equal(watch.update(6, 2000), false);
    assert.equal(watch.update(9, 3000), true, 'changed after 2000 ms slow');
    assert.equal(watch.slow, true);
    assert.equal(watch.update(12, 4000), false, 'no change');
});

test('one fast step starts the wait over, and turns slow off at once', () => {
    const watch = new SlowWatch(8, 0);
    watch.update(0, 0);
    assert.equal(watch.update(2, 1000), true);
    assert.equal(watch.update(32, 2000), true, '30 a second: back to speed');
    assert.equal(watch.slow, false);
});

test('a count that starts over (new stream) or no time passing is not a reading', () => {
    const watch = new SlowWatch(8, 0);
    watch.update(500, 0);
    assert.equal(watch.update(10, 1000), false, 'count went down: new stream');
    assert.equal(watch.fps, null);
    assert.equal(watch.update(15, 1000), false, 'no time passed');
    assert.equal(watch.update(20, 2000), true, 'compares with the last sample: 5 a second');
});

test('reset forgets everything and reports the change', () => {
    const watch = new SlowWatch(8, 0);
    watch.update(0, 0);
    watch.update(1, 1000);
    assert.equal(watch.slow, true);
    assert.equal(watch.reset(), true);
    assert.equal(watch.slow, false);
    assert.equal(watch.fps, null);
    assert.equal(watch.update(0, 2000), false, 'first sample again');
});

test('a count still at 0 is no reading: some browsers never count camera pictures', () => {
    const watch = new SlowWatch(8, 0);
    for (let t = 0; t <= 5000; t += 1000) assert.equal(watch.update(0, t), false);
    assert.equal(watch.fps, null);
    assert.equal(watch.update(5, 6000), true, 'counting after all: 5 a second');
    assert.equal(watch.update(5, 7000), false, 'a count that stopped moving is slow');
    assert.equal(watch.fps, 0);
});
