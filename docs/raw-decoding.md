# RAW decoding paths and cross-origin isolation (#264)

Every RAW decode goes through one seam, `loadRawFile` in
`negative2positive/src/codecs/rawFileLoader.js`. It picks one of three decoders,
all of which run LibRaw 0.22.3 with the same settings
(`librawDecodeSettings()`), and hands the result to the same post-decode pass
(packing, the sensor-defect pass, the 8-bit mirror; `rawPostDecode.js`).
Where more than one decoder can run, they are held to the same pixels, so
the choice changes only how fast the exact image arrives. The two detailed
pages are `docs/native-raw-decode.md` (the desktop's native LibRaw) and
`docs/cross-origin-isolation.md` (the headers, shared planes, threads).

## Which decoder runs

```
loadRawFile ── createRawDecoder (nativeRawDecoder.js)
                 │ desktop, gate passes ─► native LibRaw in the shell
                 │                          └ any other failure ─► the libraw-wasm row below
                 └ otherwise ─► createLibRaw (librawRuntime.js)
                                  │ shared memory + LibRaw.features.threads ─► new LibRaw({ threads })
                                  │                                   └ did not start ─► new LibRaw()
                                  └ otherwise ─► new LibRaw()
```

| where | decoder | threads | when it cannot decode |
|---|---|---|---|
| desktop app whose native LibRaw passes the gate (`NATIVE_RAW_PARITY`: the pinned libraw-wasm release and the platform it was verified on; macOS arm64 for 0.22.3) | native LibRaw 0.22.3 with OpenMP, in the app process | every core; 2 for a background lane | LibRaw rejects the file (unsupported, corrupt, too big): the embedded JPEG, no second LibRaw attempt. Anything else (IPC, transfer, a step timeout, memory, lossy DNG, other settings): libraw-wasm below, with the same bytes and settings |
| a page with shared memory (`crossOriginIsolated` **and** `SharedArrayBuffer`) and a libraw-wasm that ships the threaded build (`LibRaw.features.threads`: the vendored build since #302, not 1.6.0) | libraw-wasm's threaded build, `new LibRaw({ threads })` | min(cores, 8); 2 for a background lane | an instance that does not start (its worker, pthread pool or 4 GB shared memory; `runtimeInfo()` rejects or does not answer in 8 s) decodes on `new LibRaw()` instead, before any bytes are handed over, and the page stops asking for threads |
| everywhere else | `new LibRaw()`, exactly as before #264 | 1 | as before |

The interactive sensor preview uses one WASM thread. The full decode
retains the normal native and threaded selection. For a threaded scan at
most 8 MP with a re-readable source at most 40 MiB, a 12-second demosaic
stall releases the threaded decoder. The worker rereads the original
Blob and replays the same settings on a single thread under the original
loader timeout. The retained settings do not keep a second copy of the RAW.

A DNG containing a CFA or LinearRaw IFD goes to LibRaw even when the primary
IFD holds a full-size Apple preview. An Apple file without a detectable
sensor IFD can still use the LibTIFF scan route. A request with
`requireSensor` disables that shortcut, the heavy IIQ shortcut and embedded
JPEG recovery. Interactive two-stage imports set it for a confirmed mosaic
to keep the 8-bit preview out of full-resolution exports.

For callers that allow an embedded preview, no image (the HE-compressed NEFs) or a decode
timeout gives the embedded JPEG (8 bits), and un-demosaiced output the same;
a post-decode worker that dies holding the pixels too. A libraw-wasm worker
that fails (its script refused, or an error escaping it) takes the timeout's
path at once: `librawRuntime.js` watches every instance's worker, disposes a
failed one and rejects its calls with the loader's timeout code, where
libraw-wasm 1.6.0 left `open()` to wait out its 30 s (#229 review R2-046).

Embedded JPEG fallback admission uses the extracted preview dimensions after
any source reread, including a RAW-open timeout before metadata. The same
gate runs at the JPEG worker's ready/transfer boundary and before a browser
retry; foreground work may have arrived during either wait. IIQ's preview
shortcut uses this path too. Abort and admission errors propagate without
starting another decoder. This preserves the existing 8-bit fallback pixels.

One flag caps a background lane on either decoder: `loadFileToImageData`'s
`priority: 'background'`, which only the background lanes pass: roll
analysis, the prefetch and the shared decodes the editor adopts, and
light-table tiles. While they decode, the photo on screen keeps the cores.
Export All's decodes (`processFileWithSettings` and the decode-ahead
`prepare`) run at `'user'` priority, uncapped.

What each target runs today (the vendored deterministic build
`1.6.0-deterministic.45b40c0.raw0223`, native on macOS arm64):

| target | isolated | SharedArrayBuffer | RAW decoder |
|---|---|---|---|
| Chrome, Vite dev/preview (and the production site, same headers) | yes | yes | the threaded build, `new LibRaw({ threads })`: min(cores, 8), 2 in a background lane |
| Intel macOS and iOS | varies | varies | WASM pending native parity checks with 0.22.3 |
| Apple Silicon desktop (WKWebView, `tauri://localhost`) | the flag says yes | **no** | native LibRaw on every core (2 for a background lane); a failure that is not the file's own decodes the same bytes with the build's single-threaded module, `new LibRaw()` |
| Windows WebView2, Linux WebKitGTK | not checked | not checked | `new LibRaw()` (or threaded, if they turn out to share memory); native is not built on Windows and not verified on Linux |

## Output

- **Thread counts and builds.** LibRaw's parallel regions write disjoint
  pixels except in the X-Trans demosaic, its X-Trans half-size copy and the
  DHT demosaic; both the native decoder and libraw-wasm's threaded build
  develop those on one thread. Native RGB16 at 1, 4 and 8 threads equals the
  deterministic libraw-wasm build's, single-threaded and threaded, on every
  fixture (three toolchains; `docs/native-raw-decode.md`).
- **The one flagged change.** The deterministic libraw-wasm (#264 part B:
  no `-ffast-math`, `-ffp-contract=off`, musl's libm functions bundled) decodes
  differently from 1.6.0, whose `-ffast-math` both made its output depend on
  the toolchain and turned samples at the auto-bright white point black for
  about one white point in seven. It reached the app with #302 (the
  vendored build), flagged in that release's notes. RGB16 against 1.6.0 (the
  app's settings, 16 bits):

  | file | size | differing samples | differing pixels | max difference |
  |---|---|---|---|---|
  | `_DSC3111.NEF` (Nikon Z f, 10.7 MP) | full | 13,949 of 32,064,000 | 12,159 | 1,656 |
  | `_DSC3111.NEF` | half | 2,633 of 8,016,000 | 2,633 | 17 |
  | `_DSC5290.dng` (Sony ILCE-7M2, 24 MP) | full | 2,152 of 73,011,456 | 769 | 8,155 |
  | `_DSC5290.dng` | half | 114 of 18,252,864 | 114 | 65,535 (1.6.0's black white-point samples) |
  | `L1009967.dng` (Leica M11, 60.4 MP) | full | 14,619 of 181,260,288 | 5,013 | 1,723 |

  The M11 row was measured in Node through the real dist files (#302): the
  vendored build's single-threaded module and its threaded module at 1, 4
  and 8 threads give one RGB16 hash (`be64623a95441caa…`).

## Camera colour

Every RAW is decoded to sRGB through the camera's matrix, with one exception
(`codecs/rawColour.js`). A colour negative's orange base under a white light is
a saturated colour. Where the scan was exposed for the light and not for the
film (bare light in the frame: perforations, the gap beside a strip), the
base sits low on the scale and the matrix gives its blue a negative value,
which the decode clips to zero. On the roll this was found on (33 Leica DNGs
of Vision3 500T, scanned with their perforations) the film base read
R 24225, G 11353, B 595 of 65535 and blue had no density at all in the thin
parts of every frame; nothing after the decode brings that back, and the
roll's layer curves (`docs/expired-film-rescue.md`) were refused.

Such a file is decoded with `outputColor: 0`: the channels as the sensor
recorded them, white-balanced as before, without the matrix. The same roll
then reads B 3775 at the base and its layers are measured. Colours are
lower in saturation than through the matrix; a negative is inverted channel
by channel either way.

- **Decided before the decode, from the embedded preview.** The camera's own
  JPEG shows the same clipping. `probeRawColour` reads the smallest preview
  through `rawEmbeddedPreview.js` (a few kilobytes of the file) and takes the
  share of its lit pixels that are orange or red without any blue
  (`starvedShare`); from 35 % the preview shows a clipped base. On that roll
  the share is 74 to 91 %.
- **One roll, one decode.** `settleRawColour` lets the file and up to six
  photos spread through the queue vote; from 30 % of them (and two photos,
  where there are two) the whole queue is camera colour, a dense frame
  included, which shows little of the base. Otherwise the file is sRGB. A
  file without a usable preview does not vote and is sRGB by itself.
- **Kept.** The choice is held per file (name and size) for the session and
  written to the project file (`files[].rawColour: "camera"`). Every photo
  of a project without the field is pinned to sRGB when the project is
  opened, so a recipe measured on an sRGB decode keeps that decode; this
  covers every project saved before camera colour existed.
- **Where.** `loadRawImageData` / `loadRawImageDataPreview`
  (`imageFileLoaders.js`), the four call sites' common path, add
  `cameraColour` to the decode's options; `librawDecodeSettings` turns it
  into the output colour. The native decoder reproduces the sRGB settings
  only (`nativeDecodeOptions` returns null for anything else), so
  camera-colour files decode with libraw-wasm.
- The store key of the display proxies hashes `rawColour.js`
  (`scripts/display-proxy-hashes.mjs`).

### Starved chroma

The same scans leave the film low on the sensor's scale, and its blue
record lowest (the base passes little blue): what blue shows of the
picture is mostly sensor noise, which the conversion turns into coloured
speckle. A camera-colour decode therefore ends with
`quietStarvedChroma` (`silvercore/util/starvedChroma.js`, after the defect
pass in `rawPostDecode.js`): a guided filter on the logs of red and blue
with green as the guide. Structure the three channels share stays; noise
that green does not have goes. Green is not touched, so the film's grain
stays where the picture is carried.

- Windows of 13 px for blue and 5 px for red on a 60 MP frame, scaled
  with the frame's width; structure below a variance of 0.0021 (blue) and
  0.0012 (red) of the natural log counts as noise.
- The coefficients are computed on a grid reduced by `starvedChromaStep`
  (4 at 9536 px, 2 at half size) and applied at full size: 1.8 s and a few
  planes of a sixteenth the frame's size for 60 MP.
- On that roll the fine structure of blue (log, against a 9 px mean) falls
  from 0.29 to 0.12 and its part that green does not share from 0.24 to
  0.04; edges and patches of another colour keep their place.
- The roll lane's frame worker runs the same step
  (`rollFrameWorkerClient.js`, `rollFrameTask.js`). sRGB decodes never do.
- A decode asked for with `rawChroma` skips it: the split of a scan into
  its pictures reads densities off the plane and quiets the layers itself,
  at full size (`docs/scan-cells.md`, "Developing").

Tests: `starvedChroma.test.mjs`.

A RAW without an embedded JPEG cannot vote on its own, but can inherit
camera colour from its roll. A positive with saturated reds over 35% of
its lit area can also look like a clipped film base. Studio has no manual
switch for that decision. TIFF, PNG and JPEG scans have no camera matrix
to leave out.

Tests: `rawColour.test.mjs`, `node scripts/smoke-test.mjs --raw-colour-only`.

### Scanner DNGs

SilverFast can store a linear RGB negative alongside a small primary
image, a reduced RGB preview and a separate infrared plane. The
[header reader](../negative2positive/src/codecs/silverFastDng.js) checks
the DNG version, the linear raw photometric tag, the SilverFast software
tag and the original LaserSoft scan frame. A colour-negative hint is only
used when the ordinary detector would report no mask. It cannot override
an explicit film choice, DX evidence or a monochrome reading.

`rawColour: "scanner"` means an sRGB decode with a conditional
[blue-channel pass](../negative2positive/src/silvercore/util/scannerBlue.js).
The pass measures the residual of blue relative to green, checks channel
range, correlation and local detail, and uses a rolling window of at most
seven rows. It skips clipped blue and strong green edges. The original
file is never changed. This cannot recreate lost colour information.

The choice is local to that frame. A camera roll can vote before the
first read of another file. Only an unread DNG can revise that vote on
seeing a scanner header, even if the project was saved in between
(`rawColourPending: true`). Older project entries without a choice or
this marker keep their previous sRGB pixels. A confirmed camera or
scanner choice also stays pinned. Studio regenerates project thumbnails
from the previous renderer.

`npm run test:promotion` verifies both the current and legacy paths
with a generated DNG and an actual project download and reopen. For a
local full-size scan, run `node scripts/bench-scanner-blue.mjs scan.dng`.
It compares a new import with an explicit sRGB import followed by one
pass. It checks full-frame digests and reports a local high-frequency
statistic. See the [metric and limitations](imaging-pipeline-v2.md#silverfast-扫描底片).

## Gates

| gate | what it holds | how to run |
|---|---|---|
| `src-tauri/native/wasm-parity-hashes.json` | per fixture: RGB16 SHA-256 of 1.6.0 and of the deterministic build, full and half size; the metadata the page reads; the HE-compressed NEFs' embedded-JPEG result at 1703835 | the reference for both gates below |
| native parity (`src-tauri/src/native_raw/parity_tests.rs`) | native RGB16 at 1, 4 and 8 threads equals the deterministic build's hashes; the plane equals `packRGBToImage16(dcraw_make_mem_image())`; the metadata; the HE NEFs fail in `unpack` | `npm run test:rust` (uses the fixtures at the worktree root when present) |
| WASM RGB16 gate (`scripts/raw-decode-gate-smoke.mjs`) | the libraw-wasm the page runs decodes each file to its build's hashes: `new LibRaw()`, the threaded build at 1, 2, 4 and 8 threads, and both on a page without isolation; the HE NEFs yield no image on any build and the loader returns their 1703835 embedded JPEG | `RAW_DECODE_GATE_FILES='["/abs/a.NEF", …]' npm run test:smoke -- --raw-decode-gate-only` |
| loader parity (`--raw-parity-only`) | the loader's planes (after the defect pass) against a recording from 1703835 | `RAW_PARITY_FILES=… RAW_PARITY_EXPECTED=/abs/hashes.json` (record with `RAW_PARITY_RECORD=1`) |
| `scripts/check-pinned-versions.mjs` (`npm test`) | `libraw-wasm` is declared exactly and installed as `LIBRAW_WASM_VERSION`, the release the native gate names | `npm test` |

**A local libraw-wasm build (tests only).** `LIBRAW_WASM_DIST=/abs/dist`
makes the Vite dev server resolve `libraw-wasm` to that directory (a built
package's `dist/`), so every smoke step, the gate above all, runs against an
unreleased decoder. `vite build` and `vite preview` ignore it, and `npm test`
always uses the installed package.

## Original deterministic build (#302, LibRaw 0.22.1)

Upstream has not released ybouane/LibRaw-Wasm#30, so the app builds it
itself: `scripts/build-libraw-wasm.sh` vendors the PR's head (commit
`45b40c0`) as `negative2positive/vendor/libraw-wasm`, which `package.json`
depends on as `file:negative2positive/vendor/libraw-wasm`
(`negative2positive/vendor/libraw-wasm/README.md`). Of the steps a release
of the deterministic build needs:

1. Pin it: done. `LIBRAW_WASM_VERSION = '1.6.0-deterministic.45b40c0'`;
   `check-pinned-versions` reads a `file:` dependency's version from its
   own `package.json` and the lockfile's link.
2. The WASM gate on the fixtures: passed. Every fixture decodes to the
   deterministic hashes recorded here, single-threaded and threaded at 1,
   2, 4 and 8 threads, isolated and not; the HE NEFs yield no image.
3. The M11 DNGs: `L1009967.dng` is in the gate (recorded with
   `RAW_DECODE_GATE_RECORD=1`, full and half size; every configuration
   identical). The rest of the 2026-09-23 roll can be added the same way.
4. Native parity: done on macOS arm64 (`npm run test:rust` with the
   fixtures and the M11 DNG) and x86_64 (under Rosetta 2;
   `docs/native-raw-decode.md`), and `NATIVE_RAW_PARITY.librawWasm` names
   the build: macOS decodes natively.
5. The output change is flagged in the release notes of #302's release.

On an isolated web page the threaded build runs at once: the page needs
no change. When upstream publishes #30, compare its `dist/` with the
vendored `BUILD-INFO.txt` and go back to the npm package (the vendored
README has the steps).
