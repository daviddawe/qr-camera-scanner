# AGENTS.md

House rules for anyone changing this repository: people and AI coding
agents alike. Read this before you edit anything.

(Using the package in your own app instead? Read `README.md`, and
`llms.txt` for the full reference.)

## What this is

`qr-camera-scanner`: a browser library that scans QR codes and other
barcodes with the camera without freezing the page. Decoding runs in a
Web Worker (the browser's `BarcodeDetector`, else ZXing-C++ WebAssembly).
No UI, no framework, one runtime dependency (`barcode-detector`).

## Commands

Development needs Node 22.12 or later.

```sh
npm install
npm run check                    # lint + type check + tests: must pass before you finish
npm test                         # unit tests only
node --test test/camera.test.js  # one test file
npm run demo                     # demo on a local dev server (open the address it prints)
npm run demo:build               # demo into demo/dist
```

## Where things are

| Path | What |
|---|---|
| `src/scanner.js` | `QrCameraScanner`: camera lifecycle and read loop |
| `src/camera.js` | opening streams, constraints, facing mode |
| `src/decoder-client.js` | page side of the worker: start, requests, timeouts, failure |
| `src/decode-worker.js` | the worker: native detector or ZXing, brightness |
| `src/frame-grabber.js` | copying the scan area out of a frame |
| `src/scan-image.js` | `ImageScanner` (one worker for many pictures) and `scanImage()` (one picture): every code in a still picture |
| `src/worker-source.js` | where the worker and `.wasm` come from by default (shared by the scanner and `scanImage`) |
| `src/region.js`, `repeat.js`, `darkness.js`, `slowness.js`, `stats.js`, `errors.js`, `defaults.js` | small single-purpose modules |
| `src/index.js` | public exports only |
| `src/index.d.ts` | the public API (see "The public API") |
| `test/*.test.js` | unit tests (`node:test`), with fakes for camera, video and worker; `scanner-proxy.test.js` checks the scanner through reactive Proxies |
| `test/types/usage.ts` | compile check of `index.d.ts` |
| `scripts/copy-wasm.mjs` | copies and verifies the ZXing `.wasm` |
| `demo/` | the demo page (not published to npm) |
| `bench/` | speed and reliability benchmark against other scanners (not published to npm; see `bench/README.md`) |
| `llms.txt`, `MIGRATING.md` | full usage guide; switching from other scanners |
| `.github/workflows/` | `ci.yml` (checks, demo on GitHub Pages), `publish.yml` (npm releases) |
| `LICENSE`, `THIRD_PARTY_LICENSES` | MIT; licences of the bundled ZXing code |

## Before you start

- **Verify, don't guess.** Read the code (and run it) before you describe
  or change how something works.
- **Check it doesn't exist already.** Search `src/` and `llms.txt` before
  adding a helper, option or method.
- **One source of truth.** Every concern lives in one place: options and
  their defaults in `src/defaults.js`, camera handling in `src/camera.js`,
  worker messaging in `src/decoder-client.js`. Extend that place; never add
  a second copy of a list, default or rule somewhere else. A new module is
  fine for a new concern; add it to the table above.
- **Bigger changes start as an issue** (a new option or method, a new
  dependency, anything breaking):
  https://github.com/daviddawe/qr-camera-scanner/issues

## Code rules

- **Plain ES2022 JavaScript with JSDoc**, no build step for the library.
  Match the existing style: 4 spaces, single quotes, semicolons, LF line
  endings (`.editorconfig`). There is no formatter; ESLint checks
  correctness (strict equality, where `== null` is allowed to catch both
  null and undefined; no unused code) and braces on multi-line blocks.
- **Internal state uses `_name`, never `#private`.** Apps keep scanners in
  reactive state (Vue, Alpine, MobX), which wraps them in a Proxy, and
  `#private` access through a Proxy throws. `test/scanner-proxy.test.js`
  guards this. For the same reason, don't compare the library's own objects
  by identity (a Proxy and its target are not `===`); use a counter or id.
  Built-in browser objects (`MediaStream`, `Worker`) are not wrapped and
  may be compared.
- **Check that a browser API exists before using it** when support differs
  between the browsers listed in `llms.txt` ("Requirements"), e.g.
  `typeof video.requestVideoFrameCallback === 'function'`, camera
  capabilities, `OffscreenCanvas`. APIs every supported browser has (module
  workers, `requestAnimationFrame`) need no check.
- **The library never logs.** Errors go to `onError`. A user callback that
  throws must never stop the scanner.
- **No network access** besides loading the package's own worker and
  `.wasm`. Nothing goes to a CDN or any third party; nothing is stored.
- **The camera is never on without a reason.** Every code path that opens
  a camera must also release it on stop, destroy, failure, and while the
  page is hidden. Opening, switching and the torch reopen run through
  `_exclusive()`, a queue that lets one camera operation run at a time (a
  switch releases the old camera as part of its queued step). `stop()`,
  `destroy()` and the page being hidden release at once, outside the queue.
  Zoom and `applySettings()` only change settings on the open camera and are
  not queued.
- **No new runtime dependency** without discussing it first in an issue.
- **Named constants, not magic numbers.** A value a user may want to change
  becomes an option (default in `src/defaults.js`, documented); an internal
  limit becomes a named, commented constant.
- **No text for end users in `src/`.** The library returns facts (error
  kinds, `isDark`, stats) and apps word what users see, in their own
  language. Error messages inside `Error` objects are for developers and
  stay in English.
- **Comments say why, not what.** Every exported function, class and
  constant has a JSDoc comment where it is declared. Remove dead code instead of commenting it out, and don't leave
  comments about code that was removed.

## The public API

- The contract is `src/index.d.ts`, plus the two file entry points in
  `package.json` `exports` (`./worker`, `./zxing_reader.wasm`) documented
  in `llms.txt`. Everything else, including `_` members, is internal.
- Semantic versioning: new behaviour arrives as a new option or method
  whose default keeps today's behaviour (minor version); changing a default,
  renaming or removing anything is a breaking change (major version) and
  needs a `MIGRATING.md` note. Until 1.0.0, breaking changes may come in a
  minor version, but still get the note and a line in the changelog.
- When you add a parameter, give it a default rather than changing what
  existing calls do.

## What belongs in the library

- **Yes:** camera handling, reading codes, and facts about them (results,
  errors, darkness, statistics).
- **No:** anything the app should decide: UI, CSS, text for users, sounds,
  vibration, keeping the screen on. Apps do those in `onDecode` and the
  other callbacks. The library only touches the `<video>` it is given: it
  sets `muted` and `playsinline` (phones refuse to play a camera stream
  otherwise) and mirrors the front camera's picture with
  `video.style.transform`, because the scan area mapping depends on it.

## Changing behaviour

1. **Reproduce first.** For a bug, write the test that fails, then fix. For
   a new feature, write the test that describes it first.
2. **Prove the test guards the change:** undo the change temporarily (or in
   a scratch copy), run the test, see it fail, restore the change. Never
   commit the undone state. A test that passes either way is not done.
3. **Update every place that describes the behaviour**, in the same change:
   `src/index.d.ts` (and `test/types/usage.ts` if the API changed),
   `llms.txt`, `README.md` (only if someone trying the package for the
   first time needs it), `MIGRATING.md` (if it maps the changed call, or for
   a breaking change), `CHANGELOG.md`.
4. Run `npm run check`.

**A bug you can only see on a device** (a camera that stays on, a phone
that won't scan): the unit tests use fakes, so first try to express the
reported sequence of events with them (see `test/scanner-lifecycle.test.js`).
If you can't reproduce it, say so plainly, list what you checked and on
which device and browser, and don't claim a fix.

## Writing rules

- **README.md stays short and free of jargon.** Details belong in `llms.txt`.
- **CHANGELOG.md is for people:** one plain sentence per change, written
  for users of the package. Public option and method names are fine; file
  paths and internal names are not. Changes are released together with
  their commit, so new entries go straight under the coming version,
  `## X.Y.Z (YYYY-MM-DD)`, at the top; no "Unreleased" section.
- **llms.txt is the full reference.** Every claim must match the code; the
  types win if they ever disagree. Code examples must run as written.
- **Never overclaim.** Write "tested with X" only after testing it; say
  "not tested yet" otherwise. Soften what you cannot measure.
- No em dashes; plain words over technical ones.

## The demo page

- Mobile first: most people try it on a phone. Touch targets at least 44 px,
  nothing that only works on hover.
- Readable in light and dark mode (text contrast at least 4.5:1, button
  borders at least 3:1), with labels and live regions for screen readers.
- Plain language for visitors: no option names or technical terms in what
  the page shows.
- A new option only gets a demo control if it helps people try the package.

## Git

- Commit messages: `type(scope): what changed`, e.g.
  `fix(scanner): release the camera when start fails while hidden`.
  Types: `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `ci`. Scope:
  the module or area (`scanner`, `decoder`, `options`, `types`, `demo`,
  `docs`, `release`).
- Stage specific files (`git add <file>`), not everything at once.
- AI agents: don't commit, push, force-push, rewrite history or discard
  changes (`reset --hard`, `checkout --`, `clean`) unless the person who
  asked for the work tells you to. Leave changes you did not make alone.
- Never commit secrets (tokens, `.npmrc` with credentials, `.env` files).
- By contributing, you agree that your work is released under the MIT
  licence of this project.

## Before you finish

- [ ] `npm run check` passes.
- [ ] A behaviour change has a test, and the test fails without the change.
- [ ] Every document you updated in step 3 of "Changing behaviour" says the
      same thing as the code, and none of the others now contradicts it.
- [ ] Nothing that ships logs, calls the network, or keeps the camera on
      without a reason.
- [ ] Camera behaviour changed? The unit tests use fakes, so say which
      phone and browser you tried it on, or write "not tested on a device".
      (A phone needs HTTPS: deploy the demo or use an HTTPS tunnel.)
- [ ] `npm pack --dry-run` lists only the `files` in `package.json`. (It
      also re-copies `src/zxing_reader.wasm`; that file is generated and
      gitignored, so this is expected.)
- [ ] Don't weaken a test to make it pass; fix the code or explain why the
      test was wrong.

## For maintainers

### Releasing

1. In the same commit as the change: the `## X.Y.Z (YYYY-MM-DD)` entry in
   `CHANGELOG.md`, `"version": "X.Y.Z"` in `package.json` (and
   `package-lock.json`), and the version `llms.txt` says it describes.
2. `npm run check` and `npm pack --dry-run`.
3. After pushing, publish a GitHub release tagged `vX.Y.Z`. `publish.yml`
   checks the tag matches `package.json` and publishes to npm once a
   reviewer approves the `npm` environment.

The very first version is published by hand (`npm login`, `npm publish`),
because trusted publishing can only be set up for a package that exists.

### Release and CI rules

- Workflows pin every action to a full commit SHA. Update them on purpose,
  never to a moving tag.
- `publish.yml` keeps three jobs apart: check (dev tools), pack (runtime
  dependencies only, install scripts off) and publish (only that job can
  mint the npm token). Don't merge them or add steps that run project code
  to the publish job.

### The ZXing WebAssembly

`src/zxing_reader.wasm` is copied from `zxing-wasm` (as pinned by
`barcode-detector`) and checked against `EXPECTED_SHA256` in
`scripts/copy-wasm.mjs`. To update it: bump `barcode-detector` (exact
version), run `node scripts/copy-wasm.mjs`, check the new version upstream,
then update `EXPECTED_SHA256`, `EXPECTED_VERSION` and `THIRD_PARTY_LICENSES`
in the same commit. The build compiles other libraries in (see
`core/CMakeLists.txt` and `zxing.cmake` in ZXing-C++ at the commit it was built
from, and Emscripten's C library): each needs its notice there too.

## Security

Found a security problem? Don't open a public issue; see `SECURITY.md`.
