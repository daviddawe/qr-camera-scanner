import QrCameraScanner, { cameraErrorKind } from '../src/index.js';

/** A code held up is reported again only after this long out of view. */
const REPEAT_QUIET_MS = 3000;
/** Zoom change per button press, in steps of the camera's normal size (see zoomUnit). */
const ZOOM_STEP = 0.5;
/** How long the frame flashes on a read, and the vibration on a read. */
const HIT_FLASH_MS = 400;
const HIT_VIBRATE_MS = 60;
/** Stats colouring: worse than these is shown as bad. */
const SLOW_READ_MS = 250;
const SMOOTH_FPS = 45;
const VISIBLE_GAP_MS = 100;
/** Scanned codes kept in the list. */
const MAX_RESULTS = 50;

const $ = (id) => document.getElementById(id);

/**
 * Test settings from the address, for finding out why a phone lags:
 *   ?scan=off       camera only, no frames are read (is the camera itself slow?)
 *   ?scans=3        reads per second (default 10)
 *   ?size=640x480   camera picture size asked for (default 1280x720)
 * They combine, e.g. ?scans=3&size=640x480, and are named under the controls.
 */
const params = new URLSearchParams(window.location.search);
const TEST = {
    scanOff: params.get('scan') === 'off',
    scans: Number(params.get('scans')) || null,
    size: /^(\d{2,4})x(\d{2,4})$/.exec(params.get('size') || ''),
};
const testOptions = {};
if (TEST.scans) testOptions.maxScansPerSecond = TEST.scans;
if (TEST.size) {
    testOptions.width = Number(TEST.size[1]);
    testOptions.height = Number(TEST.size[2]);
}
const testLabel = [
    TEST.scanOff && 'camera only, not scanning',
    TEST.scans && `${TEST.scans} scans a second`,
    TEST.size && `asked for ${TEST.size[0]}`,
].filter(Boolean).join(', ');

// The script runs, so the page was opened properly: hide the notice that
// explains what to do when it was not, and allow starting (see index.html).
$('needs-server').remove();
$('start').disabled = false;
const video = $('video');
const frame = $('frame');
const placeholder = $('placeholder');
const errorText = $('error');
const status = $('status');
const results = $('results');
const buttons = {
    start: $('start'),
    stop: $('stop'),
    switch: $('switch'),
    torch: $('torch'),
    zoomIn: $('zoomIn'),
    zoomOut: $('zoomOut'),
};

const ERRORS = {
    permission: 'Camera blocked. Allow it in the browser’s site settings, then try again.',
    'no-camera': 'No camera found on this device.',
    'in-use': 'The camera is in use by another app. Close it and try again.',
    unsupported: 'This camera cannot be used for scanning.',
    insecure: 'The camera only works when the page is opened over a secure connection (https).',
    unknown: 'The camera did not start.',
};
const CAMERA_GONE = 'The camera stopped. Check that it is connected and not used by another app, then try again.';
const CAMERA_SLOW = 'The camera is giving very few pictures. If battery saver is on, turn it off while scanning.';
const LOAD_FAILED ='The scanner could not load. Check your connection and try again.';

let scanner = null;
let facing = 'environment';
/** The zoom asked for with the buttons, in the camera's own numbers; null: not touched yet. */
let zoom = null;

function addResult(text) {
    const empty = results.querySelector('.empty');
    if (empty) empty.remove();
    const item = document.createElement('li');
    const time = document.createElement('time');
    time.textContent = new Date().toLocaleTimeString();
    item.append(time, document.createTextNode(text));
    results.prepend(item);
    while (results.children.length > MAX_RESULTS) {
        results.lastElementChild.remove();
    }
    frame.classList.add('hit');
    setTimeout(() => frame.classList.remove('hit'), HIT_FLASH_MS);
    if (navigator.vibrate) navigator.vibrate(HIT_VIBRATE_MS);
}

/** A short message under the controls, for problems while the camera runs. */
function showStatus(text) {
    status.textContent = text || (testLabel && `Test settings: ${testLabel}.`);
}

/** Back to the button that was used, if the browser dropped the focus because the button was disabled or hidden. */
function refocus(button) {
    if (document.activeElement === document.body) button.focus({ preventScroll: true });
}

/** Camera off, with the reason on the camera area and Start ready to try again. */
function stopWithError(text) {
    stop();
    errorText.textContent = text;
    errorText.hidden = false;
    refocus(buttons.start);
}

/** What counts as 1.0×: phones report zoom as 1 to 8, some webcams as 100 to 500. */
function zoomUnit(range) {
    return Math.max(range.min, 1);
}

