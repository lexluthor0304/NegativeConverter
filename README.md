# Negative Converter

Turns scans of film into finished photos: color negatives, black-and-white negatives and
slides, one photo or a whole roll. It runs in the browser and as an app, and your photos never
leave your device.

<p align="center">
  <img src="negative2positive/src/assets/light-table/app.webp" alt="Negative Converter with a roll of twelve photos open" width="100%">
</p>

- **Web**: [negative-converter.tokugai.com](https://negative-converter.tokugai.com)
- **Mac, iPhone and iPad**: [App Store](https://apps.apple.com/app/id6797694070)
- **Windows, Linux and a DMG for the Mac**: [download page](https://negative-converter.tokugai.com/download.html)

## How it works

1. **Drop in your scans.** Photos, a folder or a whole roll, anywhere in the window: camera RAW,
   TIFF, PNG, JPEG or HEIC. Drop more later and they join the roll.
2. **Look at the result.** The kind of film is recognized, the picture is found, cropped and
   straightened, the orange mask is taken off and the roll gets an even look. Photos that need a
   second look are marked.
3. **Press the one that looks right.** The Print tab shows your photo a little lighter, darker
   and towards each color, the way a printer finds the right filters. There are sliders too.
   “Edits apply to” decides whether an edit reaches one photo, a selection or the whole roll.
4. **Export** JPEG, PNG, TIFF with up to 16 bits, or a linear DNG; with a film border or as a
   contact sheet if you like.

`⌘K` (`Ctrl K`) finds every function by name.

Also in it: dust removal and a repair brush that run on your device, dodging and burning,
correction of faded and expired film, curves for each layer, lens correction, focus recovery, a
flat field for uneven light, matching a lab scan, 37 film characters, reading the code along the
edge of 35 mm film, metadata for film and camera, live scanning with a phone or a camera on a USB
cable, and project files that keep a roll with all its edits.

## Color

A scan is brought to linear light and divided by the color of the clear film. Its densities are
separated into the three dye layers, the contrast of the layers is balanced, and the result is
printed on a virtual paper with a soft shoulder. Exposure and gray balance come from a small
neural network that was trained on simulated film, and a roll is balanced together. How that was
built and how well it does: [docs/print-model.md](docs/print-model.md). How the kind of film is
recognized: [docs/folder-import-and-film-type.md](docs/folder-import-and-film-type.md).

## For agents

| Where | How |
| --- | --- |
| In the open page | `window.negativeConverter`, and WebMCP where the browser has it: [docs/page-tools.md](docs/page-tools.md) |
| Folders of scans, from a terminal | `node scripts/agent.mjs --input ./roll --output ./positives --dry-run`: [docs/agent-batch.md](docs/agent-batch.md) |
| As an MCP server | `plan_scans` and `develop_scans`: [docs/agent-batch.md](docs/agent-batch.md#mcp-over-stdio) |
| Working on this repository | [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md) |

None of them uploads a photo or returns one.

## Development

```bash
npm ci
npm run dev:web        # http://localhost:5173
npm test               # unit tests and consistency checks
npm run test:smoke     # the app in a real Chrome
npm run build:web
```

The app is plain JavaScript with Vite; `src-tauri/` wraps it for the desktop, iPhone and iPad.
[CLAUDE.md](CLAUDE.md) describes the structure, the pipeline and the rules that tests enforce, and
`docs/` has a page for each larger part. `npm run bench:interactive` measures how fast the
interface answers ([docs/performance-benchmark.md](docs/performance-benchmark.md)).

RAW files are decoded by LibRaw, in WebAssembly and on some desktops natively
([docs/raw-decoding.md](docs/raw-decoding.md)); [png-rs](wasm/png-decode/README.md) and
[LibTIFF](wasm/tiff-decode/README.md) read 16-bit scans, [color profiles](wasm/icc-transform/README.md)
are respected, OpenCV finds frames and dust, and ONNX Runtime runs the repair network.

The pictures of the website and of the stores are taken from the running app:
`node scripts/site-images.mjs` and `node scripts/appstore-screenshots.mjs`.

### Cloudflare hosting

See [Cloudflare build and local verification](cloudflare/README.md) for the
site, streaming model assets, Web Analytics and feedback API at
`https://negative-converter.tokugai.com`. Photos are processed on the
device. Only an explicit feedback submission can send a chosen attachment.
The web editor can show one [320 × 50 AdSense unit](docs/guide-ads.md)
between the brand and controls when a photo is ready and space permits.
Selected guides place the same unit below the footer. The privacy page
can disable both placements. Packaged apps contain no ad loader.
Run `npm run dev:web` on localhost to see a toolbar sample without Google requests.

For side-by-side comparisons, run `npm run blind:set` and open `/blind/`
on the local development server. The evaluation tool and generated images
are excluded from the public build. The optional [RawTherapee comparison](docs/imaging-pipeline-v2.md#与-rawtherapee-做同底片盲测)
adds a shared 16-bit input and separate votes for original and brightness-matched previews.

### Legacy Vercel deployment

Use the **Vite build output** for this legacy deployment.

Required settings (as recorded in `.vercel/project.json`):

- Root Directory: `negative2positive`
- Install Command: `npm ci`
- Build Command: `npm run build:web`
- Output Directory: `negative2positive/dist`

`npm run build:web` generates `negative2positive/dist` (for local/Tauri) and also syncs it to root `dist`.

Because the Root Directory is `negative2positive`, Vercel reads `negative2positive/vercel.json` (cache and security headers); the repository-root `vercel.json` is not applied to the deployment.

If Vercel serves `negative2positive/index.html` directly, module imports like `pako` will not resolve in browser and upload buttons can stop working.

### Feedback endpoint

The website posts to `/api/feedback/`. The desktop app uses
`https://negative-converter.tokugai.com/api/feedback/`. The
[Cloudflare Worker](cloudflare/worker.js) and [legacy Vercel handler](negative2positive/api/feedback.mjs)
share the [feedback service](negative2positive/api/_lib/feedback-service.mjs).
Keep the trailing slash to avoid a redirected CORS preflight at the legacy origin.

The service creates a GitHub issue with the `feedback` label. Configure
`FEEDBACK_GITHUB_TOKEN` as a server-side secret with issue write access
to the destination repository. User-selected attachments also require
contents write access and an existing `feedback-assets` branch. Treat
the issue and its images as visible to readers of that repository.
`FEEDBACK_GITHUB_REPO` can override the default `lexluthor0304/NegativeConverter`.

The production CORS allowlist covers the site and Tauri webviews. Keep
`FEEDBACK_ALLOW_LOCAL_ORIGINS` disabled in production. See the
[Worker setup](cloudflare/README.md) for the origin fallback and local checks.

## Desktop and mobile apps

```bash
npm run tauri:dev      # run it
npm run tauri:build    # installers in src-tauri/target/release/bundle/
```

Statistics about the use of the desktop app are off unless you turn them on under **Menu, Help and
about, Usage statistics**. They never contain photos, file names or an identifier
([docs/desktop-usage.md](docs/desktop-usage.md)).

### macOS: “Negative Converter is damaged”

The DMG is not notarized by Apple; the version in the App Store is. For the DMG, either run
`xattr -cr "/Applications/Negative Converter.app"`, or open **System Settings, Privacy & Security**
and choose **Open Anyway**.

### Linux AppImage troubleshooting

- Run AppImage directly, not with `sudo`.
- The desktop app now applies AppImage-only runtime guards:
  - isolates GIO module loading to avoid host `gvfs`/GLib ABI mismatches
  - standard AppImage keeps DMABUF when render nodes are usable, and auto-falls back when not
  - compatibility AppImage (`*_legacy-glibc235.AppImage`) defaults DMABUF off for startup stability
- Optional override for DMABUF behavior:
  - force enable: `NEGATIVE_CONVERTER_DMABUF=on ./Negative\ Converter*.AppImage`
  - force disable: `NEGATIVE_CONVERTER_DMABUF=off ./Negative\ Converter*.AppImage`
  - shared-memory transport: `NEGATIVE_CONVERTER_DMABUF=shm ./Negative\ Converter*.AppImage`
    sets `WEBKIT_DMABUF_RENDERER_FORCE_SHM=1`. WebKit keeps accelerated compositing and copies each
    frame through shared memory, instead of painting the whole page in software as `off` does.
    It is not yet the legacy default: that needs the startup matrix below.
  - a `WEBKIT_DISABLE_DMABUF_RENDERER` or `WEBKIT_DMABUF_RENDERER_FORCE_SHM` you set yourself always wins.
- The terminal log shows the decision (`[linux-compat]` lines) and, once a photo is open, one `[webview]`
  line with the WebGL renderer, the decision, the WebKitGTK version and the starting preview tier.
  Include both in bug reports about sluggish sliders.
- One `[memory]` line at startup shows the WebKitGTK memory limit the app applies before the window
  opens (half of RAM, so WebKit's 30 s cache and JIT purge starts at a quarter of RAM instead of
  1.5 GiB), or `WebKit defaults` when `/proc/meminfo` could not be read.
- When the webview composites in software (the legacy default, `off`, no render node) or WebGL is a
  software rasteriser (llvmpipe, SwiftShader), slider and curve drags preview at up to 1 MP and the
  full display resolution returns on release. Other hosts drop to that tier only when frames run slow.
  `NEGATIVE_CONVERTER_FRAME_LOG=1` logs every drag's frame intervals and canvas size as `[webview]` lines.
- Startup matrix for making `shm` the legacy default (Ubuntu 22.04 and Debian 12; Intel, AMD, NVIDIA
  proprietary; X11 and Wayland; each must start without a blank window or crash and create a WebGL
  context): not run yet.
- If startup still fails on older distros, use the compatibility AppImage (`*_legacy-glibc235.AppImage`).

### Releases

Merging to `main` publishes the desktop apps on GitHub and on the download server, and submits the
App Store versions ([docs/mas-release.md](docs/mas-release.md), [docs/ios-release.md](docs/ios-release.md)).
The direct downloads then update themselves ([docs/desktop-updater.md](docs/desktop-updater.md)).

#### Cloudflare R2 sync (optional)

If you want the release workflow to upload installers to R2, add **one** of these GitHub Actions secret sets:

**Option A: R2 S3 API token**

- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_BUCKET`
- `R2_ENDPOINT` (e.g. `https://<accountid>.r2.cloudflarestorage.com/`)

**Option B: Cloudflare API token (no S3 keys)**

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `R2_BUCKET`

## Contributing

Issues and pull requests are welcome.

## License

MIT. The parts keep their own licenses, which are in
[negative2positive/public/licenses](negative2positive/public/licenses) and beside each vendored
library. The desktop app links LibRaw 0.22.3 under the CDDL-1.0; its source is in
`src-tauri/vendor/libraw`. The three photographs on the first screen (`stall`, `taxi` and `road` in
`negative2positive/src/assets/light-table`) belong to NeoAnalogLab and are not under the MIT license.

Thanks to [LibRaw-Wasm](https://github.com/ybouane/LibRaw-Wasm) by ybouane, which brought camera RAW
to this project, and to Andrea Volpato, whose [film profiles](https://github.com/andreavolpato/spektrafilm)
helped to check the print model.
