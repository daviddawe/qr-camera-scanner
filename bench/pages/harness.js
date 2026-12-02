// Shared measuring for every library page. The runner calls
// window.benchStart() (defined by each page), waits, then reads
// window.benchSummary(). Times are ms since benchStart was called.
// Page cost is reported twice: start-up (the first STARTUP_MS: camera,
// worker and decoder loading) and steady scanning (the rest).
const STARTUP_MS = 2000;
const state = {
    t0: null,
    reads: [],
    /** Named moments a page records (e.g. camera on, decoder ready), ms since start. */
    marks: {},
    /** { t, ms } */
    longTasks: [],
    /** { t, gap } between two screen frames */
    gaps: [],
    lastFrame: null,
};

new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
        if (state.t0 !== null && entry.startTime >= state.t0) state.longTasks.push({ t: entry.startTime - state.t0, ms: entry.duration });
    }
}).observe({ type: 'longtask', buffered: false });

(function onFrame(now) {
    if (state.t0 !== null && now >= state.t0) {
        if (state.lastFrame !== null) state.gaps.push({ t: now - state.t0, gap: now - state.lastFrame });
        state.lastFrame = now;
    }
    requestAnimationFrame(onFrame);
})(performance.now());

export function startClock() {
    state.t0 = performance.now();
}

/** Every code a library reports, as it reports it. */
export function onRead(text) {
    state.reads.push({ t: performance.now() - state.t0, text: String(text) });
}

/** Records when something happened, the first time only. */
export function mark(name) {
    if (!(name in state.marks)) state.marks[name] = performance.now() - state.t0;
}

function phase(from, to) {
    const tasks = state.longTasks.filter((x) => x.t >= from && x.t < to);
    const gaps = state.gaps.filter((x) => x.t >= from && x.t < to);
    return {
        ms: to - from,
        longTasks: tasks.length,
        totalBlockingMs: tasks.reduce((sum, x) => sum + Math.max(0, x.ms - 50), 0),
        longestTaskMs: tasks.reduce((max, x) => Math.max(max, x.ms), 0),
        worstFrameGapMs: gaps.reduce((max, x) => Math.max(max, x.gap), 0),
        screenFps: (gaps.length * 1000) / (to - from),
    };
}

window.benchSummary = () => {
    const elapsed = performance.now() - state.t0;
    return {
        elapsedMs: elapsed,
        reads: state.reads,
        marks: state.marks,
        startup: phase(0, Math.min(STARTUP_MS, elapsed)),
        steady: phase(STARTUP_MS, elapsed),
    };
};