/** The zoom now, in the camera's own numbers. */
function zoomNow(range) {
    const wanted = zoom ?? scanner.track.getSettings().zoom ?? range.min;
    return Math.min(Math.max(wanted, range.min), range.max);
}

function zoomLabel(value, range) {
    return (value / zoomUnit(range)).toFixed(1) + '×';
}

function syncControls() {
    const running = !!(scanner && scanner.track);
    buttons.stop.disabled = !scanner; // also while starting, to cancel a start that hangs
    buttons.switch.disabled = !running;
    const torch = running && scanner.hasTorch();
    buttons.torch.disabled = !torch;
    buttons.torch.setAttribute('aria-pressed', String(torch && scanner.isTorchOn()));
    const range = running ? scanner.zoomRange() : null;
    buttons.zoomIn.disabled = !range;
    buttons.zoomOut.disabled = !range;
    $('zoomLevel').textContent = range ? zoomLabel(zoomNow(range), range) : '1.0×';
}

async function start() {
    errorText.hidden = true;
    showStatus('Starting the camera…');
    buttons.start.disabled = true;
    zoom = null;
    const current = new QrCameraScanner(video, (result) => { addResult(result.data); }, {
        camera: facing,
        region: frame,
        repeatQuietMs: REPEAT_QUIET_MS,
        collectStats: true,
        ...testOptions,
        onSlowChange: (slow) => {
            if (scanner === current) showStatus(slow ? CAMERA_SLOW : '');
        },
        onDarkChange: (dark) => {
            $('dark').hidden = !(dark && current.hasTorch() && !current.isTorchOn());
        },
        onError: (e) => {
            console.warn(e);
            if (scanner !== current) return;
            if (e && e.name === 'NotReadableError') {
                stopWithError(CAMERA_GONE); // the camera went away while scanning
            } else if (!current.track) {
                // The camera is off: the decoder failed for good, or the
                // camera was refused when the page was shown again.
                const show = (text) => {
                    if (scanner === current) stopWithError(text);
                };
                current.decoderReady().then(() => show(ERRORS[cameraErrorKind(e)]), () => show(LOAD_FAILED));
            }
        },
    });
    scanner = current;
    syncControls();
    try {
        await current.start();
        if (scanner !== current) return; // stopped meanwhile
        if (TEST.scanOff) current.pause();
        placeholder.hidden = true;
        showStatus('');
        buttons.stop.focus({ preventScroll: true }); // keep the camera view on the screen
        current.decoderReady().catch(() => {
            if (scanner === current) stopWithError(LOAD_FAILED);
        });
    } catch (e) {
        if (scanner === current) stopWithError(ERRORS[cameraErrorKind(e)]);
    }
    syncControls();
}

function stop() {
    const hadFocus = document.activeElement && document.activeElement.closest('.controls');
    if (scanner) scanner.destroy();
    scanner = null;
    placeholder.hidden = false;
    buttons.start.disabled = false;
    $('dark').hidden = true;
    showStatus('');
    syncControls();
    if (hadFocus) buttons.start.focus({ preventScroll: true });
}

buttons.start.addEventListener('click', start);
buttons.stop.addEventListener('click', stop);

// Scanning a picture: no camera needed, every code in it is listed.
const picture = $('picture');
$('pickPicture').addEventListener('click', () => picture.click());
picture.addEventListener('change', async () => {
    const file = picture.files && picture.files[0];
    picture.value = ''; // the same file can be picked again
    if (!file) return;
    showStatus('Reading the picture…');
    try {
        const codes = await QrCameraScanner.scanImage(file); // QR codes, like the camera above
        codes.forEach((code) => addResult(code.data));
        showStatus(codes.length ? '' : 'No code found in that picture.');
    } catch (e) {
        console.warn(e);
        showStatus('That picture could not be read.');
    }
});
buttons.switch.addEventListener('click', async () => {
    const next = facing === 'environment' ? 'user' : 'environment';
    buttons.switch.disabled = true;
    try {
        await scanner.setCamera(next);
        facing = next;
        showStatus('');
    } catch (e) {
        if (!scanner || !scanner.track) {
            stopWithError(ERRORS[cameraErrorKind(e)]); // no camera works any more
            return;
        }
        showStatus('That camera could not be opened, so the previous one is back.');
    }
    syncControls();
    refocus(buttons.switch);
});
buttons.torch.addEventListener('click', async () => {
    try {
        await scanner.toggleTorch();
        $('dark').hidden = true;
        showStatus('');
    } catch (e) {
        if (!scanner || !scanner.track) {
            stopWithError(CAMERA_GONE);
            return;
        }
        showStatus('The flashlight could not be switched.');
    } finally {
        syncControls();
    }
});
$('darkTorch').addEventListener('click', () => {
    buttons.torch.focus({ preventScroll: true }); // the hint, with the button just used, goes away
    buttons.torch.click();
});

