# Audit backlog

Findings from the 2026-09-03 repository audit that were reviewed and left
unfixed. Each was produced by a lensed finder over the source and, where a
`verified` marker appears, confirmed by three independent reviewers reading the
cited code. They are ordered by severity within each area.

Items already fixed are not listed. This file is a work queue, not a record of
what shipped — delete an entry when it is done.

Performance entries were rechecked on 2026-09-22. Implemented findings and
verified stale claims removed here are accounted for in
[performance-audit-2026-09-22.md](performance-audit-2026-09-22.md), which also
distinguishes completed local changes from pending browser/release validation.
Remaining performance proposals below are not claims of completed work.

The #229 roll follow-up's regression contracts are documented in
[auto-frame-regression.md](auto-frame-regression.md),
[batch-export-pipeline.md](batch-export-pipeline.md) and
[memory-budget.md](memory-budget.md). The shared page-path roll-plane copy
target (R1-097) remains in the worker-residency entry below; small-fixture
checks do not establish desktop peak RSS or the original 60 MP timing targets.
The supplemental caller regressions also cover remembered full dimensions
through page/held/shared/reopened tiles, queued dust source downsizing, and
Current/Selected detection parity across Studio's undo boundary.

The #229/#230 supplemental harness review and its remaining large/native
measurement limits are documented in [performance-benchmark.md](performance-benchmark.md).
Caller regressions cover retained WebKit metrics, per-photo metadata, safe
process attribution, saved full-probe/subset-control comparisons and fixture disk policy.
The developer Tauri harness now has a native view/XPC association provider,
isolates its startup cache with an opt-in native feature, and revalidates PID
identity before cleanup. A separate tiny actual-app caller proof is available;
its page and guard inputs are synthetic and its app uses the debug cache.
Initial self-drive waits for bounded attribution and positive renderer/GPU
footprints; acquired scope loss or sampling failure automatically stops the
verified native host and launcher. Changed endpoints remain excluded from
signals, partial metrics survive, and the tiny controlled-revocation proof
measures real host disappearance separately from callback latency.
Admission drains earlier in-flight sampling and requires a new guarded sample;
native identity is checked after asynchronous guards and immediately before
the grant write against the exact renderer/GPU readings. Late failure retains
genuine partial observations and denies workload admission.
Safari's exclusive GPU association
remains unavailable and is refused before navigation; tiny native attribution
proof does not establish the unmeasured performance targets.

## Auto frame detection

- **medium/ux** — Non-sprocket density templates are capped at 0.68 < highConfidence 0.72, so 'high' confidence and the 'Auto-apply high confidence' setting are unreachable for 120 film and most single 135 frames _(verified)_  
  `negative2positive/src/app/autoFrameAnalyzer.js:1236`  
  Every density-template candidate that is not from the sprocket loop has its confidence clamped to 0.68 (line 1236), while inferAutoFrameConfidenceLevel (line 1311-1316) needs >= 0.72 for 'high'. Density templates are the winning method on lightbox scans (the OpenCV contour/Hough path rarely produces a valid quad on a soft-edged negative), so 120 scans and single-frame 135 scans always land on 'med…  
  _Suggested fix:_ Either raise the non-sprocket cap above the 'high' threshold when strongImageWindow holds (e.g. 0.74 for strong, 0.68 for moderate) or lower highConfidence to 0.66 for density-template results; alternatively surface in the UI that auto-apply only triggers for sprocket-lane detect…

- **low/test** — autoFrameAnalyzer test covers 1 of 5 exports; three pure exports and the confidence classifier are untested and the caller re-declares the analyzer's constants _(verified)_  
  `negative2positive/src/app/autoFrameAnalyzer.test.mjs:5`  
  Only getAutoFrameAspectTargets is tested. `inferAutoFrameConfidenceLevel` (:1311, the 0.72/0.55 classifier that round 1 found duplicated three times), `buildDensityAnalysis` (:276) and `scoreDensityRect` (:518) contain no OpenCV references between lines 276-560 and run in plain Node, yet have no tests. main.js:116-130 re-declares DEFAULT_FORMAT_RATIOS/DEFAULT_120_FORMATS/DEFAULT_SCORE_WEIGHTS verb…  
  _Suggested fix:_ Export DEFAULT_FORMAT_RATIOS/DEFAULT_120_FORMATS/DEFAULT_SCORE_WEIGHTS from the analyzer, import them in main.js and the test. Add tests: `inferAutoFrameConfidenceLevel` at 0.72/0.719/0.55/0.549 and with custom thresholds; `buildDensityAnalysis` on a synthetic dark frame inside a…

## Focus recovery

- **medium/memory** — The open photo's recovered frame is not in the memory ledger or the eviction order (2026-11-13)  
  `negative2positive/src/app/focusStage.js` (`retainedBytes`), `docs/memory-budget.md`  
  With focus recovery on, the stage keeps a second full-resolution frame beside `processedImageData`: 480 MB at 60 MP in 8 bits, 1.4 GB with its 16-bit plane. It is dropped when the frame, its pixel revision or the strength changes, but pressure does not release it and lane planning does not know a batch frame needs one more plane.  
  _Suggested fix:_ Register `focusStage.retainedBytes` as a resident, let pressure call `focusStage.reset()` (the display falls back to the repaired frame and the next export recovers again), and add the plane to the per-lane figure when a job's recipe has focus recovery on.

- **low/behaviour** — Undo after a focus change recomputes the frame; history holds only the strength (2026-11-13)  
  `negative2positive/src/app/main.js` (`restoreSnapshot`, `focusStage.schedule`)  
  The recovered frame is derived, so a snapshot keeps the slider's value and the stage recovers again after an undo or redo (about two seconds at 60 MP). The display shows the repaired frame until it lands.  
  _Suggested fix:_ Keep the last two recovered frames by `(source, revision, strength)` when memory allows.

## Dynamic range compression

- **low/behaviour** — The hint and Auto see the conversion's curves, not the stages after them (2026-11-28)  
  `negative2positive/src/pipeline/dynamicRange.js` (`estimateDrcEffect`), `negative2positive/src/app/main.js` (`measureDrcEstimate`)  
  The estimate runs in the conversion worker with the engine's curves. The automatic colour correction's tone (expired-film rescue, where the user switched it on), Step 3 and a look come after it on the page. Where they crush or lift a photo's ends further, the hint can miss a photo whose gain would show on screen (seen on a synthetic photo whose dark third the rescue's tone takes to black: the estimate read its shadows as already showing detail).  
  _Suggested fix:_ Send the rescue's luminance tone (and Step 3's) with the estimate request and evaluate the ends through it.

- **low/colour** — Lifted shadows lose saturation (2026-11-28)  
  `negative2positive/src/pipeline/dynamicRange.js` (`applyDrcProtection`)  
  Saturation protection only reduces the chroma of pixels the compression darkened. Lifted shadows come out less saturated than they were (mean HSV saturation 0.407 → 0.286 on 31 colour negatives at Amount 50).  
  _Suggested fix:_ Restore the chroma of lifted pixels towards their original saturation, with the same weight plane (signed).

## Dust removal

- **low/bug** — A short thin line alone on a calm background, on dust's side of the tones, is taken for a fibre and inpainted: on a negative a bright one (a sunlit antenna tip, a short light streak), on a positive a dark one (a twig end or a short wire against the sky)  
  `negative2positive/src/silvercore/engine/DustDetection.js` (`looksLikeHair`, `inFocusAndEnds`)  
  Past the size cap a shape stays only when it reads like a hair on the film: its half-maximum core at most 0.4 % of the short side thick and ten times as long, as sharp as the film (footprint at most max(3 px, 0.1 % of the short side) thicker than the core), ending where it ends (no ridge of 40 % of its contrast past either end), and, past twice the cap, bent; thin elongated specks within the cap pass the same sharpness and ending tests. The detector looks for one polarity and a line in texture fails the flat-background test, so a seam, a wire that goes on, a long straight line or a soft one is left. A short straight piece that ends on a calm background, or a long gently bent line whose ends are out of view (a cable sagging across clear sky), still reads exactly like a hair.  
  _Suggested fix:_ A separate 'remove hairs and scratches' toggle, or a cue specific to hairs, such as an even contrast along the whole line (a lit wire varies with the light).

