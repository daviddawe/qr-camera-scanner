# Benchmark

Speed and reliability of `qr-camera-scanner` against popular web QR scanners,
in the same browser, on the same camera pictures. Not part of the npm package.

## What it compares

| Library | Version | Set up as |
|---|---|---|
| qr-camera-scanner (this repo) | `../src` | defaults (`new QrCameraScanner(video, onDecode)`) |
| html5-qrcode | 2.3.8 | README example: `fps: 10, qrbox: 250x250` |
| @zxing/browser | 0.2.1 | README: `BrowserQRCodeReader.decodeFromVideoDevice` |
| qr-scanner (nimiq) | 1.4.2 | README: `new QrScanner(video, onDecode, { returnDetailedScanResult: true })` |
| @yudiel/react-qr-scanner | 2.6.0 | README: `<Scanner onScan>` |
| vue-qrcode-reader | 5.7.3 | README: `<qrcode-stream @detect>` |

Every library runs with the settings its own README shows, nothing tuned.

## How

1. `make-videos.mjs` draws QR codes into 1280x720, 30 fps camera videos (Y4M,
   2 s loops) for ten scenes: `still`, `moving`, `small` (120 px), `angle`
   (turned and tilted), `blurry`, `dim`, `inverted` (light on dark),
   `damaged`, `offcenter` (at the right edge of the picture) and `two` (two
   codes side by side). The payloads are in `videos/scenes.json`;
   `contact-sheet.mjs` shows one frame of each, `make-videos.mjs --png` one
   frame per scene as a PNG. The `damaged` smudge is calibrated by
   `calibrate-damage.mjs`: the largest one ZXing-C++ still reads (20% of the
   code's width), so the scene is hard but readable.
2. `pages/` has one page per library plus `harness.js`, which records every
   code reported, long tasks, and the gaps between screen frames.
3. `run.mjs` starts a fresh headless Chrome per scene with the video as its
   camera (`--use-file-for-fake-video-capture`), opens each page, starts the
   scanner, and measures for 10 s, at normal CPU speed and with Chrome's CPU
   throttling at 4x and 6x, three times each. A 4 s warm-up run per library
   comes first and is not counted.
4. `summarize.mjs` writes `results/summary-*.md` from `results/raw-*.jsonl`.
   Results stay on your machine (`results/` is not in git): they describe the
   computer they were measured on.

```sh
npm install --ignore-scripts
npm run videos      # about 750 MB in videos/ (not in git)
npm run build
npm run bench       # about 1.5 hours; --scenes= --libs= --rates= --reps= --duration=
node summarize.mjs
```

## Measured

- **Reliability:** whether the code was read at all in 10 s, and any wrong
  reads (a payload that is not in the scene).
- **Speed:** time from starting the scanner to the first correct read.
- **Cost to the page**, separately for start-up (first 2 s: camera, worker,
  decoder loading) and steady scanning: long tasks (main thread busy over
  50 ms), total blocking time, the longest task, the worst gap between two
  screen frames, screen frames a second, and main-thread work over the run.

## Read the results with these limits

- **CPU throttling slows only the page's main thread**, not workers. On a real
  slow phone every thread is slow, though phones have several cores. So the
  throttled runs show how much each library loads the page, and they flatter
  libraries that decode in a worker (this one and qr-scanner's jsQR path).
  Real phones are the check.
- **Desktop Chrome on Windows has no built-in `BarcodeDetector`**, so every
  library uses its JavaScript or WebAssembly decoder here. On Android and
  macOS some use the browser's own detector, with other speeds and
  reliability.
- **No phone was measured.** What the results support: how much each library
  loads the page and which pictures its decoder reads. A claim about phones
  ("faster on phones") needs a run on real phones first.
- **Settings differ on purpose**: each library's own defaults (reads per
  second, scan area, formats). A library that reads less often costs the page
  less and may read later.
- **"Correct reads" counts what each library reports**, and libraries report
  repeats differently (some report once, some on every read), so it is not a
  speed measure. Use time to first read.
- react-qr-scanner and vue-qrcode-reader load their decoder from a public CDN
  by default; their first read includes that download (after the warm-up it
  usually comes from the browser cache).
- Generated pictures are cleaner than a real camera in some ways (no motion
  blur, no autofocus hunting) and harsher in others (the `dim` scene).
