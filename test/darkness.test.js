import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DarkWatch } from '../src/darkness.js';

test('dark only after staying dark for forMs', () => {
    const watch = new DarkWatch(50, 2000);
    assert.equal(watch.update(20, 0), false);
    assert.equal(watch.update(20, 1000), false);
    assert.equal(watch.dark, false);
    assert.equal(watch.update(20, 2000), true, 'changed');
    assert.equal(watch.dark, true);
    assert.equal(watch.update(20, 3000), false, 'no change');
});

test('one light reading starts the wait over', () => {
    const watch = new DarkWatch(50, 2000);
    watch.update(20, 0);
    watch.update(200, 1000);
    watch.update(20, 1500);
    assert.equal(watch.update(20, 3000), false);
    assert.equal(watch.update(20, 3500), true);
});

test('light again turns it off at once', () => {
    const watch = new DarkWatch(50, 0);
    watch.update(10, 0);
    assert.equal(watch.dark, true);
    assert.equal(watch.update(120, 1), true);
    assert.equal(watch.dark, false);
});

test('reset turns it off and reports the change once', () => {
    const watch = new DarkWatch(50, 0);
    watch.update(10, 0);
    assert.equal(watch.reset(), true);
    assert.equal(watch.reset(), false);
});
