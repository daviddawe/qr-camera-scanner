import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RepeatFilter } from '../src/repeat.js';

function filter(quietMs) {
    const clock = { t: 0 };
    const f = new RepeatFilter(quietMs, () => clock.t);
    return { f, clock };
}

function read(f, data, accepted = true) {
    if (!f.offer(data)) return false;
    f.settle(data, accepted);
    return accepted;
}

test('0 reports every read', () => {
    const { f } = filter(0);
    assert.equal(read(f, 'a'), true);
    assert.equal(read(f, 'a'), true);
});

test('a code held up is reported once', () => {
    const { f, clock } = filter(5000);
    assert.equal(read(f, 'a'), true);
    for (let i = 1; i <= 20; i++) {
        clock.t = i * 1000; // read every second for 20 s: each read restarts the wait
        assert.equal(read(f, 'a'), false);
    }
});

test('a code out of view for the quiet time is reported again', () => {
    const { f, clock } = filter(5000);
    read(f, 'a');
    clock.t = 5000;
    assert.equal(read(f, 'a'), true);
});

test('a different code is reported at once', () => {
    const { f } = filter(5000);
    read(f, 'a');
    assert.equal(read(f, 'b'), true);
});

test('a declined different code is reported again, the remembered one stays quiet', () => {
    const { f, clock } = filter(5000);
    read(f, 'a');
    clock.t = 100;
    assert.equal(f.offer('b'), true);
    f.settle('b', false); // the app was busy
    clock.t = 200;
    assert.equal(f.offer('b'), true, 'b was not taken, so it is offered again');
    assert.equal(f.offer('a'), false, 'a is still the last code and in view');
});

test('a remembered code held up through a long busy spell is absorbed, never offered', () => {
    const { f, clock } = filter(5000);
    read(f, 'a');
    // A dialog stays open for 10 s while the code is held up: every read of
    // it refreshes the wait, so the app is never even asked.
    let offered = 0;
    for (let t = 1000; t <= 10000; t += 1000) {
        clock.t = t;
        if (f.offer('a')) offered++;
    }
    assert.equal(offered, 0);
});

test('a declined code is not remembered: offered again on the next read', () => {
    const { f, clock } = filter(5000);
    assert.equal(f.offer('a'), true);
    f.settle('a', false);
    assert.equal(f.seen.has('a'), false);
    clock.t = 100;
    assert.equal(f.offer('a'), true);
});

test('codes taking turns in view are each reported once', () => {
    const { f, clock } = filter(5000);
    assert.equal(read(f, 'a'), true);
    assert.equal(read(f, 'b'), true);
    for (let i = 1; i <= 20; i++) {
        clock.t = i * 100; // a screen alternating a, b, a, b ...
        assert.equal(read(f, i % 2 ? 'a' : 'b'), false);
    }
});

test('codes out of view are dropped, so memory stays small', () => {
    const { f, clock } = filter(1000);
    for (let i = 0; i < 100; i++) {
        clock.t = i * 2000; // each code seen once, long apart
        read(f, `code-${i}`);
    }
    assert.equal(f.seen.size, 1);
});

test('forget reports the last code again', () => {
    const { f } = filter(5000);
    read(f, 'a');
    f.forget();
    assert.equal(read(f, 'a'), true);
});

test('restartQuiet starts the wait over', () => {
    const { f, clock } = filter(5000);
    read(f, 'a');
    clock.t = 4000;
    f.restartQuiet();
    assert.equal(f.lastSeenAt, 4000);
    clock.t = 8999;
    assert.equal(f.offer('a'), false, 'quiet until 9000');
    clock.t = 14000;
    assert.equal(f.offer('a'), true, 'out of view 5 s after the last read');
});
