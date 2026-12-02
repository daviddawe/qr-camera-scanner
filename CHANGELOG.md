# Changelog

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
- A comparison with other scanners, in `bench/`.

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
