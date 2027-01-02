# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

NegativeConverter is a browser-based film negative to positive converter. It processes scanned film negatives entirely client-side (no server uploads) with real-time adjustments. It looks like the places film is handled in (a light table, a darkroom) and speaks Chinese, English and Japanese. The rule for every feature: automatic first, one press to correct, no control the user has to learn before the photo looks right.

The same web app (`negative2positive/`) ships on every platform but Android:

- **Web**: https://negative-converter.tokugai.com, a Cloudflare Worker with static
  assets that is deployed by hand from `cloudflare/` (`cloudflare/README.md`).
- **Direct download**: Windows (`.exe`, `.msi`), macOS 10.15+ (`.dmg`) and
  Linux (`.AppImage`, `.deb`, `.rpm`, plus a `legacy-glibc235` AppImage for
  older distros), on GitHub Release + R2; they update themselves in-app
  (`docs/desktop-updater.md`).
- **App Store**: one record, Apple ID `6797694070`, bundle ID
  `com.neoanaloglab.negativeconverter`, universal purchase: the Mac App Store
  since 2026-08-12, iPhone and iPad (iOS 17+) since 2026-11-01.

So the Studio runs in browsers, WebView2 (Windows), WKWebView (macOS, iOS) and
WebKitGTK (Linux): a new web API has to work in all of them, and a feature only
some shells have is gated on the native shell's platform query, never on the
user agent (`docs/ios-p1-platform.md`).

## Development

This project now uses **Vite** for web dev/build and Tauri for the desktop and
iPhone/iPad apps.

Merging to `main` auto-releases the desktop app (GitHub Release + R2), and —
when the App Store secrets are configured — builds, uploads, and submits the
Mac App Store version too (see `docs/mas-release.md`). The direct-download
builds then update themselves in-app from `updater.json` on R2
(`docs/desktop-updater.md`); the App Store build is compiled without the
`updater` cargo feature. The same merge submits the iPhone/iPad app for
review when it changed the app and Apple is not still reviewing the previous
iOS version; otherwise the two-hourly schedule submits it later
(`docs/ios-release.md`).

Both store submissions carry a "What's New" built from the commits since the
store's previous version (`.github/scripts/store_changes.mjs`). Customers read
it, so a commit that changes the app ends its message with `Whats-New:` lines
in plain words about what they can now see or do (`Whats-New: none` when
nothing), and documentation, CI and test changes go in their own `docs:`,
`ci:` and `test:` commits, which never appear there. A squash merge keeps the
commit messages; don't replace them with `--body`, or the lines never reach
`main`.

Run locally:
```bash
npm ci
npm run dev:web
```

Build web assets:
```bash
npm run build:web
```

Run tests (standalone Node assert scripts, colocated as `*.test.mjs` under
`negative2positive/` and `scripts/perf/`, plus
repo-wide consistency checks: SEO heads and FAQ structured data over the static
pages, pinned dependency versions, and the two Vercel header configs). The
files run four at a time, each in its own process (`TEST_JOBS=1` for one
after another):
```bash
npm test
```

Rust unit tests for the desktop layer (URL validation, export path grants):
```bash
npm run test:rust
```

