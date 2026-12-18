# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

NegativeConverter is a browser-based film negative to positive converter. It processes scanned film negatives entirely client-side (no server uploads) with real-time adjustments. The application has a 1980s cyberpunk aesthetic and supports Chinese, English, and Japanese.

The same web app (`negative2positive/`) ships on every platform but Android:

- **Web**: https://negative-converter.tokugai.com (Vercel).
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
履歴・一括書き出し・裁切時の色解析・ピクセル字体・クロスオリジン分離を検証する。
`main.js`、パイプライン、画面構成を変更したら実行する:
```bash
npm run test:smoke
```

CI (`.github/workflows/desktop-ci.yml`) runs all three on every pull request
beside the four-platform Tauri build, as parallel jobs: the unit suite with
the web build, the Rust tests, and the smoke in six shards (`SMOKE_SHARD=k/6`,
planned from the smoke modules' weights in `scripts/smoke-test.mjs`;
`SMOKE_PLAN_ONLY=1` prints the plan). A local `npm run test:smoke` still goes
through every module in order.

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
├── index.html                  # App shell + DOM markup (SEO pages: guide.html etc. alongside)
├── vite.config.js              # Multi-page Vite build (app + SEO pages)
├── src/
│   ├── app/main.js             # Studio composition and lifecycle
│   ├── app/i18n.js             # zh/en/ja translation dictionary (data-i18n keys)
│   ├── app/*.js                # Controllers, settings and state with colocated tests
│   ├── runtime/                # Browser features and worker lifecycle
│   ├── codecs/                 # Scanner and RAW I/O, file formats and encoders
│   ├── analysis/               # Film, crop and capture measurements
│   ├── inference/              # On-demand ONNX sessions and model selection
│   ├── styles/app.css          # All app styles — 1980s retro theme, design tokens in :root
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
- **Fonts**: Fusion Pixel 12px proportional の WOFF2 を `src/assets/fonts/fusion-pixel/`（ハッシュ付き `/assets` で配信）、ライセンスを `public/fonts/fusion-pixel/` に同梱。UI は `scripts/build-ui-fonts.mjs`（Vite プラグイン、`subset-font`）が dev/build 開始時に生成する言語別サブセット（git 管理外の `src/assets/fonts/ui/`）で表示し、原字体はその後ろのフォールバック。英字・CJK 対応、CDN 不要、Tauri オフライン対応。

### UI Theme
Studio が唯一の画面。旧 `workspace=classic` パラメーターも同じ画面を開く。
`negative2positive/src/styles/studio.css` の中立的なダークグレーと暖色アクセントを使う。
`pixel-fonts.css` で英字・CJK のピクセル字体を指定し、基本 12px、見出し 24px / 36px とする。
`studio-pixel.css` は方角の部品と `steps()` の 8-bit 動作を担当。写真の描画にピクセル化を適用しない。
旧ヘッダー・フッター・段階ガイド・表示モード切替の DOM は削除済み。再導入しない。
空状態の `canvasTransformWrapper` はレイアウトから外し、アップロード欄を押し出さない。
ブランド名は NeoAnalogLab。既存の共用コントロール・画像処理・履歴・一括処理を再利用し、旧画面への分岐を追加しない。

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
that entry the stage is the automatic colour correction, and the user's
choice: off for a new photo, switched per photo by the Edit pane's "One-click
color correction", and for every photo of the roll and the ones added later
by "whole roll" under it (measured once per conversion source; it replaces
the automatic gray point, which comes back when it is switched off). The tab
and its controls appear only in the explicit expired-roll session, whose
photos start corrected. A positive in edit mode keeps it off outside the
expired-roll session (its export stays the source). While it is on, a locked
frame of a colour roll whose dye layers aged apart also converts through the
roll's layer curves (`src/pipeline/layerCurves.js`, measured by the roll
analysis, applied with the film-base compensation), so the switch converts
the photo again before the rescue is measured. See `docs/expired-film-rescue.md`.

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
"Split selected" in the batch tools cuts the pictures of scans that hold a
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