- **low/behaviour** — A photo without an analysis area measures the expired-film rescue on whichever frame converts first (automatic colour correction, 2026-10-26)  
  `negative2positive/src/app/main.js` (`expiredAnalysisSample`, `renderPreviewFromWorkingImage`)  
  With an analysis area every path measures the engine's analysis-area preview, the same pixels at the display level, in a tile and in an export lane. Without one (auto-crop off or missed, no confirmed area) the opened photo measures its display-level frame, a never-opened photo the 288 px tile the roll analysis prepared its recipe on (R1-081 keeps 1703835's tile), and an export lane the full frame; the three samples differ, so the same photo exports slightly differently opened or not. The explicit session had the same gap; no smoke covers it.  
  _Suggested fix:_ Give area-less frames an analysis reference too (the whole frame inside the border buffer as the area), so the engine's preview exists for every photo, or measure a fixed-size downsample of the base's positive in every path.
- **low/behaviour** — A dodge-and-burn stroke changes which dust specks are repaired under and around it (#254 follow-up, 2026-10-08)  
  `negative2positive/src/silvercore/engine/DustDetection.js`  
  Detection runs on the converted frame after local exposure. Since the detector reads each candidate against its own surroundings (block grain, ring, crowd cell), the effect is local: where the stroke changed the tones, and as far as those neighbourhoods reach (`DustDetection.test.mjs`: a two-stop burn over a 200 px box changes no mask pixel 300 px from it, with two pyramid levels); the frame-wide quantile thresholds that let a stroke move the repair set anywhere are gone. The stroke's exact frame and its export show the repair set under it; the live effect cannot preview it (`docs/darkroom.md`, Limits).  
  _Suggested fix:_ Detect on the frame before local exposure (dust is on the film, not in the print exposure). It changes exports of photos with dust removal and strokes: the owner decides.

## App runtime (main.js)

- **medium/bug** — Brush refinements can still be lost after session eviction

  Batch export snapshots the settled open mask and compatible cached masks.
  Cold files and reopened projects detect dust again. Persisting sparse
  refinements with a validated source and geometry key remains open.

- **low/perf** — The Studio page stays eligible for the back-forward cache while it holds its photos, so a navigation to another page of the site keeps gigabytes of planes alive  
  `negative2positive/src/app/main.js (no pagehide handling of the editor's planes)`  
  The complete smoke run navigates between pages of the app; Chrome kept every page it left in the back-forward cache, and the browser's footprint grew from 2.5 GB to 5.5 GB in ten minutes (about 1 GB with the cache disabled), enough for a 16 GB CI runner's renderer to crash. A user who opens guide.html or about.html from Studio leaves the same kind of frozen page behind until the browser evicts it. Found while fixing the #229 CI run; the smoke now disables the cache.  
  _Suggested fix:_ On `pagehide` with `persisted`, release the open photo's derived planes and caches (as hidden-window parking does) and rebuild them on `pageshow`, or keep the page out of the cache while a photo is open.

- **low/perf** — The pending-frame white balance of an Export All DNG sends its 16-bit colour-analysis sample to the conversion worker as 8-bit RGBA; the worker rejects it and the main thread converts it  
  `negative2positive/src/app/main.js processFileWithSettings (options.stage === 'source', pendingFrame)`  
  sampleAnalysisArea returns `{ width, height, data: Uint16Array }` without `__image16`, so conversionWorkerClient posts its bytes as `rgba` and the worker's `new ImageData(...)` throws "The input data length is not equal to (4 * width * height)". convertFrameOffMainThread logs "Conversion failed in worker, retrying on main thread" and converts the sample on the page, with the same result, so exports are unaffected; the worker round trip and the copy are wasted on every such export. Found while tracing the #229 two-stage crop-leave failure.  
  _Suggested fix:_ Pass the sample as a 16-bit-only image (`{ width, height, data, __image16: sample }`), which the worker already accepts, or convert it on the page directly; assert in a unit case that no `rgba` is posted for it.

- **low/bug** — Opt-in hidden-job parking can drop a pending crop-area detection or expired-film spatial run  
  `negative2positive/src/app/main.js parkOpenPhotoForHiddenJob`  
  switchToFile settles a pending crop-area detection before it persists the photo it leaves. The park admission checks `fullBaseHistoryPending` but neither hasPendingCropDetection() nor `expiredSpatialRun`, so a hit still pending when the hidden grace period ends is lost with the planes. Parking is off by default (`nc_hidden_park_v1`). Present since b6d85953; #229 final review (N4), static analysis.  
  _Suggested fix:_ Refuse to park while either is pending, at the first admission and again after the archive write, as for `fullBaseHistoryPending`.

- **low/bug** — Export Current can start while a parked photo is being restored  
  `negative2positive/src/app/main.js exportSingleBtn, unparkOpenPhoto`  
  The button is gated only by the export locks, and the export menu closes only on a document click, so a menu left open across hide, park and show can start Export Current during unparkOpenPhoto. With archived brush history it fails closed ("No image available for export"); a cold rebuild relies on the activation barriers an export clicked during an ordinary photo switch uses. Same lock-only gating at 1703835; parking is opt-in. #229 final review (N3), static analysis.  
  _Suggested fix:_ Before the export's freeze, refuse while `parkingPhoto` and `await unparkOpenPhoto()` when `parkedPhoto` is set.

- **low/behaviour** — Opt-in parking stays off for a whole desktop Export All, and a park refused because of an export is not retried  
  `negative2positive/src/app/main.js parkOpenPhotoForHiddenJob`  
  The admission refuses under isDesktopBatchExportLocked() as well as `singleExportActive`. Only the single export was shown to need it (it can wait for the repair model with the window hidden); desktop folder batches clone each recipe up front and decode every frame from its file, so they never read the derived planes parking drops. Yet that batch is the main hidden job on macOS (R1-136's own scenario), while a ZIP export, which takes no desktop lock, still parks. A refused park also waits for the next show: the hidden-job gate calls `onChange` only when `paused` flips. #229 final review (N1, N2).  
  _Suggested fix:_ Before parking becomes the default, decide whether to keep the batch term (drop it and add a case that a locked desktop batch still parks), and call onHiddenJobPaused() from the single export's `finally` when the gate is paused and the window is hidden.

- **medium/quality** — main.js refactor map: 10,779 lines decompose into ~20 cohesive blocks; six can be extracted with almost no coupling _(verified)_  
  `negative2positive/src/app/main.js:76`  
  Blocks by line range (section headers at the `// =====` markers): perf/debug scaffolding 76-135; auto-frame constants 115-135; i18n/language 237-345; guide mode + Frontier guide popup 345-634; SP3000 correction console 634-783; feedback popup 783-972; lens correction (Lensfun loader, map sampling, applyLensCorrectionWithSettings, search UI) 972-1505 + 6129-6324; desktop update check + MAS banner 1…  
  _Suggested fix:_ Extract in the order (c) desktopBridge → (a) desktopUpdate → (b) feedbackPopup → (f) batchExport → (d) lensCorrection → (e) webglPreview, each as an ES module that receives `{ state, i18n helpers, showToast }` via an init function rather than reaching into module globals. Wrap th…

- **medium/quality** — Settings schema is hand-enumerated in five places; adding one adjustment requires five coordinated edits _(verified)_  
  `negative2positive/src/app/main.js:1858`  
  The same ~45 scalar setting keys are listed by hand in: the `state` literal (1858-2044, 92 keys), SNAPSHOT_SCALAR_KEYS for undo (2259-2271), sanitizeSettings (3251-3358; 54 `source.x` reads with per-key clamps), createDefaultSettings for batch items (9471-9531) and restoreSettings (10199-10326, one `state.x = safe.x` line per key), plus a sixth partial list in undoLabelMap (2190-2251, in three lan…  
  _Suggested fix:_ Introduce `app/settingsSchema.js` exporting a table `{ key: { default, min, max, kind: 'number'|'enum'|'bool', undoLabelKey, snapshot: true } }`. Derive `createDefaultSettings`, the scalar part of `sanitizeSettings`, SNAPSHOT_SCALAR_KEYS and the scalar assignments in `restoreSett…

- **low/quality** — Step-3 adjustment math is maintained twice on the CPU: pixelAdjustments.js and (partially) ImageProcessor.js _(updated by #239, #253)_  
  `negative2positive/src/workers/pixelAdjustments.js:16`  
  #239 moved the display shaders into `render/previewShader.js`: with WebGL2 one GLSL Step-3 function (shared by applyProgram and step3Program) is the only display implementation, its constants come from the JS stage modules, and the WebGL1 fallback lost the legacy tone uniforms. #253 added the expired-film rescue and the lab-match look to that module (the mode variants of both programs); `expiredRescue.js` and `pixelAdjustments.js` stay their definition, the GLSL takes its constants from them, and an fp32 model (`render/displayModes.test.mjs`), the idle self-test and `display-modes-smoke` hold the copy to them. What remains is the CPU side: pixelAdjustments.js (hue2rgb and the per-pixel Step-3 stages, used by exports and the CPU display) and ImageProcessor.js, which carries another hue2rgb and RGB↔HSL round-trip for the HSL colour model.  
  _Suggested fix:_ Export hue2rgb/rgbToHsl/hslToRgb once from a `colorMath.js` and import it in both pixelAdjustments.js and ImageProcessor.js (bit-identical, checked against the current functions).

- **medium/ux** — 16-bit export is offered for every source and filenames are stamped `_16bit` regardless of provenance; the UI never shows the source's real bit depth and loader downgrades are console-only  
  `negative2positive/src/app/main.js:9131`  
  updateExportUI only disables the 16-bit button for JPEG; index.html:1233-1234 enables it for JPEG scans, embedded-preview RAW fallbacks and iPhone DNGs alike, and buildExportFileName appends `_16bit` (main.js:8966) whenever the button is on. There is no state field for source bit depth and no i18n key beyond `bitDepthJpegLocked` (i18n.js:858). Meanwhile every 8-bit fallback in the RAW loader only …  
  _Suggested fix:_ Have loaders tag genuine planes (`image16.genuine = true` only on rawFileLoader.js:286-320 for outputBps 16 and pngFileLoader.js for depth 16; fabricated planes get `genuine = false`) and record `state.sourceBitDepth` in loadFile/loadFileToImageData. Show it in the file info / ne…

- **low/bug** — A single JPEG export reads the editor twice: the SDR's adjust request takes the processed plane and recipe at one moment, the gain map takes them again once that request returns; an undo or redo in between (any step, or a #259 dust-stroke undo that rewrites the plane in place) gives the map the other state  
  `negative2positive/src/app/main.js renderCurrentImageDataForExport`  
  Each read is whole since the #229 review (R1-049/R1-126: a plane the editor patches in place is copied in one task), so no copy mixes rows of two states, but the SDR frame and the map can still describe different edits, inside a stroke's rect or over the whole frame for a recipe step. Undo is not blocked while an export runs (the overlay covers the buttons, not the shortcut). Not new: at 1703835 the JPEG's 16-bit plane came from a second getCurrentExportImageData after the first had returned.  
  _Suggested fix:_ Capture the processed plane, `state.dustRemoval.revision` and the adjustment settings once, in the SDR request's task, give the map those settings, and fail the export ("Photo changed while exporting") when the plane or the revision moved before the map's plane is copied; or ignore undo/redo shortcuts while a single export runs.

- **low/bug** — The canvas fallback of a PNG8/JPEG export never releases the frame the export worker hands back; it waits for a major GC  
  `negative2positive/src/app/main.js imageDataToBlob`  
  When the worker cannot encode (no `OffscreenCanvas` encode before WebKit 16.4, a non-opaque frame), it hands the transferred frame back and `restore8` wraps the returned buffer in a new ImageData (`onRestore`, imageDataToBlob's local `frame`). The canvas encodes that frame, but the caller's `ownedPlanes` hold the original, now detached one, so `releaseOwnedPlanes` at the end of the export or batch frame frees nothing and the restored frame (240 MB at 60 MP) stays until the next major GC: one per frame in a batch on the macOS 10.15-12 system WebKit. Found while adding the #229 review's canvas-fallback lifecycle case (R1-096, `exportPlaneLifecycle.test.mjs`).  
  _Suggested fix:_ Release the restored frame in imageDataToBlob once the canvas encode and the gain map are done (it is export-owned and nothing reads it again), or have `onRestore` push it to the caller's `ownedPlanes`; assert the release in that lifecycle case.

- **low/bug** — Analyze roll, Auto Frame Selected and the flat field give a photo left inside a two-stage window a recipe without learned defaults  
  `negative2positive/src/app/main.js runRollAnalysis, applyAutoFrameToSelected, applyFlatFieldToItems`  
  For a frame without a recipe they build createDefaultSettings (plus the roll's film type in the first two) with the pending edits on top and never call learnedImportSettings, as for frames never opened. A window-left photo was opened: one decode had persisted its recipe with learned defaults, and switch-back and Export All now apply them, deciding as the window's pass began (#255, review R2-031). The recipe these three write becomes the photo's.  
  _Suggested fix:_ For an item with `pendingUserEdited`, take `learnedImportSettings(settleImportFilmType(item, settings), item)` as processFileWithSettings does, or compute such a photo's recipe once, as switch-back would, before these passes read it.

- **low/bug** — Until its recipe exists, a photo left inside a two-stage window votes in the roll's film-type decision as an edited frame with its own verdict, not with the type its recipe would carry  
  `negative2positive/src/app/main.js refreshImportFilmTypeDecision, importFilmTypeLocked`  
  `item.userEdited` stays set (the automatic roll import must leave the edited photo alone) and liveImportSettings has no recipe to read, so the frame is locked with its own verdict: a noMask frame breaks a B&W segment ('break', not 'bw'), and one left before the settle voted counts as unknown. After one decode its recipe carried the roll's type and it counted as 'bw', so neighbours decided in between can type differently. Its own recipe, once computed, decides as its pass began (#255, review R2-031).  
  _Suggested fix:_ For a locked frame without a recipe, vote with `pendingUserEdited` (as its own recipe does) or with the type its recipe would get; keep `userEdited` for the import's eligibility.

- **low/bug** — Automatic gray point is estimated from a different image in batch (full-res, post-inpaint, full analysis) than interactively (250k-px preview conversion, pre-dust), and the batch result is never written back to the item  
  `negative2positive/src/app/main.js:9601`  
  (Since #248 maybeAutoWhiteBalance reads a positive converted from the display level reduced to a 1024 px long side with processNegative's first frame, independent of the viewport; the batch path still reads the full-resolution, post-inpaint frame.) maybeAutoWhiteBalance samples `state.previewSourceImageData`, i.e. a 250k-pixel downsample of the preview-slot conversion (whose histogram analysis ran on conversionPreviewImageData) and runs only once per processNegative, before dust inpainting. processFileWithSettings samples the full-resolution `processed` buffer after inpaintMasked. estimateAutoWhiteBalance stride-samples ~120k pixels and appl…  
  _Suggested fix:_ Estimate from the same input in both paths: in processFileWithSettings call `estimateAutoWhiteBalance(buildPreviewSourceImageData(processed))` on the pre-inpaint positive (or switch the interactive path to estimate from the full-res result when it lands). After a batch file is pr…

- **low/bug** — A conversion setting edited while Apply Crop's crop-area detection runs is part of the positive the hit's auto white balance measures (#245)  
  `negative2positive/src/app/main.js:17057`  
  Apply converts at once with the miss outcome and releases the UI; a hit converts again (applyCropDetectionOutcome) with the settings of the moment it lands, and maybeAutoWhiteBalance measures that positive. A core exposure, film preset or colour model change made in that window (about 0.3-1 s) is therefore part of the measurement, while 1703835 measured auto white balance in Apply, before any edit: the white balance, and the export, can differ from applying, waiting for the hit and then editing. Step-3 edits (C/M/Y, curves, gains) are unaffected (the crop-apply smoke compares a magenta drag across the hit).  
  _Suggested fix:_ Measure the hit's auto white balance on the settings Apply converted with (one more wbSample conversion when they changed since), or hold conversion edits until the hit has landed.

- **low/bug** — Undoing a geometry edit made while Apply Crop's crop-area detection ran brings Apply's frame back with the miss outcome (#245)  
  `negative2positive/src/app/main.js:3370`  
  A geometry edit or a second Apply ends the pending detection (pushUndo), so its hit never lands. Undoing that edit, like redo right after an undo of Apply (the edge case #245 accepted), restores Apply's frame with analysisNeedsReview and no auto white balance, where 1703835 had the hit in place before the edit. The restored entry carries the ended detection's token (captureSnapshot), so it can be recognised.  
  _Suggested fix:_ Mark the token when cancelCropDetection ends a detection without a reply, and start the detection again (as Apply does) when an undo or redo restores an entry carrying such a token.

- **low/perf** — A watch-folder arrival's full-resolution recipe render runs under its tile job's memory claim (#247, #258)  
  `negative2positive/src/app/main.js:22325`  
  The light-table lane makes a watch-folder arrival's recipe as 1703835's arrival handler did, with a full-resolution render (geometry, conversion, dust removal, the gray point and the expired-film measurement; #229 review, R1-124), inside the tile job. That job reserved decode peak + 12 B/px (frameReservationBytes), or nothing when its base is a retained session or the prefetch slot. A RAW's decode peak is past by then and about covers the working and converted planes; a PNG, JPEG or TIFF scan's come on top (roughly 12-24 B/px), and a retained base reserves nothing for them. 1703835 ran the render outside any budget.  
  _Suggested fix:_ In runBackgroundPhotoJob, reserve laneReservationBytes (the export lane's constant) for a tile job whose item is a watch-folder arrival without a recipe, also when its base is retained.

- **low/quality** — usesSilverCoreConversion() is always true, so its callers keep dead non-SilverCore branches _(updated by #239 and #242)_  
  `negative2positive/src/app/main.js:3988`  
  PRESET_TYPES is ['color','bw','positive'] and sanitizePresetType coerces anything else to 'color', so usesSilverCoreConversion() always returns true. #239 deleted renderFullWebGL, the WebGL branch of ensureFullRender and the legacy tone uniforms with the `useLegacyTone` branch of webglSetUniforms; #242 deleted ensureFullRender and updateFullCpu. The `usesSilverCoreConversion()` guards and buildRouterSettings's non-SilverCore branch remain.  
  _Suggested fix:_ Reduce usesSilverCoreConversion to `return true` with a comment and delete the dead branches of its callers.

- **low/quality** — File-type dispatch (RAW / PNG / standard) is duplicated between loadFile and loadFileToImageData  
  `negative2positive/src/app/main.js` (`loadFile`, `loadFileToImageData`)  
  Both implement `isRawLikeFileName → loadRawImageData; isPngFile → loadPngImageData; else loadStandardImage`. The duplicated 100 MiB 'heavy RAW' threshold is gone (#255): `RAW_SIZE_HEAVY` lives only in imageDimensions.js, and loadFile asks `rawDecodePlan` whether a RAW takes the two-stage path.  
  _Suggested fix:_ Move `loadFileToImageData(file, { onMetadata, signal, halfSize })` into app/imageFileLoaders.js (it already owns isRawLikeFileName and the three loaders) and have loadFile call it for its single-stage decodes.

- **low/ux** — supportsFolderPicker() only checks `'webkitdirectory' in folderInput`, so 'Select Folder' is enabled on platforms where directory picking does not work (Linux WebKitGTK desktop build; Chrome Android < 132, Safari iOS < 18.4, Firefox Android < 142)  
  `negative2positive/src/app/main.js:10640`  
  `supportsFolderPicker()` returns `'webkitdirectory' in folderInput`, which is true on every Chromium/WebKit/Gecko build because the property exists on the prototype regardless of whether the engine can actually present a directory chooser. Two concrete platforms expose this: (1) Linux Tauri/AppImage: WebKitGTK's default file chooser (`webkitWebViewRunFileChooser` in WebKitWebViewGtk.cpp) always cr…  
  _Suggested fix:_ Strengthen the detection instead of relying on property presence: (a) on Linux desktop (`isTauriDesktop()` plus a tiny `get_platform` command, or `navigator.platform`/`navigator.userAgent` containing 'Linux'), treat the folder picker as unsupported and run the existing `applyFold…

- **low/ux** — A settings refresh whose geometry cannot be built (restoreSettings on open, a roll commit, Sync) keeps the geometry of the planes on screen, and leaving the photo saves it, so a transient allocation failure drops the saved crop  
  `negative2positive/src/app/main.js:15316`  
  rollBackFailedGeometry (R1-065) makes the settings name the planes' geometry for every failed build, so a conversion, an export and the saved recipe agree. For an edit that is an undo; for a settings refresh the recipe's own geometry is lost once the photo is left (switchToFile saves the live settings), with only the toast to say so.  
  _Suggested fix:_ For builds no edit asked for, hold the recipe's geometry: keep it in what persistCurrentFileSettings saves, refuse single export while it is held, and build it again on the next open.

- **low/ux** — A geometry edit that fails is undone without a redo step, but the redo entries its push cleared do not come back  
  `negative2positive/src/app/main.js:3334`  
  commitUndoSnapshot clears the redo stack for every new entry; rollBackFailedGeometry pops the failed edit's entry only.  
  _Suggested fix:_ Keep the cleared redo entries with a geometry edit's entry until its build lands (counted by the history budget) and put them back on a rollback.

- **low/bug** — A photo switch that supersedes a geometry build holding `studioBusy` loses that lock for the rest of the switch  
  `negative2positive/src/app/main.js:15252`  
  switchToFile sets studioBusy, then invalidatePhotoActivation cancels the outgoing build, and releaseGeometryBusy deletes the flag because the build still owns it: the next photo decodes with only photoSwitching set. The workspace stays inert (studioWorkspace counts photoSwitching as busy), and the film strip is inert while such a build runs (the detection tail's builds do not own the lock), so no click starts this switch today; handlers that check studioBusy alone (runStudioAutoFrame, mergeSelectedShots, detectBlankFrameInSelection) would run during it. Found while adding R1-069's test (#229 review).  
  _Suggested fix:_ Let whoever sets studioBusy while a build owns it take the lock over (geometryBusyOwner = null), or cancel the outgoing build before the switch sets its flags.

- **low/ux** — A photo left before it settled (a geometry build, a conversion or the reprocess debounce still running) loses its undo history  
  `negative2positive/src/app/main.js:11263`  
  rememberPhotoSession keeps a snapshot and the undo/redo stacks only for a settled photo; otherwise it stores the base and the recipe, and the return opens the recipe with an empty history. A slider nudged just before clicking the next photo is enough (the reprocess debounce). Sessions without their base already keep their history as scalars in that case (rememberUnsettledDisplaySession, R2-002); the brush-repair case is the same gap. Seen while adding R1-069's test (#229 review).  
  _Suggested fix:_ Store coldHistory(undoStack) / coldHistory(redoStack) with the base-and-recipe entry, as the unsettled display session does, and restore them under the reopened photo's entries.

## Engine and rendering

- **medium/bug** — softHigh/softLow (profile defaultSoftHigh/-SoftLow) are 8-bit offsets added to 16-bit clip points, and softClipLayer divides 16-bit overflow by 255  
  `negative2positive/src/silvercore/engine/CurveEngine.js:551`  
  computeClipPoints adds softHigh (e.g. -3, -9, -15 from the base/filmic profiles) directly to whitePointOrigin, which since the 16-bit migration is bin*257 (ImageProcessor.js:118). A -15 offset is 0.02% of range, so the profile's 'flat' soft clipping is effectively a no-op (probe: base vs base_flat differ by ≤ 20 LSB16). When an overflow does occur (whitePointOrigin near 0) the resulting whiteOverf…  
  _Suggested fix:_ Scale the soft offsets to the pixel domain in computeClipPoints (`softHigh * 257`, `softLow * 257`) and normalise overflow by PIXEL_MAX in softClipLayer (`whiteScale = (PIXEL_MAX - wc) / PIXEL_MAX; blackScale = bc / PIXEL_MAX`). Add a test that base_flat produces a measurably lif…

- **medium/bug** — Coloured point lights on a colour negative (red/blue LEDs, distant signal lamps, coloured stars) match the 'dead photosite' signature and are erased from every RAW decode  
  `negative2positive/src/silvercore/util/sensorDefects.js:176`  
  The header assumes real content is neutral, but on C-41 a small red light source becomes a single-channel dip (cyan dye absorbs only red) and a blue light a blue-only dip; both are isolated 3x3 features after demosaic. The CORRELATED_FRACTION test (other channel must move >= 25 % of the defect's excess) does not fire because the other channels are genuinely unchanged, so the pixel is rewritten wit…  
  _Suggested fix:_ Only repair values that sit at a sensor rail (v <= absoluteThreshold for dead, v >= PIXEL_MAX - absoluteThreshold for hot) rather than any isolated outlier: a stuck photosite reads the black level or clips, an optical point light does not. Also expose the repair as a setting (def…

- **low/research** — Evaluate exact pass fusion only where enabled stages and rounding semantics permit it
  `negative2positive/src/silvercore/engine/Engine.js:_applyLuts`
  The old blanket nine-pass accounting is stale: optional saturation/profile/paper/sharpening stages are conditional, B&W preparation occurs elsewhere, and #202 replaced full-frame sharpening scratch with row buffers. Cross-channel color operations and spatial neighborhoods still require real computation. #238 measured a monolithic fused copy + LUT + HSL + 8-bit kernel slower than the multi-pass chain with the HSL pre-test (99–107 vs 79–92 ms at 4 MP, 1.83 vs 1.58 s at 60 MP) and did not adopt it. The exact fusions adopted instead are the prepared prefix planes (mix, pre-saturation, positive gain/WB and dodge-and-burn cached per slot, the first curve pass reading the cached plane into the output), the positive gain-1 fold into the curve LUT for forced conversions, and the B&W grey plane with one grey → RGB table (`docs/silvercore-conversion-cache.md`).
  _Next step:_ Only colour ticks still run the full multi-pass tail (LUT, HSL on active-band pixels, 3D profile, saturation, paper, 8-bit). Profile a concrete enabled-stage combination and preserve intermediate clamping/rounding, profile strength and bit-exact reference output before accepting any further fused implementation.

- **low/bug** — Auto curve-resolution thresholds (30/70/128) are 8-bit widths compared against 16-bit widths, so 'auto' always yields 9 points  
  `negative2positive/src/silvercore/engine/CurveEngine.js:125`  
  getCurveResolution receives minWidth = min(blacks - whites) where both are bin*257 values, so any non-degenerate range is ≥ 257 and the `<= 30`, `<= 70`, `< 128` branches never fire. The adaptive behaviour advertised by the UI labels ('Auto (30)', 'Smooth (70)', 'Precise (128)') is dead; narrow-range (thin) negatives that used to get 3–7 points for smoothness now always get 9.  
  _Suggested fix:_ Compare `curveWidth / 257` (or define the thresholds as 30*257 etc.) so the auto heuristic works again, and fix the misleading i18n labels if the thresholds change.

- **low/bug** — blacksLayer/whitesLayer exponential lift produces tone reversals when |blacks| or |whites| exceeds ~69 (or ~48 at range 0)  
  `negative2positive/src/silvercore/engine/CurveEngine.js:224`  
  The lift term lift*exp(-x*decay) + x has derivative 1 - lift*decay at x=0; with lift = blacks/255 and decay = 5 - (shadowRange-1)*0.33 (3.68 at the default range 5, 5.33 at range 0) the slope goes negative once blacks > 255/decay ≈ 69 (48 at range 0), so the deepest shadows come back up. Probe blacks=100: outputs 25045 (input 180·257), 24949 (200·257), 26158 (220·257 and above). whitesLayer has th…  
  _Suggested fix:_ Clamp the product so the curve stays monotone (`lift = Math.min(blacks/255, 0.95/decay)`), or use a monotone lift such as `x + lift * Math.pow(1 - x, k)` whose derivative at 0 is 1 - lift*k with k chosen ≤ 1/liftMax; mirror for whites.

- **low/bug** — Midtone toning is ~20× weaker than shadow/highlight toning, so preset midCyan/midTint/midTemp values (1–12) are invisible  
  `negative2positive/src/silvercore/engine/CurveEngine.js:452`  
  midtoneColorLayer shifts by colorVal*0.1*weight/255, i.e. at most 0.039 at ±100 and ≈0.002 (≈0.5 of an 8-bit level) at the ±5 values presets use, whereas shadowColorLayer/highlightColorLayer convert the same numeric range into a tanh steepness (0.75 + |v|*rangeFactor*0.125) that visibly reshapes the curve. Probe: midTemp 12 moves B@mid 9572→9387 (−185 LSB16) while shadowTemp 12 moves it 9572→6239.…  
  _Suggested fix:_ Drop the /255 (colorVal is already a ±100 slider unit) or use a divisor that gives ±100 a shift comparable to the shadow/highlight layers (e.g. `/ 25`), then re-tune the preset mid* values.

- **low/bug** — Per-tile sampling stride aliases with the tile width, so on common sensor sizes the 64 'samples' fall on 1-4 columns of each tile  
  `negative2positive/src/silvercore/util/garbledCheck.js:46`  
  stride = floor(innerW*innerH/64) and lx = s % innerW, so lx = innerW * frac(k*innerH/64): the number of distinct columns visited is 64/gcd(innerH, 64). Probe: 6720x4480 (Canon R5 class) -> 64 samples on 2 columns; 4096x4096 -> 1 column; 6048x4032 (Nikon Z f/Z6III), 9504x6336, 7008x4672, 5472x3648 -> 4 columns; only sizes like 6000x4000 spread over 64 columns. The snow test then depends on a couple…  
  _Suggested fix:_ Sample an 8x8 grid per tile with independent x and y strides (x = x0 + (i+0.5)*innerW/8, y = y0 + (j+0.5)*innerH/8), and add a test that asserts the visited columns cover the tile for a 6720x4480 and a 4096x4096 input.

- **low/bug** — Outer two rows/columns are never scanned, so a dead photosite within 2 px of the frame edge still exports as a coloured dot  
  `negative2positive/src/silvercore/util/sensorDefects.js:122`  
  The main loop runs y from 2 to height-3 and x from 2 to width-3 because the Chebyshev-2 ring would fall outside the image. Defects in the 2-px border are skipped entirely. Probe: four dead red photosites placed at (1,1), (1,30), (W-2,30), (30,H-2) -> repaired=0. On a full-frame scan that is cropped afterwards this is usually invisible, but on a frame used edge-to-edge (sprocket export, borderless …  
  _Suggested fix:_ Clamp/mirror ring coordinates at the border (ring reads with clamped dx/dy; the frozen parity reference in sensorDefects.reference.mjs must move with it) and scan from 0 to width-1/height-1, or run a reduced 3x3-ring variant on the two border rows/columns. Add a test with a defect at x=1.

- **low/quality** — 65535 is redefined under seven local names although image16.js already exports IMAGE16_MAX  
  `negative2positive/src/silvercore/engine/CurveEngine.js:14`  
  CurveEngine.js:14 PIXEL_MAX, sensorDefects.js:43 PIXEL_MAX, Sharpening.js:142 PIXEL_MAX, EnhancedProfiles.js:102 PIXEL_MAX, ImageProcessor.js:12 MAX_16, filmBaseCompensation.js:1 PIXEL_MAX_16, filmBaseDetection.js:3 UINT16_MAX — plus bare literals at garbledCheck.js:32, pngFileLoader.js:34 and EnhancedProfiles.js:65 — while silvercore/util/image16.js:6 exports `IMAGE16_MA…  
  _Suggested fix:_ Import IMAGE16_MAX from util/image16.js in the seven modules and delete the local constants. Export `LUMA_R/G/B` (or a `luma(r,g,b)` helper) from a shared colorMath.js and reference it from the JS sites; keep the GLSL literal but add a comment pointing at the constant.

- **low/quality** — colorModels has no entries for 'standard', 'warm', 'cine-*' or 'neutral', so all of them silently inherit 'basic' (blueHue −10°, thresholds 0.002/0.001)  
  `negative2positive/src/silvercore/engine/Presets.js:173`  
  The Step-2 Color Model select offers frontier/noritsu/standard/warm/mono/cine-log/cine-rich/cine-flat/neutral, but colorModels only defines none/basic/frontier/mono/noritsu. Engine.buildSettings and analyzeImage fall back to colorModels.basic for the missing keys, so 'neutral' (mapped to the base tone profile) still applies basic's −10° blue hue rotation and 'warm' is byte-identical to 'standard'.…  
  _Suggested fix:_ Add explicit colorModels entries for standard/warm/cine-log/cine-rich/cine-flat/neutral (neutral → hslAdjustments: null like 'none'), and log/assert on unknown model names instead of silently using basic.

- **low/test** — NEF fixture smoke resolves the RAW relative to cwd, exits 0 silently when absent, and is not discoverable from npm  
  `negative2positive/src/silvercore/util/nef-fixture.smoke.mjs:17`  
  The smoke passes today from the repo root (the ignored DSC_4127.NEF is present) but `path.resolve(process.cwd(), 'DSC_4127.NEF')` means running it from any other directory prints a warning and exits 0, identical to a pass from the runner's point of view. No npm script or runner picks it up, so the Z f fallback regression it documents (#81) is protected only when a developer remembers the exact com…  
  _Suggested fix:_ Read the fixture path from `process.env.NC_NEF_FIXTURE` with a repo-root default computed from `import.meta.url`; wire it into run-tests.mjs as an optional test that prints `SKIP` (and counts it separately) when the env var/file is missing; document the env var in CLAUDE.md next …

- **low/perf** — 16-bit TIFF export compacts RGBA16 to RGB16 one sample at a time (2026-11-01 review)  
  `negative2positive/src/workers/imageEncoders.js:110` (`compactRgba16ToRgbStrip`)  
  The in-place compaction already avoids a second full-size buffer, but it moves three samples per pixel with per-sample loads and stores: roughly 0.15–0.2 s of a 60 MP 16-bit TIFF export. The import's RGB16 → RGBA16 packing, the same pattern in reverse, went from 70.7 to 35.1 ms at 24.3 MP when it moved whole words (#329).  
  _Suggested fix:_ Two pixels per step as 32-bit words where the plane is word-aligned on a little-endian host: R0G0 B0A0 R1G1 B1A1 in, R0G0 B0R1 G1B1 out. Pair k's writes end at word 3k + 3, never past pair k + 1's reads from word 4k + 4, so it stays in place; an odd last pixel keeps the sample loop. Same bytes. It is about 1 % of the export, so ship it with another app change rather than as its own release.

## Build and release

- **low/build** — Remove the wry patch once wry or Tauri expose WebKitGTK's memory-pressure settings (#282)  
  `src-tauri/Cargo.toml` (`[patch.crates-io] wry`), `src-tauri/src/memory_info.rs:apply_linux_memory_pressure_settings`  
  The Linux build sets the WebKitGTK memory limit to half of RAM through a [local wry 0.58.2 patch](../src-tauri/vendor/wry/NEGATIVE-CONVERTER.md). Every platform compiles the same source. A second copy could give the setter and the constructor different static state. `scripts/check-pinned-versions.mjs` checks this after a Tauri update.
  _Suggested fix:_ When a wry release exposes `WebContextExtUnix::new_with_memory_pressure_settings` or a process-wide default, and Tauri exposes it (a runtime attribute or builder setter) or depends on that wry: drop the patch section, the Linux `tauri-runtime-wry` dependency and the fork branch, and call the released API from `apply_linux_memory_pressure_settings`; `docs/memory-budget.md` "Linux" describes the current arrangement.

## Public pages

## Other

- **low/perf** — Export lanes still plan 50 B/px, a figure not re-measured since #256 changed the lane (2026-11-01 review)  
  `negative2positive/src/app/batchExportScheduler.js:46` (`LANE_BYTES_PER_PIXEL`)  
  The constant's comment keeps the old 50 "until the #230 harness measures the new per-lane peak". At 60 MP that is 3 GB per lane, so a 16 GB machine (6 GiB budget, half of it for lanes) plans one 60 MP lane at a time. Since then #329 and #330 alone took 9 B/px off dust detection's peak and 1 B/px off its kept state, among the other planes a lane holds. An over-estimate costs batch throughput and an under-estimate risks WebKit's kill limit, so this needs a measurement, not a guess.  
  _Suggested fix:_ Run S9 (`npm run bench:interactive -- --scenarios s9`) with the 60 MP fixtures on an otherwise idle machine (one heavy run at a time, at least 8 GB free disk for swap). Read the per-lane renderer peak with dust removal on and off, for 8- and 16-bit outputs, and set the constant to the measured peak plus a margin; `planBatchParallelism` and the hidden-window gate follow it.

- **low/research** — Interactive full-resolution conversion preserves an independent source by copying it into the worker (targets without shared memory, and 8-bit files)
  `negative2positive/src/app/conversionWorkerClient.js:createConversionWorkerClient`
  Batch export no longer copies: its lanes borrow the decoded base or take over a geometry output (`handoff`, #250) and release their caches after each frame, and #256 releases the base and the geometry output as soon as a batch frame is converted (`releaseEarly`) and slices large frames into the conversion band pool, releasing a batch-owned geometry output once sliced. On a cross-origin isolated page (#264, docs/cross-origin-isolation.md) the editor's RAW and 16-bit TIFF/PNG planes and their geometry frames live in shared memory: the open photo's full-resolution conversion posts the plane without a copy and its worker reads a view, and the band pool's bands copy their rows in their workers. Lens correction preserves a shared input in a new fully written shared output (#229 review, R2-042). Auto Frame-adopted and roll-adopted worker rotations can still supply plain 16-bit frames on isolated pages; those full-resolution conversion sources still clone and remain outside the zero-copy acceptance claim. What still clones: those adopted frames; the copy path on every target without shared memory (the macOS desktop app, whose WKWebView reports `crossOriginIsolated` without `SharedArrayBuffer`; a host serving the app without COOP/COEP; until checked, Windows WebView2 and Linux WebKitGTK; see `docs/raw-decoding.md`), 8-bit files everywhere (promoted to 16 bits in the worker), and the preview client's cached source/analysis inputs on the copy path (#204 adds main-thread per-slot 8-bit promotion reuse); large one-off worker heaps are then released. This is an explicit ownership/memory tradeoff for the editor's planes, not a claim that all current slider previews clone full scans.
  _Next step:_ Measure repeated interactive full-resolution workloads on the targets without shared memory (the macOS app first) before changing residency there. Any redesign must retain caller usability, bound resident worker heaps, avoid detached cache buffers and preserve cancellation/export behavior. #229 review R1-097 also records the page-path roll detector's one main-thread 8-bit copy per frame (about 241 MB at 60 MP on the copy path): its decode is shared with foreground adoption, sessions and prefetch, so `owned: true` would detach their base. The original #251 zero-copy target is still unmet on that path; a future transfer requires an adoption/hand-over lease. #252's RAW frame worker keeps detection on its own planes.

- **low/bug** — Preview and full-quality saturation/vibrance use different colour math, so the interactive preview does not match the export  
  `negative2positive/src/workers/pixelAdjustments.js:166`  
  When doHsl is true, quality==='preview' scales chroma around luma using HSV saturation (`(max-min)/max`), while 'full' converts to HSL, adjusts s, and converts back. These produce visibly different hue/lightness for saturated colours. main.js renders the interactive preview with 'preview' (4385) and exports with 'full' (9324, 9331), and stripLegacyToneSettingsForSilverCore zeroes `saturation` but …  
  _Suggested fix:_ Use one formula for both qualities (the luma-chroma scale is cheaper and adequate; if the HSL result is preferred, use it for preview too — the preview is only 250 k pixels). Also decide whether vibrance/CMY should be stripped under SilverCore like saturation is.

- **low/quality** — Hard high/medium switch changes the applied correction by a third (0.9 vs 0.6 damping) and the verdict is computed from different sample sets in the interactive (250k-pixel preview) and batch (full-res) paths _(verified)_  
  `negative2positive/src/app/autoWhiteBalance.js:229`  
  (Since #248 the interactive estimate reads the viewport-independent 1024 px auto-WB sample instead of the display preview.) The same raw estimate is damped at 0.9 when 'high' and 0.6 when 'medium'; e.g. raw wbB=1.35 -> 1.310 vs 1.197, raw 1.20 -> 1.178 vs 1.116. The verdict flips on hard thresholds (coverageHigh 0.02, magnitudeHigh log 1.35, disagreementHigh 0.035), and main.js runs the estimator on state.previewSourceImageData (a 250k-pixel step-downsample, main.js:4574) for viewed files but on the full-resolution pro…  
  _Suggested fix:_ Make the strength continuous (interpolate 0.6..0.9 from the distance to the 'high' thresholds) and run both paths on the same downsampled source (downsampleImageDataForMaxPixels(processed, 250_000)) before dust removal so viewed and unviewed files agree.

- **low/quality** — Three hand-rolled worker bridges duplicate lifecycle code with different error semantics  
  `negative2positive/src/workers/workerBridge.js:10`  
  conversionWorkerClient.js:7-35, rawPostDecodeClient.js (one disposable worker per RAW decode since #232; it replaced the shared sensorDefectsClient.js) and workerBridge.js:6-76 each own `let worker / requestId / pending Map / getWorker() / onmessage lookup / onerror reject-all + terminate`. Behaviour diverges: workerBridge returns null on any failure (125-128) and logs nothing; conversionWorkerClient rejects and logs; rawPostDecodeClient adds a ping/timeout handshake and stage-wise main-thread recovery that the ot…  
  _Suggested fix:_ Create `workers/createWorkerClient({ url, name, pingTimeoutMs })` returning `{ request(message, transfer, onProgress), terminate() }` with one implementation of the pending map, crash handling and optional ping; rebuild the three clients on top of it.

- **low/security** — Direct-download macOS entitlements opt out of hardened-runtime protections (dyld env vars, unsigned executable memory, JIT) that the app does not need  
  `src-tauri/entitlements.plist:8`  
  entitlements.plist (used by the non-App-Store Developer ID build via tauri.conf.json bundle.macOS.entitlements) grants `cs.allow-jit`, `cs.allow-unsigned-executable-memory` and `cs.allow-dyld-environment-variables`. Tauri on macOS renders through WKWebView, whose JavaScript/WASM JIT runs in the separate WebContent XPC process, so the host binary needs none of these: `allow-dyld-environment-variabl…  
  _Suggested fix:_ Drop `allow-dyld-environment-variables` and `allow-unsigned-executable-memory` (keep `app-sandbox false`); also try removing `allow-jit`, since WebContent is a separate process. Rebuild with `npm run tauri:build` and run the smoke flow in the desktop DMG — verify it launches and …

## Test coverage

- **medium/test** — S2's input→draw is set by each drag's input phase, which the press pins near the worst case, and a 60-changes/s drag can be paired with a move not dispatched yet  
  `scripts/perf/lib/session.mjs drag()`, `scripts/perf/lib/metrics.mjs dragInputs/dragMetrics`  
  Chrome dispatches mouse moves at the next BeginMainFrame (about 1 ms after a frame's time) unless they are older than the frame's time, so a move waits up to one frame depending on its phase in the frame. `drag()` starts `runPaced` right after the awaited hover move (frame-aligned) and `mousePressed`, so on an idle main thread every move lands 1.5–5.5 ms after a frame start and waits 13–16 ms; a press that meets a busy main thread gives a later phase. At e101b5df, three repetitions read contrast 15.3, 15.4 and 16.5 ms and temperature 16.2, 16.6 and 17.2 ms (p50): the moves' wait (13.6–15.5 ms) followed the phase (2.3–4.0 ms) while the tick stayed at 1.6–1.9 ms (#272, Chrome 155, small fixture). Separately, `newestInputIndex` compares a picture's cause with move platform timestamps, so with a value change on every move (coreExposure) and a phase under about 3 ms a picture is paired with the next move, which was not dispatched yet: reported about 1 ms instead of about 17 ms on a synthetic stream through `dragMetrics`, and in a 60 MP run at e101b5df an exposure drag at a 1.6 ms phase, whose moves each waited 16.0 ms, reported p50 2.7 ms. Found by #272.  
  _Suggested fix:_ Pair a picture with the newest input whose handling (`handledT`) precedes its cause, still measuring from that input's move timestamp; record the phase (median of move `t` minus the preceding rAF frame time) per drag; and start the paced schedule at a chosen offset after a rAF (or spread the offset over repetitions) so S2 compares like with like. Re-record S2 baselines after the change.

- **medium/test** — settingsSnapshot test fixture is hand-written, already stale (wbAutoConfidence), and cannot detect keys silently dropped by the copier _(verified)_  
  `negative2positive/src/app/settingsSnapshot.test.mjs:6`  
  deepCopySanitizedSettings enumerates fields by hand; any key added to sanitizeSettings() (main.js:3251-3300) but not to the copier is silently dropped from per-file settings, batch 'apply to selected' and cloneSettings. The test's makeSafeSettings() is a second hand-written list that mirrors the copier rather than the producer, so it can never notice an omission - it already lacks `wbAutoConfidenc…  
  _Suggested fix:_ Export a single `SANITIZED_SETTINGS_KEYS` array from settingsSnapshot.js and have both sanitizeSettings (main.js) and the copier iterate it; in the test assert `Object.keys(deepCopySanitizedSettings(fixture)).sort()` deep-equals that list and that no value is `undefined` (`for (c…

- **medium/test** — The engine smoke runs one fixed-parameter invocation (all sliders 0, filmPreset 'none') and never compares two runs, so slider and preset regressions go undetected  
  `negative2positive/src/silvercore/util/silvercore16.smoke.mjs:67`  
  silvercore16.smoke.mjs calls convertColorWithSilverCore exactly once (lines 67-79) with `filmPreset: 'none', brightness: 0, exposure: 0, contrast: 0, temperature: 0, tint: 0` and never runs a second configuration for comparison, so no assertion pins the direction or magnitude of any Step-3 control. Three round-1 engine findings would each be caught by a two-run differential assertion here and each…  
  _Suggested fix:_ Engine level, in silvercore16.smoke.mjs: (a) loop `exposure` over [-300,-100,-50,-36,0,50,300] and `brightness` over [-100,-50,0,50,100], assert `meanLuma16 > 512` and monotonic non-decreasing luma with the slider; (b) run the same input with `temperature: 0` and `temperature: 60…

- **medium/test** — The only test that executes the SilverCore engine is not run by npm test, and its assertions would pass on non-inverted output  
  `negative2positive/src/silvercore/util/silvercore16.smoke.mjs:121`  
  silvercore16.smoke.mjs is the sole test importing silverAdapter/Engine/CurveEngine/ImageProcessor (no *.test.mjs imports any engine module). run-tests.mjs only globs `.test.mjs`, package.json has no script for it, and no workflow/doc references it. It passes today in 12 ms, so it is cheap to wire in. Its three assertions (range in [0,65535], >50% of pixels changed, some sample not a multiple of 25…  
  _Suggested fix:_ Rename to silvercore16.test.mjs (or add `*.smoke.mjs` to the run-tests glob with a SKIP convention). Add an inversion assertion: mean output R of the left column > mean output R of the right column, and output G increasing down Y; assert alpha stays 65535. Keep the sub-8-bit chec…

- **medium/test** — derive-noritsu-lut.mjs writes a profile the adapter refuses; no contract test checks that presets/PROFILES are accepted by the adapter _(verified)_  
  `scripts/derive-noritsu-lut.mjs:152`  
  The script emits resources/profiles/noritsu.bin (196,608 bytes, shipped), EnhancedProfiles.PROFILES lists 'noritsu' and the 'noritsu-lab' preset requests it, but silverAdapter's ENHANCED_PROFILE_SET omits it, so `normalizeEnhancedProfile` maps it to 'none'. The script is therefore effectively dead and the three sources of truth (script, PROFILES, adapter set, preset) can drift silently because no …  
  _Suggested fix:_ Add pipeline/silverAdapter.test.mjs: export `ENHANCED_PROFILE_SET` (or `normalizeEnhancedProfile`) and `buildSilverCoreParams`; assert `PROFILES` is a subset of the set, that for every film preset `normalizeEnhancedProfile(p.settings.enhancedProfile) === p.settings.enhancedProfil…

- **medium/test** — Core conversion math and pipeline adapters have no unit tests; 20 of ~45 non-DOM modules are pure but untested _(verified)_  
  `scripts/run-tests.mjs:19`  
  Inventory of negative2positive/src modules without a colocated *.test.mjs, classified by grepping for document/window/self/Worker/fetch usage. PURE OR NODE-TESTABLE (no browser globals): pipeline/silverAdapter.js (292 lines — param sanitization, film base compensation, mode routing; exports convertColorWithSilverCore/convertBwWithSilverCore/convertPositiveWithSilverCore/invalidateSilverCoreCache),…  
  _Suggested fix:_ Add, in priority order: (1) silverAdapter.test.mjs — feed a synthetic 16x16 ImageData through each mode with edge-case settings (NaN/undefined/out-of-range sliders, every filmPreset id) and assert finite output in range; (2) CurveEngine.test.mjs — for every toneProfile assert LUT…

- **medium/test** — Smoke never exercises RAW decode, 16-bit/TIFF export, dust removal, lens correction, undo/redo, film presets, Step-3 sliders or language switching _(verified)_  
  `scripts/smoke-test.mjs:184`  
  The flow is: load 8-bit JPEG -> auto-frame click -> convert -> curve drag -> batch of two JPEGs -> individual PNG download. Export runs with the defaults (`exportFormat: 'png', exportBitDepth: 8`, main.js:2025-2026), so the 16-bit PNG/TIFF encoders, the __image16 plane, the RAW loaders (libraw-wasm, nefJpegPreview, sensorDefects), dust detection/inpainting, lensfun, undo/redo, film presets and eve…  
  _Suggested fix:_ Add scenarios behind flags so the base run stays fast: (1) click `.bitdepth-btn[data-bitdepth="16"]` + TIFF and single export, decode with UPNG/UTIF and assert depth 16 and a non-x257 sample; (2) move `#coreExposure` to -50/-300 and assert luminance > 3; (3) pick a preset then mo…

- **low/quality** — Eight files each hand-roll a permissive globalThis.ImageData shim that skips the browser's length/type validation _(verified)_  
  `negative2positive/src/app/exportImageEncoders.test.mjs:5`  
  exportImageEncoders.test.mjs:5, filmBaseDetection.test.mjs:12, imageDataOps.test.mjs:12, sprocketFrame.test.mjs:17, workerBridge.test.mjs:31, silvercore16.smoke.mjs:19, eval-autoframe.mjs:30 and eval-dust.mjs:17 each define `class ImageData { constructor(data, width, height) { this.data = data; ... } }`. A real ImageData throws when `data` is not a Uint8ClampedArray or `data.length !== width*heigh…  
  _Suggested fix:_ Create negative2positive/test-helpers/imageDataShim.mjs exporting `installImageDataShim()` that throws `RangeError` unless `data instanceof Uint8ClampedArray && data.length === width*height*4` (mirroring the DOM constructor), and import it at the top of every test/eval/smoke that…

- **low/test** — ZipStoreWriter test covers only a 3-entry success path; abort(), the ZIP32 limit guards, duplicate names and canUseBrowserZipStreaming are untested _(verified)_  
  `negative2positive/src/app/zipStoreWriter.test.mjs:56`  
  The test adds three small blobs, closes, and re-reads with JSZip. It never calls `abort()`, never drives `ensureZipU32`/`ensureZipU16` (the code round 1 found throws mid-batch and discards already-written entries), never adds the same name twice (round 1: duplicate entries from RAW+JPEG pairs), and does not touch the exported `canUseBrowserZipStreaming`. Since the smoke does not reach the streamin…  
  _Suggested fix:_ Add cases: `addBlob('a.png')` twice -> assert it throws (or auto-suffixes) rather than writing two entries; `writer.position = 0xFFFF_FFF0` then `addBlob` -> assert it throws before any byte is written and `writable.chunks.length` is unchanged; `abort()` -> `writable.aborted === …

- **low/test** — jpegSize.test.mjs duplicates nefJpegPreview.test.mjs under a non-existent module name with a stale rationale, and pins a threshold that makes the extractor's own size check dead  
  `negative2positive/src/silvercore/util/jpegSize.test.mjs:4`  
  There is no jpegSize.js in silvercore/util; the test reaches into ../../app/nefJpegPreview.js and re-tests readJpegDimensionsFromSOF, which nefJpegPreview.test.mjs already covers. Its header says it imports the function directly 'to avoid pulling in utif at module-load time', but nefJpegPreview.js imports nothing (its own header says it eliminated the UTIF dependency). Test 9 asserts the dimension…  
  _Suggested fix:_ Fold the unique cases (SOF at a non-zero offset, SOF2, truncated-before-SOF, bad args) into nefJpegPreview.test.mjs and delete jpegSize.test.mjs. Move the size threshold out of readJpegDimensionsFromSOF into extractNefPreviewJpeg (single check) and update the test to assert the r…

- **low/test** — Auto-frame step asserts only that OpenCV loaded, not that a frame was detected or applied _(verified)_  
  `scripts/smoke-test.mjs:199`  
  After clicking #autoFrameBtn the script waits for `window.cv.Mat` and logs 'auto-frame analysis ran'. `applyAutoFrameToCurrent()` is fire-and-forget (main.js:7525-7527); a detection that returns null, throws inside its promise chain, or declines on low confidence leaves the DOM unchanged and the smoke passes. The whole autoFrameAnalyzer (1,430 lines) therefore has no end-to-end assertion, and the …  
  _Suggested fix:_ Record canvas dimensions / the crop overlay before the click and wait for a visible outcome: the auto-frame toast text (i18n `autoFramePreviewDetail`) or a change in `#mainCanvas.width/height`; fail if neither appears within 30 s. For determinism, add a fixture with a clear frame…

## Simplicity roadmap #181 — validation still outstanding

- **#182 real colour accuracy:** the bundled model executes in Chrome, but the
  repo lacks paired manually balanced references/masks for face ΔE and named
  locomotive/cab files. Establish a real-scene before/after set before claiming
  those quality acceptance criteria. Synthetic tests with hand labels do not
  validate model recognition accuracy.
- **#186 HDR headroom:** the current 16-bit output is bounded sRGB. The gain-map
  container preserves its measured ratio, usually near identity; it cannot
  restore clipped highlights. Add a scene-linear HDR rendition and validate
  an HDR display/Photos/Safari before claiming enhanced highlight range.
- **#188/#183 physical inputs:** validate camera-original HEIC orientation on
  Safari/iPhone and real 120/135 edge text, mirrored lettering and year symbols.
- **#190 platform acceptance:** run native folder arrival/stop tests on macOS
  and Windows/Linux, plus the MAS App Sandbox lifetime test in mas-release.md.
  The Rust/JS tests alone do not establish platform picker permissions.

<!-- #229 review: settle lane -->
The #229 settle review fixes R1-057/R1-058/R1-090/R1-091/R2-060 and
R1-043/R1-044/R1-088/R1-028/R1-143 are documented in
[the realtime preview notes](realtime-preview-2026-09-06.md#229-review-comparison-preparation-and-viewport-settle).
Comparison preparation and snapshot display rebuilds now stay outside input;
viewport retries preserve current exact planes. Targeted tests assert these
contracts and smoke checks inspect the actual displayed frame and source size.
