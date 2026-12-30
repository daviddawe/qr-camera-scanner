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

The other libraries run with the settings their own README shows, nothing
tuned. This package runs with its defaults, so without the box its README
draws: with that box it does not read the `offcenter` code either.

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
5. Still pictures instead of the camera. `make-pictures.mjs` draws 14
   phone-sized "photos" (12 megapixels, one of 48) with a known code each:
   a printed ticket in dim light (dark card, light code with a thin margin,
   turned and tilted), the same with a slightly / very / extremely shaky
   hand, out of focus, in a dark venue, with glare, turned sideways and
   upside down (the pixels turned, no EXIF rotation note); a small code far
   away, a phone screen in dark mode, a
   damaged code, two codes, and a 48-megapixel photo.
   `pictures/overview.png` shows them all. The extreme shake is calibrated
   past what any decoder here reads (as real blurred photos are), so the set
   also shows where reading ends.
   `files.mjs` runs them through every library's own "scan a picture" call
   (`scanImage`, html5-qrcode `scanFileV2`, qr-scanner `scanImage`,
   @zxing/browser `decodeFromImageUrl`) and prints, per picture, whether the
   right code was read, any wrong read, and the time. Given file names, it
   scans your own pictures instead. It writes nothing. (react-qr-scanner and
   vue-qrcode-reader read pictures with the same ZXing-C++ engine as this
   package.) Each picture's noise comes from a seed of its own, so a
   borderline picture can go either way for a library; compare totals, not
   single cells.

![The generated pictures](pictures/overview.png)

### Results with the pictures

Numbered left to right, as in the picture. ✅ read · ❌ not read · ⚠️ a wrong
code. Measured on one desktop computer.

| | this package | qr-scanner | html5-qrcode | @zxing/browser |
|---|:-:|:-:|:-:|:-:|
| 1 printed ticket, dim room, tilted | ✅ | ✅ | ❌ | ❌ |
| 2 … slightly shaky hand | ✅ | ✅ | ❌ | ❌ |
| 3 … shaky hand | ✅ | ❌ | ❌ | ❌ |
| 4 … very shaky hand (too blurred for any) | ❌ | ⚠️ | ❌ | ❌ |
| 5 … out of focus | ✅ | ✅ | ❌ | ❌ |
| 6 … dark venue | ✅ | ❌ | ❌ | ❌ |
| 7 … lamp glare over the code | ✅ | ❌ | ❌ | ❌ |
| 8 … picture turned sideways | ✅ | ✅ | ❌ | ❌ |
| 9 … picture upside down | ✅ | ✅ | ✅ | ❌ |
| 10 small code far away | ✅ | ✅ | ✅ | ❌ |
| 11 phone screen in dark mode | ✅ | ✅ | ❌ | ❌ |
| 12 damaged code | ✅ | ✅ | ✅ | ✅ |
| 13 two codes on one sheet | ✅ ✅ | ❌ | ✅ ❌ | ❌ |
| 14 48-megapixel photo | ✅ | ✅ | ✅ | ✅ |
| **codes read** | **14 of 15** | 9 of 15 | 5 of 15 | 2 of 15 |

### Running it

First run `npm install` in the repository root (it also puts the ZXing
`.wasm` file in `src/`, which the pages use), then, in `bench/`:

```sh
npm install --ignore-scripts
npm run videos      # about 830 MB in videos/ (not in git)
npm run build
npm run bench       # about 1.7 hours; --scenes= --libs= --rates= --reps= --duration=
node summarize.mjs
npm run pictures    # about 110 MB in pictures/ (only overview.png is in git)
npm run files       # or: node files.mjs photo1.jpg photo2.png
```

The scripts start their own headless Chrome. They look for it in the usual
places on Windows, macOS and Linux; set `CHROME` to its path if yours is
elsewhere, and `CDP_PORT` if port 9222 is taken.

## Measured

- **Reliability:** whether the code was read at all in 10 s, and any wrong
  reads (a payload that is not in the scene). With two codes in the scene,
  one is enough to count as read; how many were found is shown next to it.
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
- The generated camera videos are cleaner than a real camera in some ways
  (no motion blur, no autofocus hunting) and harsher in others (the `dim`
  scene). The still pictures do include shake, wrong focus, glare and noise,
  but drawn ones: real photos add lens and compression effects.
