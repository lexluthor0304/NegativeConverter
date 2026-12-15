# macOS Save cancellation and ONNX memory growth

Cancelling the native Save panel must retain the selected photo, preview and
adjustments. The single-export handler opens the panel before any full-size
render or encoding, returns immediately on cancellation, and prevents duplicate
export requests. A confirmed path is reused by the chunked writer.

## WebKit runtime compatibility

The apparent navigation to the import screen was a WebContent process restart.
On macOS 26.6.2 / WebKit 21624.5.1.11.3, the ONNX JSEP runtime continued compiling
WASM after inference, exceeded the process's 8 GB limit and was killed. It
reproduced while idle with both a 60 MP DNG and a 9 KB PNG. Native sampling
identified `parseAndCompileOMG` / `allocateRegistersByGreedy` worklist threads.

This matches [ONNX Runtime #26827](https://github.com/microsoft/onnxruntime/issues/26827)
and [WebKit #304810](https://bugs.webkit.org/show_bug.cgi?id=304810). Merely setting
`executionProviders: ['wasm']` in the WebGPU bundle does not avoid JSEP.

`inferenceRuntime.js` chooses the **non-JSEP** runtime and its matching bundled
WASM binary on WebKit, for both MI-GAN and semantic analysis. Other browsers
retain the WebGPU runtime and CPU fallback. Each realm loads only one runtime,
so provider registrations cannot overwrite each other. No model is sent off-device.

### GPU inference in the macOS app: allowed from macOS 27.2, withdrawn

On macOS 27.2 (WebKit 22625.2.8.11.9) the idle growth no longer happens,
though both upstream reports are still open, and from #344 the macOS desktop
app ran MI-GAN on WebGPU there. The gate is still in `inferenceBackend.js`
(the shell reports the system's version, `platform_info().osVersion`; the
page allows GPU inference for its realm after `resolvePlatform()` and passes
it to the AI repair worker as `webKitGpu`; never the user agent), but it
names no system now: every WebKit surface runs the non-JSEP runtime again.

What the gate was opened on, in the debug build of the app
(`tauri://localhost`, M5 Pro, 24 GB), default model, twelve 512 px inferences
and then two idle minutes:

| | WASM, one thread | WebGPU |
| --- | --- | --- |
| one inference | 731 ms (WKWebView harness) | 102-142 ms |
| WebContent RSS, peak | 631 MB | 1.9 GB for a few seconds while the session is built |
| WebContent RSS, settled | | 565 MB, flat over 100 s idle |

In a WKWebView harness the GPU result equals the WASM result inside the mask
(largest difference 0, at most 1 outside it).

That measurement read the resident size of an idle process. It does not show
what WebKit's limit counts: the buffers of a WebGPU session live in the GPU
process and are charged to the footprint of the page's process (`footprint
<pid>`: "Owned physical footprint (unmapped) (graphics)"), and they are freed
some time after an inference, not with it. Exporting a roll with AI dust
removal on every frame (macOS 27.2.1, the same machine, a roll of 38 M11 DNGs
of 36.6 MP, B&W, JPEG with the film border, three lanes, the memory budget at
11 GB) on 2026-12-15:

| | WASM, one thread | WebGPU |
| --- | --- | --- |
| GPU memory in the WebContent footprint, session at rest | 0.07 GB | 1.7 GB |
| the same during the export | at most 0.16 GB | 1.7 to 6.2 GB, in steps of 0.5 GB |
| WebContent footprint, peak, 16 frames | 9.7 GB | 12 GB |
| the same, the 38 frames right after the roll was restored | under the limit to the end | 15 GB by the 14th frame, 70 s in (stopped there) |
| 16 frames exported in | 106 s | 81 s |

WebKit stops an active page's process at 16 GiB (8 GiB up to 16 GiB of RAM).
In the released app that export ended three ways in one morning: the
WebContent process stopped at 17.9 GB, 11.6 GB of it outside its own heaps;
the GPU process stopped as unresponsive; and the GPU process stopping itself
in `WebGPU::Queue::commitMTLCommandBuffer` after a command buffer failed. Each
blanks the window, and a run that was waiting on the lost device holds the
export until its two-minute timeout. A system is named in the gate again only
after this export has been measured on it by footprint: the whole roll, the
"graphics" lines included, with the limit of a 16 GB machine in mind.

A WebContent kill is now recorded by the native
`on_web_content_process_terminate` hook before it reloads the page, unfinished
export streams and their `.part` files are dropped when a page starts loading,
and an interrupted batch export or roll analysis is named at boot and resumed
from its job marker (`docs/hidden-window-jobs.md`). The window also runs with
background throttling disabled, so a hidden export is no longer suspended.

Large images also defer automatic full-resolution conversion until export or
repair needs it. The RAW decoder and large conversion-worker caches are released
as soon as their owned results are available. Preview and export keep their
existing bit depth and resolution.

## Regression checks

- `scripts/export-cancel-smoke.mjs`: real click handler, native IPC substituted;
  repeated PNG/JPEG/TIFF/DNG cancellation, duplicate clicks, picker failure,
  retry and confirmed write. Cancellation preserves preview pixels and settings
  with no worker, encoder or write activity. Since #257 it also holds one
  `append_export_chunk` open: the overlay must show "Saving… x / y MB" and
  Cancel until `finish_export_write`, close without a dwell, and toast the
  saved file name. Cancel during the write must call `abort_export_write`
  and never `finish_export_write`.
- Real native app: import `L1009967.dng`, set C +1, cancel Save twice, then save.
  The photo and adjustment stay open; the PNG is 9536 × 6336. In the local check,
  idle footprint fell from 2439 MB to 1690 MB instead of growing to 8 GB.
- Idle footprint and WebKit's Strict policy (#258, `docs/memory-budget.md`):
  in the direct build on macOS 26.x or 27.0, stream
  `/usr/bin/log stream --predicate 'subsystem == "com.apple.WebKit" AND category == "MemoryPressure"'`
  and keep the lines of the app's WebContent pid (on 27.0 they appear under the
  app's own process as `WebContent[<pid>] Current memory footprint: N MB`).
  Import `L1009967.dng`, let it settle and stay idle for 2 minutes; every
  `Current memory footprint` line should read below 1400 MB with no `-> Strict`
  line; repeat after one 16-bit TIFF single export and after a finished
  12-frame roll analysis with one photo open.

  | state (WebContent, MiB) | before #258 | after #258 |
  |---|---|---|
  | one 60 MP DNG open, one C +1 edit, one PNG save, idle | 1690 (before #236) | not measured yet |
  | idle after one 16-bit TIFF export | not measured | not measured yet |
  | idle after a 12-frame roll analysis | not measured | not measured yet |
  | A → B → A, rotate, crop, 5 slider edits, idle 5 min | not measured | not measured yet |
- Run the full Chrome smoke suite as well: the repair model loading only on
  intent (Retouch tab, dust removal, brush; never on photo import), actual
  inference, manual brush, CPU fallback, 16-bit preservation, and
  full-resolution export.
