# qr-camera-scanner

Scan QR codes (and other barcodes) with the camera in a web page, without
making the page slow or jumpy.

Some scanners make the page stutter on some phones, because the heavy work
runs in the same place as the page itself. This one does the heavy work in
the background, so the camera picture and the buttons stay smooth.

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

It keeps scanning after each code. `region` makes it read only the codes
inside your box. `repeatQuietMs` stops the same code from being reported again
and again while it is held up.

## What else it can do

- Switch cameras: `scanner.setCamera('user')` (front) or `'environment'` (back)
- Flash: `scanner.setTorch(true)`, if the phone has one
- Zoom: `scanner.setZoom(2)`, if the camera supports it
- Other barcodes: `formats: ['qr_code', 'ean_13', 'code_128']`
- Tell when it is too dark: `onDarkChange: (dark) => { ... }`
- Explain camera problems in your own words: `cameraErrorKind(error)` gives
  `'permission'`, `'no-camera'`, `'in-use'` and so on

Every option and method, with examples, is in [`llms.txt`](llms.txt). It is
written so an AI assistant can help you set the scanner up, and people can
read it too.

Switching from `qr-scanner` or `html5-qrcode`? See [`MIGRATING.md`](MIGRATING.md).

## Works in

Made for recent Chrome, Edge, Safari (iPhone and Mac) and Firefox. Tested so
far in Chrome on Android and on a computer; the others are not tested yet.

## Contributing

Read [`AGENTS.md`](AGENTS.md) first (it is for people and AI coding agents).
Security problems: see [`SECURITY.md`](SECURITY.md).

## License

MIT. Includes the open-source ZXing barcode reader; see `THIRD_PARTY_LICENSES`.
