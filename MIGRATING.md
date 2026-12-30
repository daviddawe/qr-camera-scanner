# Switching to qr-camera-scanner

Coming from another browser QR scanner? This page maps the calls you know to
this package. Most switches take a few minutes.

Two things work differently from most scanners:

- **You keep your own `<video>` element** and draw your own box over it. The
  package has no built-in interface, so it fits any design.
- **The heavy work runs in the background** (a Web Worker), so reading codes
  does not freeze the page. Most other scanners read on the page itself.

**One thing to watch:** what your scan callback returns matters here.
Returning `false` means "not now, offer this code again later". Write the
callback with braces, `(result) => { use(result.data); }`, so a helper that
happens to return `false` does not decline codes by accident.

## From version 0.1 of this package

Since 0.2.0 the whole camera picture is read when there is no `region`; before,
only a square in the middle was. `centerRegionShare: 2 / 3` reads that square
again.

## From qr-scanner (nimiq)

`qr-scanner` 1.4.2 (last release November 2022) has a similar shape, so most
code carries over almost line by line.

```js
// Before
import QrScanner from 'qr-scanner';
const scanner = new QrScanner(video, (result) => use(result.data), {
  returnDetailedScanResult: true,
  preferredCamera: 'environment',
  maxScansPerSecond: 10,
});
await scanner.start();

// After
import QrCameraScanner from 'qr-camera-scanner';
const scanner = new QrCameraScanner(video, (result) => { use(result.data); }, {
  camera: 'environment',
  maxScansPerSecond: 10,
});
await scanner.start();
```

Without settings, `qr-scanner` reads a square in the middle (two thirds of the
picture's shorter side) up to 25 times a second. This package reads the whole
picture up to 10 times a second, so codes near the edge are found too. For the
old behaviour: `centerRegionShare: 2 / 3` and `maxScansPerSecond: 25`.

| qr-scanner | qr-camera-scanner |
|---|---|
| `new QrScanner(video, onDecode, options)` | `new QrCameraScanner(video, onDecode, options)` |
| `returnDetailedScanResult: true` | not needed: results always have `data`, `format`, `cornerPoints` |
| `preferredCamera` | `camera` |
| `maxScansPerSecond` | `maxScansPerSecond` |
| `calculateScanRegion` | `region`: an element drawn over the video, or a function returning `{ x, y, width, height }` |
| `highlightScanRegion`, `highlightCodeOutline`, `overlay` | not built in: draw your own box and pass it as `region`; `result.cornerPoints` gives the code outline |
| `onDecodeError` | `onError` (only real errors; "no code in this frame" is not reported) |
| `start()` / `stop()` / `destroy()` | `start()` / `stop()` / `destroy()` |
| `pause()` | `pause()` (the camera stays on) and `resume()` |
| `setCamera(facingModeOrDeviceId)` | `setCamera(...)` (reopens the previous camera if the new one fails) |
| `QrScanner.listCameras(true)` | `QrCameraScanner.listCameras()`, called after `start()` |
| `QrScanner.hasCamera()` | `(await QrCameraScanner.listCameras()).length > 0` |
| `hasFlash()`, `isFlashOn()` | `hasTorch()`, `isTorchOn()` |
| `toggleFlash()`, `turnFlashOn()`, `turnFlashOff()` | `toggleTorch()`, `setTorch(true)`, `setTorch(false)` |
| `setInversionMode('both')` | no setting: the ZXing reader always tries light-on-dark codes; built-in browser readers usually do too |
| `QrScanner.scanImage(file)` | `QrCameraScanner.scanImage(file)`: resolves to every code found (`[]` when none), not just the first. A URL string is not accepted: load it into an `<img>` (or `fetch` it as a Blob) and pass that |
| `QrScanner.WORKER_PATH` | not needed: the worker is bundled by your build tool |
| your own `visibilitychange` handler calling `stop()` / `start()` | remove it: the camera is turned off while the page is hidden and back on when shown (`releaseWhenHidden`) |

Also new: `repeatQuietMs` (report a code held up only once), `setZoom()`,
`formats` (other barcode types), `onDarkChange` (too dark to read) and
`cameraErrorKind()` (turn camera errors into a message).

## From html5-qrcode

`html5-qrcode` creates its own video inside a container element. Here you add
the `<video>` yourself, plus a box for the scan area if you want one.

```html
<!-- Before -->
<div id="reader"></div>

<!-- After -->
<div style="position: relative; width: 360px; height: 480px">
  <video id="camera" style="width: 100%; height: 100%; object-fit: cover"></video>
  <div id="frame" style="position: absolute; inset: 25%; border: 3px solid white"></div>
</div>
```

```js
// Before
import { Html5Qrcode } from 'html5-qrcode';
const reader = new Html5Qrcode('reader');
await reader.start(
  { facingMode: 'environment' },
  { fps: 10, qrbox: { width: 250, height: 250 } },
  (decodedText) => use(decodedText),
);
// later
await reader.stop();
reader.clear();

// After
import QrCameraScanner from 'qr-camera-scanner';
const scanner = new QrCameraScanner(
  document.getElementById('camera'),
  (result) => { use(result.data); },
  { camera: 'environment', maxScansPerSecond: 10, region: document.getElementById('frame') },
);
await scanner.start();
// later
scanner.destroy();
```

| html5-qrcode | qr-camera-scanner |
|---|---|
| `new Html5Qrcode(elementId)` | `new QrCameraScanner(videoElement, onDecode, options)` |
| `start(cameraConfig, config, onSuccess, onError)` | options in the constructor, then `start()` |
| `{ facingMode: 'environment' }` or a camera id | `camera: 'environment'`, `'user'` or a device id |
| `config.fps` | `maxScansPerSecond` |
| `config.qrbox` | `region`: the element you draw over the video |
| `config.aspectRatio` | `videoConstraints: { aspectRatio: 1.333 }` (or `width` and `height`) |
| `applyVideoConstraints()` | `videoConstraints` option; torch and zoom have their own methods |
| `formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE, ...]` | `formats: ['qr_code', 'ean_13', ...]` |
| `onSuccess(decodedText, decodedResult)` | `onDecode(result)` with `result.data` and `result.format` |
| `onError` (called for every frame without a code) | `onError` (only real errors) |
| `stop()` + `clear()` | `destroy()` (or `stop()` to start again later) |
| `pause()` / `resume()` | `pause()` / `resume()` |
| `Html5Qrcode.getCameras()`, then `start(cameraId, ...)` | `start()` first (back camera), then `QrCameraScanner.listCameras()` and `setCamera(id)`: camera names are only known after the camera was allowed. Example in [`llms.txt`](llms.txt) ("Pick a camera by name"). |
| torch through `applyVideoConstraints` | `hasTorch()`, `setTorch(on)` |
| `Html5QrcodeScanner` (ready-made interface) | not included: build the few buttons you need with the methods above |
| `scanFile(file)` | `QrCameraScanner.scanImage(file)`: resolves to every code found (`[]` when none) |

## After switching

- On Vite 7 or older, or Parcel, add the one setting the README names under
  "Install".
- Call `destroy()` when the page or component goes away, or the camera stays on.
- Add `repeatQuietMs: 3000` if the same code should not fire repeatedly.
- Full reference, framework examples and troubleshooting: [`llms.txt`](llms.txt).
