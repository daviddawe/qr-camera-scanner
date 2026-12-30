# Changelog

## 0.3.1 (2026-12-30)

- Starting now works for a scanner or `ImageScanner` kept in Vue or Alpine
  reactive state.
- `scanImage` reads black codes on a transparent background, and white ones in
  large pictures too.
- `scanImage` reads SVG files that have a width and height.
- `ImageScanner` copies a canvas or bitmap when you call `scan()`, so you can
  draw the next picture on it right away.
- Calling `start()` from `onError` after the reader failed to load now starts
  the scanner again (wait a moment between tries, or a missing file is asked
  for in a loop).
- `forgetLastCode()` also works inside `onDecode`.
- An option passed as `undefined` or `null` gives the default, instead of for example
  keeping the camera on in a hidden tab.
- Firefox no longer reports every camera as slow.
- A worker file of your own with only `import 'qr-camera-scanner/worker'` is no
  longer empty after the build (with Parcel, use the default worker).
- `repeatQuietMs: Infinity` reports each code once, instead of on every read.
- The camera also turns off when the reader cannot load while scanning is paused.
- Calling `start()` again brings back the picture of a video that was taken out
  of the page and put back.
- After `stop()`, `start()` and `onError` no longer report a camera the user
  refused.
- `scanImage` gives an error for a picture that is too large for the reader,
  instead of an empty code.
- A camera chosen between a quick `stop()` and `start()` is the one that opens.
- `isTorchOn()` no longer says the flash is on when a reopened camera refused it.
- Importing the package no longer fails in some bundles made with esbuild.
- The README and the guide say which setting Vite 7 (and older) and Parcel need.
  The README example also builds with older Vite versions.
- When one of the reader's files does not load, the error says what to do.
- The React and Vue examples in the guide show a message when the reader cannot
  load.
- The scan box is right for a video with a border or padding.
- Stopping an old scanner no longer blanks the video of a newer one on it.
- Zoom and flash work after switching to a camera with less zoom, and the zoom
  stays when a reopened camera refuses the flash.
- A back camera with "Surface" in its name is no longer taken for a front camera.
- `onDarkChange` looks at the whole scan area in older browsers too, not only at
  its edge.
- The licences of three more libraries inside the reader are included.

## 0.3.0 (2026-12-02)

- Read every code in a photo, screenshot or uploaded file, without a camera
  (`scanImage(file)`).
- Big photos are scaled down to 2048 pixels before reading (`maxSide`,
  `Infinity` for full size).
- For many pictures in a row, one `ImageScanner` loads the reader only once.

## 0.2.0 (2026-12-01)

- Without a drawn box, the whole camera picture is read, so codes near the
  edge are found too. To read only the middle as before:
  `centerRegionShare: 2 / 3`.
- Tell when the camera itself is slow (`onSlowChange`), for example on phones
  with battery saver on.
- A comparison with other scanners, in the README.

## 0.1.1 (2026-11-28)

- Published straight from GitHub: npm now shows that each version was built
  from this repository's code. No changes to how the scanner works.

## 0.1.0 (2026-11-28)

First release.

- Scan QR codes and other barcodes with the camera, without making the page slow or jumpy.
- Read only the codes inside a box you draw over the camera picture.
- Switch cameras, use the flashlight and zoom, where the phone supports them.
- Report a code once while it is held up, instead of on every frame.
- Tell when it is too dark to read.
- Explain camera problems in your own words.
- Turn the camera off when the page is hidden, and back on when it is shown.
- Optional statistics, to find out why scanning is slow on a phone.
- A demo page, a guide for switching from other scanners, and a guide for AI assistants.