/** Zoom one step in (1) or out (-1); the target is updated at once, so quick taps add up. */
async function zoomBy(direction) {
    const range = scanner && scanner.zoomRange();
    if (!range) return;
    const step = Math.max(ZOOM_STEP * zoomUnit(range), range.step || 0);
    zoom = Math.min(Math.max(zoomNow(range) + direction * step, range.min), range.max);
    syncControls();
    const applied = await scanner.setZoom(zoom);
    if (applied === null) {
        showStatus('This camera did not accept the zoom.');
    } else {
        showStatus('');
    }
}
buttons.zoomIn.addEventListener('click', () => zoomBy(1));
buttons.zoomOut.addEventListener('click', () => zoomBy(-1));
video.addEventListener('loadedmetadata', syncControls);

// --- stats ------------------------------------------------------------------

function row(list, name, value, mood) {
    const dt = document.createElement('dt');
    dt.textContent = name;
    const dd = document.createElement('dd');
    dd.textContent = value;
    if (mood) dd.className = mood;
    list.append(dt, dd);
}

// Page smoothness, measured here (not part of the package): screen frames
// and the longest gap between two, plus main-thread tasks over 50 ms.
const page = { frames: 0, worstGap: 0, longTasks: 0, longest: 0, last: performance.now() };
(function onFrame(now) {
    page.frames++;
    page.worstGap = Math.max(page.worstGap, now - page.last);
    page.last = now;
    requestAnimationFrame(onFrame);
})(performance.now());
if (window.PerformanceObserver && (PerformanceObserver.supportedEntryTypes || []).includes('longtask')) {
    new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
            page.longTasks++;
            page.longest = Math.max(page.longest, entry.duration);
        }
    }).observe({ type: 'longtask' });
}

setInterval(() => {
    const list = $('stats');
    list.replaceChildren();
    const s = scanner && scanner.stats();
    const range = scanner && scanner.zoomRange();
    if (!s) {
        row(list, 'Camera', 'off');
    } else {
        const slow = s.readMs.max > SLOW_READ_MS;
        const dark = s.luma != null && s.luma < scanner.options.darkThreshold;
        row(list, 'Reads codes with', s.engine === 'native' ? 'the reader built into your browser' : s.engine === 'zxing' ? 'the reader included with this page' : 'getting ready…');
        row(list, 'Scans per second', String(s.readsPerSecond));
        row(list, 'Time per scan', `${s.readMs.avg} ms on average, ${s.readMs.max} ms at most${slow ? ' (slow)' : ''}`, slow ? 'bad' : 'good');
        row(list, 'Picture size', `${s.picture.width}×${s.picture.height}${s.frameRate ? `, set to ${s.frameRate} pictures a second` : ''}`);
        row(list, 'Pictures received', s.cameraFps === null ? '-' : `${s.cameraFps} a second${scanner.isSlow ? ' (camera slow)' : ''}`, scanner.isSlow ? 'bad' : undefined);
        row(list, 'Camera', `${s.facingMode === 'user' ? 'front' : s.facingMode === 'environment' ? 'back' : 'unknown'}${s.torch ? ', flashlight on' : ''}${s.zoom && range ? `, zoom ${zoomLabel(zoomNow(range), range)}` : ''}`);
        row(list, 'Brightness', s.luma == null ? '-' : `${Math.round((s.luma / 255) * 100)}%${dark ? ' (too dark)' : ''}`, dark ? 'bad' : undefined);
        row(list, 'Scans with a code', String(s.codes));
    }

    const p = $('page');
    p.replaceChildren();
    const choppy = page.frames < SMOOTH_FPS;
    const stall = page.worstGap > VISIBLE_GAP_MS;
    row(p, 'Screen refreshes', `${page.frames} a second${choppy ? ' (choppy)' : ' (smooth)'}`, choppy ? 'bad' : 'good');
    row(p, 'Longest pause', `${Math.round(page.worstGap)} ms${stall ? ' (noticeable)' : ''}`, stall ? 'bad' : 'good');
    row(p, 'Page freezes', page.longTasks ? `${page.longTasks}, longest ${Math.round(page.longest)} ms` : 'none', page.longTasks ? 'bad' : 'good');
    page.frames = 0;
    page.worstGap = 0;
    page.longTasks = 0;
    page.longest = 0;
}, 1000);
