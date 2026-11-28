import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cameraErrorKind } from '../src/errors.js';

function error(name) {
    const e = new Error(name);
    e.name = name;
    return e;
}

test('browser camera errors map to kinds', () => {
    assert.equal(cameraErrorKind(error('NotAllowedError')), 'permission');
    assert.equal(cameraErrorKind(error('SecurityError')), 'permission');
    assert.equal(cameraErrorKind(error('NotFoundError')), 'no-camera');
    assert.equal(cameraErrorKind(error('DevicesNotFoundError')), 'no-camera');
    assert.equal(cameraErrorKind(error('NotReadableError')), 'in-use');
    assert.equal(cameraErrorKind(error('OverconstrainedError')), 'unsupported');
});

test('no camera API: insecure page or unsupported browser', () => {
    const before = globalThis.isSecureContext;
    try {
        globalThis.isSecureContext = false;
        assert.equal(cameraErrorKind(error('NotSupportedError')), 'insecure');
        globalThis.isSecureContext = true;
        assert.equal(cameraErrorKind(error('NotSupportedError')), 'unsupported');
    } finally {
        globalThis.isSecureContext = before;
    }
});

test('anything else is unknown', () => {
    assert.equal(cameraErrorKind(error('TypeError')), 'unknown');
    assert.equal(cameraErrorKind('Camera not found.'), 'unknown');
    assert.equal(cameraErrorKind(null), 'unknown');
});
