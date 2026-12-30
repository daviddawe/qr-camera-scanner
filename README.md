# qr-camera-scanner

Scan QR codes (and other barcodes) with the camera in a web page, without
the scanning freezing the page.

Most scanners read the codes in the same place the page runs, so on slower
phones the buttons stop responding for a moment on every read. This one does
that work in the background (a Web Worker), and can read only the box you draw.

**Try it:** https://daviddawe.github.io/qr-camera-scanner/ (on a phone, or a computer with a webcam;
your browser will ask to use the camera).

## Install

```sh
npm install qr-camera-scanner
```

It needs a build tool such as Vite, webpack or Parcel, and the page must be
served over HTTPS (or from `localhost`), or the browser won't allow the camera.

Two build tools need one setting:

- **Vite 7 or older:** add `optimizeDeps: { exclude: ['qr-camera-scanner'] }`
  to `vite.config.js`. Without it the camera turns off again in the dev server.
- **Parcel:** add `"@parcel/resolver-default": { "packageExports": true }` to
  your `package.json`. Without it the build fails.

To try it on a phone, put the page online at a secure (https) address: a
phone cannot open your computer's `localhost`.

## Use

```html
<div style="position: relative; width: 360px; height: 480px">
  <video id="camera" style="width: 100%; height: 100%; object-fit: cover"></video>
  <!-- the box drawn over the camera picture -->
  <div id="frame" style="position: absolute; inset: 25%; border: 3px solid white"></div>
</div>
```

```js
import QrCameraScanner from 'qr-camera-scanner';

const scanner = new QrCameraScanner(
  document.getElementById('camera'),
  (result) => { console.log('Scanned:', result.data); },
  {
    region: document.getElementById('frame'),
    repeatQuietMs: 3000,
    onError: (error) => { console.error(error); }, // e.g. a file that did not load
  },
);

scanner.start().catch((error) => { console.error(error); }); // e.g. no camera, or not allowed

// when you are done, this turns the camera off:
// scanner.destroy();
```

It keeps scanning after each code. Without `region` it reads the whole camera
picture; `region` makes it read only the codes inside your box (useful in a
queue, so the next person's code is not read). `repeatQuietMs` stops the same
code from being reported again and again while it is held up.

## What else it can do

- Switch cameras: `scanner.setCamera('user')` (front) or `'environment'` (back)
- Flash: `scanner.setTorch(true)`, if the phone has one
- Zoom: `scanner.setZoom(2)`, if the camera supports it
- Other barcodes: `formats: ['qr_code', 'ean_13', 'code_128']`
- Tell when it is too dark: `onDarkChange: (dark) => { ... }`
- Tell when the camera itself is slow: `onSlowChange: (slow) => { ... }`
  (see "Known limits" below)
- Explain camera problems in your own words: `cameraErrorKind(error)` gives
  `'permission'`, `'no-camera'`, `'in-use'` and so on
- Read a picture instead of the camera (a photo, a screenshot, an uploaded
  file): `await QrCameraScanner.scanImage(file)` gives every code in it, no
  camera needed. Big photos are scaled down to 2048 pixels first;
  `{ maxSide: Infinity }` reads them at full size, which can be slow. Many
  pictures in a row: `new ImageScanner()`, then `await images.scan(file)` for
  each, and `images.close()` at the end.

Every option and method, with examples, is in [`llms.txt`](llms.txt). It is
written so an AI assistant can help you set the scanner up, and people can
read it too.

Switching from `qr-scanner` or `html5-qrcode`? See [`MIGRATING.md`](MIGRATING.md).

## Works in

Made for recent Chrome, Edge, Safari (iPhone and Mac) and Firefox. Tested so
far in Chrome on Android and on a computer, and in Firefox on a computer with
a simulated camera only; the others are not tested yet.

## Compared with other scanners

The other libraries set up as their own README shows, this one with its
defaults, in desktop Chrome, on the same generated pictures.
✅ read · ❌ not read.

### With the camera

Ten camera videos, each run 9 times:

| | this package | vue-qrcode-reader | react-qr-scanner | @zxing/browser | qr-scanner | html5-qrcode |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| still, moving, small, tilted, blurry, dim, damaged | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| light code on dark | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| code near the edge * | ✅ | ✅ | ❌ | ✅ | 2 of 9 | ❌ |
| two codes side by side | one of the two | ✅ ✅ | ✅ ✅ | ❌ | ❌ | ❌ |
| **first code read** | 120-135 ms | 1.1 s | 1.15 s | 82-93 ms | 93-110 ms | 72-81 ms |

\* html5-qrcode and qr-scanner read only a box in the middle in this setup. So
does this package once you give it a `region`: with the box from "Use" above it
does not read this code either.

The first code was timed at normal speed. How long the page froze in about 8
seconds of scanning, after the start, with the page itself slowed down 6 times
(background workers were not slowed):

| | |
|---|---|
| **this package** | **0 ms** |
| qr-scanner | ▏ 26 ms |
| vue-qrcode-reader | ███ 489 ms |
| @zxing/browser | ███████ 1,097 ms |
| html5-qrcode | ████████████ 2,010 ms |
| react-qr-scanner | ████████████████████ 3,301 ms |

### From a photo

Fourteen generated phone photos with 15 codes, some of them blurred, dark or
turned, through each library's own "scan a picture" call. Codes read:

| this package | qr-scanner | html5-qrcode | @zxing/browser |
|:-:|:-:|:-:|:-:|
| **14** | 9 (and one wrong) | 5 | 2 |

[Every photo and result](bench/README.md#results-with-the-pictures)

The reading itself comes from [ZXing-C++](https://github.com/zxing-cpp/zxing-cpp),
compiled to WebAssembly by [zxing-wasm](https://github.com/Sec-ant/zxing-wasm)
and [barcode-detector](https://github.com/Sec-ant/barcode-detector); the older
decoders behind the other libraries read fewer hard pictures. vue-qrcode-reader
and react-qr-scanner use the same decoder, and in the camera test they read
about as well, and both codes when there were two (they were not in the photo
test); the difference is that this package did not freeze the page.

Measured on one desktop computer, no phone yet; your numbers will differ, and
a borderline photo can go either way from run to run. Some libraries read the
first camera code sooner than this one, which first starts its background
worker. To measure on your own machine, and for the limits of the test, see
[`bench/`](bench/README.md).

## Known limits

With two codes in front of the camera at once, only one is read per picture, so
the other may have to wait until the first is gone. `scanImage` gives them all.

On some phones the camera picture itself is slow, whatever the page does:
fewer pictures a second reach the page, and only a few with battery saver on,
even with no scanner running. No web library can change that. `onSlowChange`
tells you when it happens, so you can suggest turning battery saver off.

## Contributing

Read [`AGENTS.md`](AGENTS.md) first (it is for people and AI coding agents).
To run the demo from a copy of this project: `npm install`, then `npm run demo`,
and open the address it prints (opening `demo/index.html` from the disk does not
work).
Security problems: see [`SECURITY.md`](SECURITY.md).

## License

MIT. Includes the open-source ZXing barcode reader; see `THIRD_PARTY_LICENSES`.