`src-tauri/Cargo.toml` pins the local wry patch through `[patch.crates-io]`
(#282, WebKitGTK memory pressure on Linux). When Tauri bumps wry, follow
[src-tauri/vendor/wry/NEGATIVE-CONVERTER.md](src-tauri/vendor/wry/NEGATIVE-CONVERTER.md).
Run `node scripts/check-pinned-versions.mjs` to catch unused or duplicate crates.

実際の Chrome / CDP で唯一の Studio 画面に画像を読み込み、自動変換・除塵・曲線・
履歴・一括書き出し・裁切時の色解析・字体・クロスオリジン分離を検証する。
`main.js`、パイプライン、画面構成を変更したら実行する:
```bash
npm run test:smoke
```

CI (`.github/workflows/desktop-ci.yml`) runs all three on every pull request
beside the four-platform Tauri build, as parallel jobs: the unit suite with
the web build, the Rust tests, and the smoke in six shards (`SMOKE_SHARD=k/6`,
planned from the smoke modules' weights in `scripts/smoke-test.mjs`;
`SMOKE_PLAN_ONLY=1` prints the plan). A local `npm run test:smoke` still goes
through every module in order; `SMOKE_UNITS="roll analysis,light table"` runs
the named ones, `SMOKE_WAIT_LIMIT=30` gives up on a wait after 30 s. A smoke
script reads state from the attributes listed in `docs/studio.md`, never from
the words on the screen, opens the page, drawer or menu of a control through
`scripts/studio-page.mjs`, and takes its film from photographs
(`scripts/film-frames.mjs`): a drawn gradient does not look like a photo to the
network that tells the kinds of film apart.

Interactive performance benchmark against the Lightroom-grade budgets of #229
(production build in its own worktree, trusted input, `scripts/perf/budgets.json`;
local or nightly on a real Mac, one heavy run at a time — see
`docs/performance-benchmark.md`). Child PRs of #229 attach its compare table:
```bash
npm run bench:interactive -- --quick
npm run bench:interactive -- --compare <baseRef> HEAD --scenarios s2,s4
```

When several agents or worktrees edit `negative2positive/` at once, the smoke
test cannot be trusted: the Vite dev server hot-reloads mid-run and it fails on
someone else's half-written file. Run it from an isolated `git worktree` with
its own `PORT`/`CDP_PORT` instead.

Known issues that were reviewed but not fixed are queued in
`docs/audit-backlog.md`; delete an entry when it is done.

The app is cross-origin isolated (COOP `same-origin` + COEP `require-corp` from
the Vite servers, both `vercel.json` files and the desktop app; one source,
`scripts/cross-origin-isolation.mjs`), so 16-bit planes can be shared with
workers without copies. A new cross-origin load must be a CORS request or come
with `Cross-Origin-Resource-Policy: cross-origin`, and a shared plane is never
written after it is published; see `docs/cross-origin-isolation.md`.

Batch export and the post-import roll analysis run several files at once
through `batchExportScheduler.js` (lane planning by cores/memory/file size,
in-order sinks, worker pools); see `docs/batch-export-pipeline.md` before
changing `processFileWithSettings` or the export loops.

Live demo: https://negative-converter.tokugai.com

## Architecture

### File Structure
```
negative2positive/
├── index.html                  # App shell + DOM markup
├── content/pages/*.mjs         # The words of the guides; scripts/generate-search-pages.mjs makes guide.html etc.
├── download.html, privacy.html # Written by hand, in three languages
├── vite.config.js              # Multi-page Vite build
├── src/
│   ├── app/main.js             # Studio composition and lifecycle
│   ├── app/i18n.js             # zh/en/ja translation dictionary (data-i18n keys)
│   ├── app/*.js                # Controllers, settings and state with colocated tests
│   ├── runtime/                # Browser features and worker lifecycle
│   ├── codecs/                 # Scanner and RAW I/O, file formats and encoders
│   ├── analysis/               # Film, crop and capture measurements
│   ├── inference/              # On-demand ONNX sessions and model selection
│   ├── styles/                 # main.css pulls in the app's; pages.css is for the pages around it
│   ├── pipeline/               # Conversion routing + adapters
│   ├── render/                 # Histogram/render services
│   ├── silvercore/             # Core conversion engine modules
│   ├── ui/                     # UI components (loading overlay)
│   └── workers/                # Export worker + full-res conversion worker + bridges
scripts/                        # run-tests.mjs, sync-web-dist.mjs, LUT derivation
scripts/perf/                   # bench:interactive harness, probe, budgets.json, fixtures
src-tauri/                      # Tauri desktop packaging
```

### Key Technologies
- **HTML5 Canvas / WebGL** for image rendering and manipulation
- **libraw-wasm** for RAW file decoding (CR2, NEF, ARW, DNG, RW2): since #302 a deterministic build with an optional multi-threaded module, vendored as `negative2positive/vendor/libraw-wasm` (`file:` dependency, rebuilt by `scripts/build-libraw-wasm.sh` from ybouane/LibRaw-Wasm#30) until upstream releases it. The desktop build also
  links the same LibRaw natively (`src-tauri/vendor/libraw`, built by `src-tauri/native/build_libraw.rs`,
  so `npm run test:rust` compiles it); `nativeRawDecoder.js` uses it only where its output is verified
  identical to the page's libraw-wasm (`docs/native-raw-decode.md`). Which decoder runs where (native,
  libraw-wasm's threaded build on pages with shared memory, `new LibRaw()`) and the RGB16 gates that hold
  them to the same pixels: `docs/raw-decoding.md`. A RAW whose embedded preview shows a film base clipped
  by the camera's matrix (orange without any blue) is decoded in camera colour instead, its whole roll with
  it (`src/codecs/rawColour.js`; same doc, "Camera colour"). Such a decode ends with a chroma pass that makes the
  starved red and blue follow green (`silvercore/util/starvedChroma.js`). `libraw-wasm` is pinned exactly; the native gate names
  that release
- **Web Workers** for non-blocking RAW processing and export encoding
- **png-rs** (Rust → WebAssembly, `wasm/png-decode`) for high-depth PNG input
- **zlib-rs** (Rust → WebAssembly, crate `wasm/png-deflate`) deflates the 16-bit PNG export's row bands (#301): `negative2positive/src/codecs/pngDeflateWasm.js` gives it pako's `Deflate` interface and falls back to pako. The modules (`png-deflate.wasm`, `png-deflate-simd.wasm`) are committed with their build info; rebuild with `bash scripts/build-png-deflate-wasm.sh` after changing the crate, its lockfile or the toolchain pin.
- **LibTIFF** (`wasm/tiff-decode`) for TIFF scans. **moxcms** (`wasm/icc-transform`) for RGB and grayscale profiles. UTIF and UPNG remain development oracles.
- **ONNX Runtime Web** loads model workers on demand. Keep browser models and runtimes on the same origin. See `cloudflare/README.md` for splitting large immutable assets.
- **OpenCV.js** (npm: `@techstark/opencv-js` 5.0.0) for automatic border detection / auto crop / auto rotation, crop-colour and expired-film analysis, dust inpainting, lab match and multi-shot alignment. Two builds ship (#292): the package's scalar module (split into wasm + glue at build time by `scripts/opencv-assets.mjs`) and a WASM SIMD build of the same OpenCV tag in `negative2positive/public/codecs/opencv-simd.*`, made by `scripts/build-opencv-js.sh` (OpenCV 5.0.0, Emscripten 6.0.4 pinned). The page picks one per session with a `WebAssembly.validate` v128 probe (`?opencvSimd=0` forces scalar), compiles it once and hands the module plus the variant to every OpenCV worker (`src/runtime/opencvRuntime.js`, `docs/cross-origin-isolation.md`).
- **Fonts**: National Park for Latin, Resource Han Rounded for Chinese and Japanese (`src/assets/fonts/studio/`, licences in `public/fonts/studio/`). `scripts/build-ui-fonts.mjs` (a Vite plugin) cuts them down to the characters of the app's texts when dev or build starts and stops when one is missing. Fusion Pixel (`src/assets/fonts/fusion-pixel/`) stays for the dot-matrix lettering of the film border only.

### Design
The page has two rooms. With nothing open it is a light table (`light-table.css`, `film.css`):
a bright ground, 35 mm film in its real proportions, a loupe that shows the photo. With a photo
open it is a darkroom (`workspace.css`, `panels.css`): a neutral grey ground, the print with its
white paper border, the controls on a grey card, the roll as a contact strip on black. Colour
belongs to the photos; the interface is grey, with a red pencil (`--pencil`) around the open frame
and the amber of edge print (`--edge-print`) for frame numbers. The tokens are in `tokens.css`.

- How the screen works (pages of the card, whom an edit is for, the state scripts read):
  `docs/studio.md`.
- One layout for every size (`app/studioLayout.js`, `studioFrame.js`): one bar, the strip below or
  beside the photo by the shape of the window, borders that can be dragged, a wide card in two
  columns. `compact.css` holds what is left for small windows. macOS 10.15 runs a WebKit of 2022:
  `:has()` and `aspect-ratio` are fine, container queries, the Popover API and subgrid are not.
- Text is plain and short: say what happens, no jargon, no “·” or “→” between words. It lives in
  `app/studioText.js` and `app/i18n.js`, always in three languages.
- The static pages lie on the same light table (`pages.css`). `scripts/site-images.mjs` and
  `scripts/appstore-screenshots.mjs` take their pictures from the running app.

### Edits, commands and agents
- “Edits apply to” is the one notion of scope: this photo, the photos picked, or the whole roll
  (`app/editScope.js`, `app/sharedEdits.js`). A control does not get an “apply to selected” of its own.
- `app/studioCommands.js` lists what can be done. A `title` makes a command findable (⌘K,
  `finder.js`) and gives it a key; an `about` makes it a tool for agents on the page
  (`pageTools.js`, `docs/page-tools.md`). Neither returns pixels: a thumbnail for a language model
  is an upload.
- Dropped files join the open roll wherever they land (`app/dropImport.js`).

### The Print Model
`colorModel: 'print'` is what new photos convert with (`silvercore/print/`, `docs/print-model.md`):
linear light over the clear film, dye layers separated, their contrast balanced, four greys placed
by a small network, a virtual paper. A roll agrees on its balance (`printRoll.js`). The looks
(`print-warm`, …) are variations of it. The older models stay for the recipes that name them, and
those must keep giving the same picture. `scripts/print-model/` makes the training data and fits
the networks; do not train on other people's film profiles (the reasons are in the doc).

### Geometry Chain
Transforms compose in one fixed order, and every path that rebuilds an image
must follow it: **base → rotation → mirror → crop**. `state.rotationAngle` is
measured on the unmirrored base, so an angle the user applies to a mirrored view
is stored negated (`storedRotationDelta` in `main.js`) — mirroring reverses the
sense of rotation. `state.cropRegion` is relative to the post-mirror
`originalImageData`. `rebuildGeometryFromBase()` is the reference
implementation; `restoreSettings` and the batch export path reproduce it.

### Expired Film Rescue
A separate entry (welcome button / menu) and Studio tab for aged rolls. It is
a post-conversion stage on the positive: `pipeline/expiredRescue.js` measures
fog, cast, crossover and exposure by density, and its colour table (over
luminance) plus shared tone curve run first in the Step-3 adjustment chain
(8-bit and 16-bit); `analysis/expiredRescueOpenCv.js` adds the OpenCV fog surface.
Negatives convert as usual first; positives are rescued directly. Outside
that entry the stage is the switch "Correct fading and casts" on the Print page:
off for a new photo, and made for whatever the edits apply to. It is measured
once per conversion source and replaces the automatic gray point, which comes
back when it is switched off. On a photo of the print model, whose own
measurement already places brightness and contrast, it corrects color alone, at
60 % (`ON_A_PRINT`). The tab and its controls appear only in the explicit
expired-roll session, whose photos start corrected. A positive in edit mode
keeps it off outside the expired-roll session (its export stays the source).
With an older model, a locked frame of a colour roll whose dye layers aged
apart also converts through the roll's layer curves
(`src/pipeline/layerCurves.js`), so the switch converts the photo again before
the rescue is measured. See `docs/expired-film-rescue.md`.

### What Kind Of Film
Color negative, slide, black and white negative or slide: what the rules see
(orange mask, clear film, gray), what a small network makes of the picture
(`analysis/filmTypeNetwork.js`) and what the neighbors on the roll are add up
as evidence (`analysis/filmTypeEvidence.js`, `app/rollFilmType.js`). A frame that
stays in doubt takes the likelier kind and is marked "to check". The recipe
keeps the evidence, so a roll is judged again when photos are added. See
`docs/folder-import-and-film-type.md`.

### The Base Of The Film
Where a scan shows film without a picture (beside the frame in its holder, at
the perforations, along the edge) the print model takes the base from there
(`app/clearFilmBase.js`, `analysis/rebate.js`), each frame its own; else it is
estimated from the picture. The older models keep the estimate.

### Camera Scan (tethered capture)
macOS and Windows desktop. The Leica M11 series was measured on the camera, on a Mac; other Leica bodies, Sony
(PC Remote) and Fujifilm (USB tether shooting) cameras are driven from
libgphoto2 and libfuji and are labelled Beta until they are measured too (`ptp::Dialect`), and on
Windows every camera is Beta: its transport has not been run on a camera (`tether::beta`). The camera
on one USB cable shows its live view converted in the phone scan's scan mode,
the app releases the shutter and the RAW lands in the watch folder and is
imported. Own PTP layer, no vendor SDK: `src-tauri/src/tether/` (ImageCaptureCore
transport on macOS, Windows Portable Devices on Windows, the dialects), `app/tetherCamera.js`, `openScan` in `main.js`.
Offered from the shell's `tether` capability. A camera is only reachable from an
app bundle (`npx tauri build --debug --bundles app`, not `tauri dev`), and the
App Store build needs `com.apple.security.device.usb`. See
`docs/tethered-capture.md`.

### Roll Flat Field
A roll analysis also measures the light the roll was scanned on, from the
frames' own unexposed film (`pipeline/rollFlatField.js`): an underexposed roll and
frames with deep shadows show it. It becomes one flat-field map per sitting in
`state.flatFields` (`stats.roll`, applied through the frames' own transfer
curve, `map.transfer`), named by each frame's `flatFieldId` and saved with the
project. A roll that shows too little unexposed film but the bare light
through its perforations gets its field from that light
(`analysis/bareLightField.js`); a roll that shows neither is left as it is. A photo
switches it off as `off:<id>`, and a copied look never moves it between
photos. The blank-frame flat field of the Retouch tab is unchanged. See
`docs/camera-scanning.md`.

### Several Pictures On One Scan
A scan of a strip or of several strips is recognized on import
(`analysis/stripPictures.js`, `pictureCuts.js`): the colors are measured on one
of its pictures and a notice offers to make a photo of each. "Split scans into
single pictures" in the menu cuts the pictures of scans that hold a
grid of them into photos of their own: the lines are found over the selected
scans together (`analysis/scanCells.js`), each picture is cut from the full decode
with the scan's bare light taken out (`analysis/scanCellPlanes.js`), and a
negative's pictures are developed there into positives
(`analysis/scanCellDevelop.js`: densities over the rebate's base, the roll's
curves from all its pictures, a tone per picture) and queued as 16-bit PNGs
in Edit only mode (`splitSelectedScans`). The queue item's `scanCell` keeps
frame detection and flat fields off it; the project records it, and the
roll's curves, and cuts the pictures again from the scans
(`restoreScanCells`). See `docs/scan-cells.md`.

### China mainland App Store
Copies from that store (Mac, iPhone, iPad) run without the generative repair
model: the company declares to Apple that the app offers no AI-generated content
there. The shell asks StoreKit (`src-tauri/src/storefront.rs`) and reports
`capabilities.aiRepair`; `app/plainRepair.js` then repairs with OpenCV. A new
feature that generates content must ask `aiRepair` too. See
`docs/mas-release.md`, "China mainland".

### Focus Recovery
A slider on the Retouch tab for photos shot slightly out of focus: a
deconvolution of the luminance (damped Richardson-Lucy with a Gaussian of the
frame's own excess blur), run on the GPU (WebGL2, R32F, tiles of 2048 px) as a
stage after the repairs and before Step 3. It is the one place where the GPU
produces exported pixels, and it has no CPU path (about 100 s per 60 MP frame
against 2 s): `render/focusRecovery.js`, `app/focusStage.js`,
`docs/focus-recovery.md`. Readers of the processed frame ask
`focusStage.sourceOf(frame)`; test harnesses that run editor code pass
`INERT_FOCUS_STAGE`.

### Rendering Strategy
The app keeps dual-path rendering behavior:
1. **Preview path** for responsive slider feedback.
2. **Full-resolution path** for export correctness.

### Image Processing Pipeline
1. Local file → format detection → decoder → ICC normalization for tagged PNG/TIFF scans
2. Color inversion (negative to positive)
3. Transformations: Rotation → Cropping → White Balance
4. Color adjustments: Temperature, Tint, Vibrance, Saturation, CMY channels
5. Encode locally to JPEG, PNG, TIFF or DNG

### Color Space Conversions
The codebase includes RGB ↔ HSL and RGB ↔ CMY conversions applied per-pixel during adjustments. These functions exist in both preview and full-res update paths.

## Supported Formats
- Standard: PNG, JPG/JPEG
- 8/16-bit PNG and TIFF scans
- RAW: every camera RAW LibRaw 0.22 decodes — CR2/CR3/CRW (Canon), NEF/NEFX/NRW (Nikon), ARW/SRF/SR2 (Sony), RAF (Fujifilm), RW2/RAW (Panasonic), ORF (Olympus/OM System), PEF (Pentax), DNG (Adobe) and more. One list, `negative2positive/src/codecs/importFormats.js`, feeds the pickers, the queue filter, RAW routing and the panels; `index.html`, `addFilesToQueue` and the desktop watch folder (`src-tauri/src/import_folder.rs`) repeat it and `importFormats.test.mjs` keeps them equal
- iPhone DNG and ProRAW with a CFA or LinearRaw IFD go to LibRaw, including files with a full-size JPEG in IFD0
