# qr-camera-scanner

Scan QR codes (and other barcodes) with the camera in a web page, without
the scanning freezing the page.

Most scanners read the codes in the same place the page runs, so on slower
phones the buttons stop responding for a moment on every read. This one does
that work in the background (a Web Worker) and reads only the box you draw.

**Try it:** https://daviddawe.github.io/qr-camera-scanner/ (on a phone, or a computer with a webcam;
your browser will ask to use the camera).

Running the demo from a copy of this project: `npm install`, then `npm run demo`, and open the
address it prints. Opening `demo/index.html` straight from the disk does not work.

## Install

```sh
npm install qr-camera-scanner
```

It needs a build tool such as Vite, webpack or Parcel, and the page must be
served over HTTPS (or from `localhost`), or the browser won't allow the camera.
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
  { region: document.getElementById('frame'), repeatQuietMs: 3000 },
);

await scanner.start();

// when you are done
scanner.destroy();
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

Every option and method, with examples, is in [`llms.txt`](llms.txt). It is
written so an AI assistant can help you set the scanner up, and people can
read it too.

Switching from `qr-scanner` or `html5-qrcode`? See [`MIGRATING.md`](MIGRATING.md).

## Works in

Made for recent Chrome, Edge, Safari (iPhone and Mac) and Firefox. Tested so
far in Chrome on Android and on a computer; the others are not tested yet.

## Compared with other scanners

Measured in desktop Chrome, each library set up as its own README shows,
on the same ten generated camera videos (still, moving, small, tilted, blurry,
dim, light-on-dark, damaged, off-centre, two codes):

| | codes read | first read | page blocked while scanning (slow CPU) |
|---|---|---|---|
| **qr-camera-scanner** | **100%** | 120-135 ms | **0 ms** |
| vue-qrcode-reader | 100% | about 1.1 s | 505 ms |
| @yudiel/react-qr-scanner | 90% | about 1.15 s | 3,286 ms |
| @zxing/browser | 80% | 82-93 ms | 1,054 ms |
| qr-scanner | 72% | 93-110 ms | 29 ms |
| html5-qrcode | 70% | 72-81 ms | 2,146 ms |

"Page blocked" is per 10 seconds with the CPU slowed 6 times. Some libraries
read the first code sooner than this one, which first starts its background
worker. Measured on one desktop computer, no phone yet; your numbers will
differ. To measure on your own machine, and for the limits of the test, see
[`bench/`](bench/README.md).

## Known limits

On some phones the camera picture itself is slow, whatever the page does:
fewer pictures a second reach the page, and only a few with battery saver on,
even with no scanner running. No web library can change that. `onSlowChange`
tells you when it happens, so you can suggest turning battery saver off.

## Contributing

Read [`AGENTS.md`](AGENTS.md) first (it is for people and AI coding agents).
Security problems: see [`SECURITY.md`](SECURITY.md).

## License

MIT. Includes the open-source ZXing barcode reader; see `THIRD_PARTY_LICENSES`.
