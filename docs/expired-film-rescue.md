# Expired film rescue (过期卷抢救)

The automatic colour correction is the user's choice. A new photo has none:
`createDefaultSettings` starts it with what `startsColorCorrected()` says,
which is off unless the user switched the correction on for the whole roll
(`state.colorCorrectRoll`) or entered the expired-roll session.

- **One-click color correction / 一键色彩校正** (`#studioColorCorrect`, the
  Edit pane, above CMYD) is the open photo's switch, one undo step in each
  direction (`toggleColorCorrection` → `setExpiredEnabled`). On measures the
  converted positive; a measurement the photo still has is kept, so off and
  on again is the same picture.
- **Correct the whole roll / Turn it off for the whole roll**
  (`#studioColorCorrectRoll`, under the switch) appears only while another
  photo of the roll differs from the open one. It gives the open photo's
  choice to every photo, opened or not, and to the photos added later
  (`applyColorCorrectionToRoll`): one undo step for the roll
  (`captureSnapshot`'s roll transaction, as the film type's), saved with the
  project (`roll.colorCorrection`, optional, `rollProject.js`). A queued
  photo takes it in its recipe, or with its Studio colours while it has no
  recipe yet (`setItemColorCorrection`, `itemColorCorrected`).

The correction and the automatic gray point exclude each other: the
per-band balance would fight a global gain, so
`automaticWhiteBalanceResult` estimates nothing for a corrected frame.
Switching the correction on drops automatic gains (`dropAutomaticGrayPoint`);
switching it off estimates them again
(`estimateGrayPointWithoutCorrection`): the first conversion's estimate, on
that conversion's sample where this source still has one, then the anchored
one where the photo has a semantic map, which is what a photo that was
never corrected carries. A queued recipe that loses the correction is
marked automatic (`item.automaticSettings`) and its next conversion
estimates the gains, as a lane does for a recipe nobody edited. The user's
own white balance (a sampled gray point, the gain sliders) stays in both
directions.

Where a photo starts corrected, `maybeAnalyzeExpiredRescue` measures the
converted positive once per conversion source (file, crop, film type), right
after the automatic conversion, with no undo step. Reset colour puts a photo
back to what a new photo of this roll starts with, and measures the
uncorrected conversion again instead of stacking corrections. CMYD remains
available for manual refinement. The
Expired tab and its per-photo checkbox, Analyze and Reset belong to the
explicit expired-roll entry; leaving that entry hides the tab and each photo
keeps its correction (the Edit pane's switch turns it off). A positive in
edit mode is the user's to edit: outside the session the positive-mode
select turns the correction off for edit mode, and correct mode keeps what
the photo had or takes the roll's choice (its export stays the source); the
session keeps the rescue in either mode. Because the measurement is taken once per source, Apply Crop
converts after its crop-area detection has settled while the rescue is on
(docs/crop-apply-and-analysis-worker.md); with the rescue off for a
photo, Apply converts at once with the miss outcome. With an
analysis area, a measurement reads the engine's analysis-area preview: the
base's area sample converted with the frame's levels, the same pixels
whether the frame is the opened photo's display level, a light-table tile or
an export lane's full frame, so a photo measures the same opened or not
(`expiredAnalysisSample`; the two-stage smoke's crop-then-leave scene holds
the lane to the opened photo). The exact render and the settled preview-tier
tick (`rerenderWithCoreControls`; for a display-size source that tick is the
frame on screen) bring that preview while the rescue is on, ticks with newer
input queued skip it, and `processNegative`'s automatic pass converts again
when a crop-area hit lands during its dispatch, so the frame it measures
carries the hit's sample. A two-stage swap whose window edited the
conversion measures the full decode at the settled values first
(`docs/two-stage-raw-import.md`). Without an
area, measurements read the frame on screen with its 16-bit plane inside
the border buffer. On a software WebGL renderer (CI's headless Chrome) a
rescued photo keeps the CPU display (#253); the smoke harness starts its
dev server with `VITE_GPU_DISPLAY_MODES=force` so its GL-pixel checks see
the same display as on a GPU (`GPU_DISPLAY_MODES_FORCED`, the modes'
self-test still decides), and builds leave it unset. The smokes of what a
corrected photo measures on its way in (the two-stage import, the pale
base, the live film-type crossings) boot with `?rescueDefault=on`, which
starts every photo corrected as a roll with the choice does; the other
smokes run on photos without the correction, a new photo's state. Right after a slider release (the
plane still in the preview worker) or while Apply Crop's crop-area detection
runs, the switch (both directions), the rescue checkbox, Analyze and Reset
colour wait for them
(`settleMeasurementInputs`, docs/crop-apply-and-analysis-worker.md).
Preview, export, saved projects and color sync share the existing rescue
settings.

The separate expired-roll entry remains available for rolls that were shot
or developed long past their date. It applies to both kinds of input:

- **Expired negatives** go through the normal conversion first (film base,
  histogram levels, tone curves) and are then rescued as a positive.
- **Expired positives** (aged slides, or scans a lab already converted) are
  rescued directly.

The rescue is a post-conversion stage on the positive, so it never touches
the negative pipeline and works the same for RAW, TIFF, PNG and JPEG.

## What an aged roll does to a positive

Colour and tone are corrected separately, and both by density (luminance).
Per-channel levels — the classic "auto colour" — assume the darkest pixels
are neutral black; on a roll with heavy crossover the darkest pixels are
green, and per-channel levels then turn a grey excavator cab magenta. So:

| Symptom | Cause | Stage that answers it |
| --- | --- | --- |
| Overall cast (blue, magenta, green…) | the dye layers lose speed at different rates | the colour table: per luminance band, the near-neutral pixels' mean colour is measured; the offset that brings it onto its luminance is added to every pixel of that density (the overall cast is the population-weighted part, "Neutralise") |
| Crossover: shadows lean one way, highlights the other | the layers also fade with different gammas | the same table: what varies with density beyond the overall cast ("Crossover"). A cyan sky and a magenta wall may share a red value and need opposite corrections, so this is indexed by the pixel's luminance, not a per-channel curve |
| Fog: the black point floats up, contrast collapses | base density grows with age | one tone curve shared by the three channels: black / white points from the luminance histogram (0.5 % / 99.5 %), so neutrals stay neutral |
| Thin, dark midtones | an old roll is slower than its box speed | the shared curve's brightness gamma, defaulting from where the leveled midtones sit |
| Flat tonality | range loss | the shared curve's soft tanh S-curve, defaulting from how much range the levels had to recover |

| Uneven fog: one edge or corner fogged more (light piping at the cassette lip, the outer turns of the roll, an uneven bath) | fog is not the same everywhere on the frame | **OpenCV**: per-channel local dark floor (wide erosion = minimum filter, light blur) on a small copy; one robust quadratic shape fitted to the channels' mean floor, each channel taking it with its own strength; subtracted per pixel |
| Flat local detail | haze inside the emulsion | **OpenCV**: local luminance mean (Gaussian blur) as a grid; deviations from it are amplified (a wide-radius clarity), opt-in because it also lifts grain |

Grain is left alone on purpose: it is part of the roll, and any smoothing
would have to be a separate, opt-in tool.

## On a print

A photo printed from its negative (`docs/print-model.md`, every new photo) has had
its exposure, its contrast and most of its balance chosen when the correction looks
at it; the aging of a film is among the errors its balance was fitted on. The
correction then leaves the tones alone (no levels, no lift, no S-curve) and takes
three fifths of the color offsets (`ON_A_PRINT` in `expiredRescue.js`; the
measurement carries `printed`). The fog surface works as everywhere. Finished
positives and the earlier color models get all of it, as before.

Measured on simulated scans of photographs that are known, on films that have lost
up to 0.45 decades of speed and 38 % of a layer's contrast and gained up to 0.38 D of
fog (median over 40 frames; distances in CIEDE2000 and L* to the photograph itself):

| aged film | color and tone | lightness | contrast (1 is right) | cast of the greys |
|---|---|---|---|---|
| before the print model, corrected | 21.3 | 21.4 | 1.23 | 2.1 |
| print, not corrected | 9.8 | 8.8 | 1.18 | 2.7 |
| print, the correction in full | 12.0 | 12.2 | 1.37 | 1.3 |

and how much of the color offsets to take, without the tone part (120 aged frames
and 40 fresh ones; distance of the colors in a*b*, then the cast of the greys):

| | 0 | 40 % | 60 % | 80 % | 100 % |
|---|---|---|---|---|---|
| aged, mean distance | 8.19 | 7.86 | 7.88 | 8.03 | 8.31 |
| aged, cast | 2.30 | 1.83 | 1.48 | 1.24 | 1.08 |
| fresh, mean distance | 8.03 | 8.01 | 8.15 | 8.39 | 8.75 |
| fresh, cast | 2.11 | 1.37 | 1.02 | 0.88 | 0.86 |

What the full offsets take beyond that is the scene's: a blue sky goes grey. A
stretched range is further from the photograph at every strength, on black and white
prints too (mean error 6.2 L*, 6.5 at a quarter of it, 8.0 in full).

## The layers of a roll

Everything above works on the positive, one photo at a time. One part of an
aged colour negative's damage is better answered earlier and for the roll as
a whole: its three dye layers no longer have the same characteristic curve.
One layer has lost speed (its toe starts later), another contrast (its curve
is flatter or bends). The colour that results depends on each layer's own
density, so no gain and no levels remove it, and it is the same on every
frame. On the roll this was developed on (Vision3 500T, three years past its
date) blue sat 0.07 D above green in the thin parts and 0.18 D below it in
the dense parts, and after the roll's curves the frames differed from each
other by about ±0.02 D only.

The print model of new photos (`docs/print-model.md`) answers that itself: it
works on the densities of the separated layers and balances the contrast of each,
for the frame and for the roll, corrected or not. On eight simulated aged frames the
cast fell from 92 to 4.6 and the crossover from 75 to 7 with the one-press
correction, against 3.6 and 6.7 for the earlier neutral-axis model with the curves
below. What follows is for the earlier color models, whose recipes keep it.

`negative2positive/src/pipeline/layerCurves.js` measures and applies it there:

- **Measured by the roll analysis** (`runRollAnalysis`, automatic on import
  or the Roll drawer's button; `docs/roll-analysis.md`). For every inlier
  frame of a colour roll with a film base, `measureSilverCoreLayers`
  (silverAdapter.js) reads the frame as the conversion would (flat field,
  film-base gains, analysis area) and fills two joint histograms: green
  density against red density, and against blue. Density is
  `-log10(value / 65535)` on that plane.
- **`buildLayerCurves`** pools the frames with equal weight each. For every
  green density the roll shows often enough, the median red (blue) density of
  the pixels there is the layer's curve against green: half of what the roll
  has at that density is redder, half less red. Smoothed, made monotone and
  inverted, it maps the layer onto green: 33 nodes per layer between the
  roll's thin and dense ends, slopes continued outside. A roll needs
  **6 frames**; and where both layers stay within **0.02 D** of a straight
  line there are no curves at all, because a line is what the engine's
  per-channel levels already answer. A healthy roll gets none.
  Only film is read: a pixel brighter than the film base (by more than
  0.05 D in any channel after the gains) is bare light, a perforation or
  the gap beside a strip, and a value clipped black has no density. And a
  departure above **0.3 D** is no film's: what was measured was a holder
  or a frame that is no negative, and the roll gets no curves.
  (Matching the layers' histograms quantile by quantile was tried first; a
  scene's red and blue vary more than its green, and the wider histograms
  bent the curves of a healthy roll.)
- **Stored with the roll's record**: `rollFrame.layers = { curves,
  channelData }`, where `channelData` is the roll's shared tone analysis
  measured a second time under the curves. The id of the curves is a hash of
  their numbers.
- **Applied with the colour correction.** `buildCoreConversionSettings` hands
  `layerCurves` and that `channelData` to the conversion only while the
  photo's colour correction is on (`rollFrameLayers`): the Edit pane's
  "One-click color correction", the whole-roll button, and the expired-roll
  session, whose photos start corrected. The film-base compensation then
  runs every value through one table per channel: gain, then the layer's
  curve (green has none). Preview, GPU preview, export and banded export read
  the same preprocessed plane, and their caches carry the curves' id.
- **The rescue is measured after them.** The switch now changes the
  conversion, so `setExpiredEnabled` converts the photo again and measures
  the rescue on that frame (`remeasureExpiredAfterRetype`; the curves' id is
  part of the frame's interpretation tag, `layerReading`). Off again converts
  without the curves and estimates the automatic gray point on that frame,
  so the photo is the one that was never corrected. A roll analysis that
  changes a frame's curves, or Clear roll analysis, drops the rescue's
  measurement of that frame (`dropExpiredMeasurement`); it is taken again
  when the photo is opened or exported.

The Expired tab's diagnosis says which it is: "Film layers: balanced on the
negative, measured on N photos of the roll", "the roll's layers still agree",
or "not measured" for a photo outside a roll analysis.

Limits: the frames have to show the picture. A scan with the holder and the
perforations inside its analysis area (no crop) reads the holder as dense
film; the 0.3 D limit then refuses the curves instead of applying them. On
the 500T roll's own densities (image areas only) the estimate gives red
+0.16 D over most of the range and blue from -0.07 D in the thin parts to
+0.10 D and more in the dense ones, as the offline measurement did.
Black-and-white film has one layer and positives are not measured.
The dynamic-range compression's preparation (`drcPrepFor`) reads the plane
with the gains only, so its estimate does not see the curves. Fewer than six
frames, or frames that are all one subject, give no curves rather than wrong
ones. The curves bring the layers onto green; what the green layer itself
lost (speed, range) stays with the stages above.

## Implementation

The correction has a global part (per-channel curves) and a spatial part
(what varies across the frame). The spatial part is measured with OpenCV.js
in the auto-frame worker, which already loads the build (#245; the page
loads its own copy only when the worker request fails), and stored as a few
numbers, so it is applied everywhere without OpenCV: in the export worker,
the 16-bit export and batch exports.

`negative2positive/src/analysis/expiredRescueOpenCv.js`:

- `sampleExpiredSpatialInput(image, { region, borderBuffer, placement })`
  (page, no OpenCV) area-averages the analysis region to ~160 px; its sliced
  variant sums the rows in ~12 ms slices with the same arithmetic, so the
  sample is identical, and stops when the photo or conversion source
  changes. Only this sample (~0.14 MB) goes to the worker.
- `measureExpiredSpatialMapsFromSample(sample)` (worker, needs
  `globalThis.cv`) runs, per channel, `cv.erode` with an elliptical kernel
  22 % of the width (the local dark floor), a light `cv.GaussianBlur`, and
  `cv.resize` (INTER_AREA) to a 32-wide grid; the luminance goes through a
  5 % blur to the same grid for the local mean. Every Mat is released.
  `measureExpiredSpatialMaps` is the two in one call.
- `expiredAnalysisFromMaps(maps, sample, settings)` fits the surface and
  re-measures the curves on the flattened sample, on the page.

`negative2positive/src/pipeline/expiredRescue.js` is a pure module with no
DOM and no OpenCV:

- `fitExpiredSpatial(maps)` fits one quadratic floor to the mean of the
  three channels' grids of minima with an asymmetric robust loss (cells
  above the surface, i.e. bright content, lose weight fast; cells below keep
  pulling it down), so a bright wall is not read as fog. Each channel then
  takes that shape as `offset + scale × shape` (weighted least squares with
  the shape fit's weights, scale 0 to 3: 3 is a fog in one dye layer only).
  The surface lives in frame coordinates, its amplitude is reported per
  channel, and it never removes more than 15 % of the range at any point.
  The three channels used to be fitted one by one, each choosing a quadratic
  or a plane by the 0.25 plausibility limit on its own. On a neutral frame
  whose floors differ by noise that split them: on a B&W reversal roll
  scanned with a Leica M11 (2026-11-29, typed a colour positive) red and blue
  of one frame fell back to planes while green's quadratic, at 0.2455, was
  kept, so green alone lost up to 0.15 of the range. The colour table,
  measured on that flattened frame, read its darkest band as magenta (mean
  0.049 / 0.004 / 0.061 at luminance 0.018) and added green to every dark
  pixel: the export's shadows were green where green's fog was small and
  magenta where it was large (+15 in the darkest tiles' (2G − R − B) / 2;
  fog alone −30, colour table alone +28). `expiredFogSurface.test.mjs`
  rebuilds that split (33 levels before, under 2 after) and checks that a
  fog in one layer is still removed.
- `buildExpiredSpatialStage(settings)` / `applyExpiredSpatial(stage, u, v, px)`
  apply the surface (subtract, rescale so white stays white) and the local
  contrast (luminance deviation from the interpolated mean grid) to one
  pixel given its normalised position.

- `analyzeExpiredFilm(image, { region, borderBuffer, maxSamples })` samples
  the positive (8-bit, a 16-bit plane, or an ImageData carrying `__image16`)
  and returns a small plain object: luminance black / white points, eight
  luminance bands with their near-neutral mean colour, the overall lean.
  Near-neutral pixels weigh the colour decisions, and within a band three
  mean-shift steps settle on the densest near-neutral cluster (a film's
  neutrals gather there), so an orange cat on green grass keeps its
  colours. What it cannot decide: two populations at the same density that
  lean opposite ways (a magenta locomotive against green foliage, a grey
  cab against green rubble) — the larger one is taken as neutral, and the
  existing gray-point click, whose gains apply after the rescue, says
  otherwise when it should.
- `buildExpiredRescueStages(settings)` turns the analysis plus the strengths
  into the colour table (64 luminance bins × 3 offsets) and the shared tone
  curve; `applyExpiredTone(stages, px)` runs one pixel through them. When
  nothing leans the tone curve alone composes into the LUT fast path.
- `describeExpiredAnalysis(analysis)` gives the diagnosis panel its numbers
  and hue names.

The spatial stage, the colour table and the tone curve are the first stages
of the Step-3 adjustment chain in `pipeline/pixelAdjustments.js` and
`pipeline/pixelAdjustments16.js`, ahead of the WB gains, so the export
worker, the 16-bit export, batch exports and the settled CPU display all
render the same result. The chain receives the frame size
(`computeAdjustmentParams(settings, { width, height })`) for the pixel
positions; without it the spatial stage is left out.

The on-screen preview runs the same stages in the preview shader (#253,
`render/previewShader.js`, the mode variants of both programs; see
`docs/gpu-preview.md`), with the values `computeAdjustmentParams` gives the
CPU: the fog coefficients and limits as uniforms, the mean grid, the colour
table and the tone curve as float textures holding the module's float32
values, positions normalised to the display frame from the texel index. A
strength tick rebuilds only the stages (`buildExpiredRescueStages`) and
uploads 2 KB; the grid uploads once per analysis. Hold-to-compare turns the
stages off on screen and in the histogram. Exports and the settled CPU
display stay on `pixelAdjustments.js` / `pixelAdjustments16.js`; the shader
is display-only and checked against them (mean ≤ 1 level, p99.9 ≤ 3). Until
its idle self-test has passed (and for good where it fails, or on WebGL1)
a rescued photo keeps the CPU display. A never-opened frame in
a batch export is measured from its own positive before the adjustment
stage, with OpenCV (in the worker) when it can run.

Interactively the measurement runs in two phases: the global curves show at
once, then the worker measures the fog surface and the curves are
re-measured on the flattened frame and swapped in. The diagnosis shows
"OpenCV is loading…" until then, then the measured unevenness; if OpenCV
cannot run in the worker or the page, the global rescue stays and the two
spatial sliders are disabled. See `docs/crop-apply-and-analysis-worker.md`.
A fog-surface request joins the one in flight only when it measures the same
inputs (the positive and its 16-bit plane, the analysis area, the border
buffer, the uneven-fog strength of the flattening stage, the semantic map);
otherwise it measures again and supersedes it, so the stored measurement is
always the newest request's, taken with the settings of its call, as 1703835
measured every request (`expiredSpatialInputs`, #229 review R1-074).

## One correction for a roll

A roll ages as one piece: its fog, cast, crossover and lost speed are on
every frame, while what each frame shows is not. One frame cannot tell a cast
from a clear sky, a lawn or a sunset (a sky that fills the bright densities
is read as a blue cast there and goes pale; a night scene is read as lost
speed and lifted into day). What the frames of a roll agree on can.

**Match the roll** (Expired tab) takes the selected photos of the open
photo's film type and positive mode as the roll:

- `aggregateExpiredRoll(analyses)` (`pipeline/expiredRescue.js`) reads the
  frames' own measurements and returns the roll's record: the cast at 17
  luminances as the median over the frames, each weighted by the neutral
  population it has at that density (a frame that is all sky has little
  say); the fog floor and the ceiling as the 20th / 80th percentile of the
  frames' black and white points (a fifth of the roll may be mist or night);
  and the roll's median midtone under those levels. It needs three frames.
- `attachExpiredRoll(analysis, roll)` stores the record inside the frame's
  `expiredAnalysis` (`roll`), next to the frame's own reading, which stays
  as it was measured. `sanitizeExpiredAnalysis` keeps it, so it is copied,
  saved, restored and dropped (a film-type change) with the measurement.
- Every reader (`buildExpiredRescueStages`, `defaultExpiredRescueParams`,
  `describeExpiredAnalysis`) then works from the two combined: at each band's
  luminance the roll's cast plus a quarter of the frame's own departure from
  it; the roll's levels where they are wider than the frame's (a frame
  without a true black is not stretched to one); the roll's midtone, so
  every frame takes the same brightness. The pixel stages, the shader and
  the exports read the same stages as before and need no change.

In `main.js`, `matchExpiredRoll` collects the readings: a frame's stored
measurement, or, for a frame nobody opened or exported yet, a reading from
a 512 px render through `processFileWithSettings` (as a contact-sheet cell;
it serves the record only and is not kept as the frame's measurement). The
record belongs only to measured members of the selection, grouped by
import and stock. A project saves that membership, including frames still
awaiting their first full measurement. Only a matching film interpretation
can use it. The slider controls the share of the common cast (75% by
default). Levels and midtones reach the shared correction at 75%.
Matching, changing strength and unlinking are undoable across the group.
Automatic brightness and contrast follow the change.

Measured on 32 healthy colour film scans, aged in rolls of eight with one
synthetic ageing per roll (fog, range loss and gamma per layer) and compared
with the originals (mean CIELAB chroma distance / mean |dL|): aged 12.2 /
7.9; each frame on its own 9.5 / 7.8, 33 of 96 frames further from the
original than before the rescue; matched 6.1 / 5.0, 10 of 96 (the true cast
handed to the same stages gives 6.1). Rolls of three frames: 9.1 to 6.9;
of sixteen: 9.6 to 5.6. On the unaged originals the rescue alone moves a
frame by 8.5, matched by 4.5. The measurements, the 34 real expired scans
and the harness are not in the repository (test images from Wikimedia
Commons under their own licences).

What it does not solve: a roll whose every frame shows the same dominant
colour at a density (nine frames of kites against a clear sky) agrees on
that colour too; the semantic map of an opened photo still keeps sky and
foliage out of its own reading, but frames measured unopened have none.

## Settings

Per photo, flat keys like every other colour setting: `expiredEnabled`,
`expiredLevels`, `expiredNeutralize`, `expiredCrossover`,
`expiredBrightness`, `expiredContrast`, `expiredUnevenFog`,
`expiredLocalContrast`, and `expiredAnalysis` (the measurement, with its
`spatial` part: fog surface coefficients, offsets, amplitude and the local
mean grid). The strengths travel with "Sync color", recipes and
"Apply strengths to selected"; the analysis is never copied, each frame is
measured on its own tones. A measurement fills brightness and contrast
while they are automatic: at the defaults, or at what the previous
measurement set. A crop, a confirmed image area or a semantic map measures
the frame again and they follow, as a fresh decode of that frame (a batch
lane, a photo left inside a two-stage window) sets them from its one
measurement; values the user moved stay.

A measurement belongs to the interpretation it was taken on (film type and
positive mode). A film-type change through a frame's recipe (the roll
decision's automatic retype of #231, "These are B&W slides", Apply film type
to roll; `filmTypeOverride.js`) drops it, and puts brightness and contrast
that still hold the values it set back to the defaults; values the user moved
stay. The frame is then measured in its new mode like a first measurement:
when it is opened or converted (the automatic retype converts the open photo
through `processNegative`), or in its export. "These are B&W slides" only
converts the open photo again: `remeasureExpiredAfterRetype` measures the
first frame of the new mode once it has settled, with its 16-bit plane, and
Studio is busy until then. A semantic colour pass still running when the
film type changes is dropped (#229 review R1-017). Completed semantic anchors
are invalidated by the same interpretation rule, including the live film-type
buttons and positive-mode select in Step 3. Those controls remeasure the new
converted frame through `remeasureExpiredAfterRetype`; user strengths, other
settings and manual white balance survive. Undo restores the old interpretation
and its anchors together.

Every frame `convertFromCurrentSource` returns carries the interpretation it
was converted with (`__interpretation`), and a measurement only reads a frame
of the photo's current one (`frameOfCurrentReading`). After a click on Color,
the display can already show the new mode's preview while the photo's
full-resolution frame is still the old mode's (its own render was superseded
by the retype). `remeasureExpiredAfterRetype` used to measure that frame: on a
negative typed positive and then set to Color, the colour correction was
measured on the uninverted scan and applied to the colour negative (a levels
stretch from 0.42-0.71 and a red fog surface of 0.30: a fifth of the picture
clipped black, another fifth blown, a sky gradient from blue to yellow). It now
waits, Studio busy, until the frame of the new reading has landed (at most
30 s), and `runExpiredAnalysis` refuses a frame of another reading.

Roll histogram levels, density equalization and outlier records belong to the
same interpretation too. The shared reset drops `rollFrame` on an actual type
or mode change, before conversion and rescue measurement. `markCurrentFileDirty`
updates the active queue recipe and any deferred baseline/choice before a
background consumer can reuse them; the changed recipe key also prevents an old
photo session from restoring its snapshot. Window overlays use this invariant
and cannot reinstall old roll, semantic or rescue records from the overlay.
Re-selecting the same interpretation keeps its completed analysis and automatic
WB, including a matching manual roll override. Paired saved/history restores
retain their corresponding records; explicit WB/base and strength ownership
survive a crossing. Other photos and the global roll analysis are untouched by
the live invalidation.

Full-decode promotion keeps this ownership in cold Undo/Redo entries too.
WB from the full import belongs to its type/mode and cannot overwrite a
retyped entry's reset gains. An automatic WB measurement keeps its original
interpretation through promotion and asynchronous replay. The new frame
measures rescue using its own interpretation; matching saved analysis,
manual/gray-point WB, manual film bases and explicit strengths remain paired.
Pending crop hits measure each historical interpretation from its own
converted positive, including its film base, semantic map and roll inputs.
Dispatch captures those settings before awaiting the worker; a type/mode or
measurement-input change during conversion is converted again before live
adoption. Matching old and new history entries retain their genuine completed
WB/rescue measurements. A WB lock does not suppress a missing rescue
measurement during cold replay.

The same rule applies to recipes on the current/selected photos, detected-film
application, film-edge import merges, the Step-2 roll reference and the positive
conversion entry. These are changes to the interpretation of existing pixels;
restoring a saved source/recipe or history entry instead retains its matching
measurement. Current recipes and detected-film application arm measurement
before queuing the new conversion token. Selected recipes leave analysis empty
for the real batch/open-photo processor to measure; unopened and provisional
photos retain the recipe over their own full-source defaults.

Explicit recipe WB is sampled/user-owned after a copy. Brightness/contrast
ownership (`expiredBrightnessUserOverride`, `expiredContrastUserOverride`) is
stored with the frame and its history, so a recipe or slider value equal to an
automatic/default value still survives remeasurement, including OpenCV's second
phase. Reset colour (and switching the rescue back on) restores automatic ownership. The recipe
format continues to share strengths, never a per-frame measurement.

`state.expiredSession` is the session-level entry: photos added while it is
on start rescued, and the Studio shows the rescue tab first. It is switched
on by the welcome-screen button "Rescue an expired roll" and the menu entry,
and off by the menu entry or closing the session. `state.colorCorrectRoll`
is the roll's own choice outside it ("whole roll" under the Edit pane's
switch): photos added to the roll start with it, a new batch of files or a
closed session clears it, and a project carries it.

The automatic gray point is skipped for rescued frames (a global gain on top
of the per-band balance would fight it) and estimated again when the rescue
is switched off; a gray point sampled by hand still applies after the rescue.
A photo that started corrected (the roll's choice, the session) has no
semantic map for the gray point: its one semantic pass weighted the rescue's
measurement instead. Switched off, it gets the first conversion's estimate,
the gains a photo exported without being opened has.

A fogged, borderless positive scan (a lab's JPEG of an expired roll) keeps
its full frame on import in the rescue flow and skips the frame detection:
it has nothing to crop, the fog makes the image-window detector see the
subject as the window (two of the three real test scans were cropped to the
cat), and on a 6 MP scan the detection worker times out and its main-thread
fallback freezes the page for about a minute. The colour analysis uses the
frame inside the border buffer, and the Crop tab works as usual. Negatives
are auto-framed exactly as outside the flow.

## Validation

```bash
node negative2positive/src/pipeline/expiredRescue.test.mjs
node negative2positive/src/pipeline/layerCurves.test.mjs
node negative2positive/src/pipeline/layerCurves.conversion.test.mjs
node negative2positive/src/analysis/expiredRescueOpenCv.test.mjs
node negative2positive/src/app/expiredMeasurement.test.mjs
node negative2positive/src/app/interpretationRoutes.test.mjs
node negative2positive/src/app/colorCorrectionChoice.test.mjs
node scripts/smoke-test.mjs --expired-only
node scripts/smoke-test.mjs --color-correction-only
node scripts/smoke-test.mjs --roll-layer-curves-only
node scripts/smoke-test.mjs --interpretation-routes-only
```

`colorCorrectionChoice.test.mjs` runs the real main.js functions of the
choice: what a photo starts with, the gray point going and coming back
(the first conversion's sample, the semantic map, the user's own white
balance), a queued photo's recipe or Studio colours, and "whole roll".
`measurementBarriers.test.mjs` holds the switch's two directions behind a
retained plane and a pending crop-area detection. The colour-correction
smoke drives the Studio on a three-photo roll: off until chosen, the switch
both ways with the exported pixels compared (off again is the uncorrected
export, on again the corrected one), the whole roll in one undo step with a
photo nobody opened and a photo added later, one photo switched off in a
corrected roll, the roll switched off, Reset colour, and the saved project.

`expiredMeasurement.test.mjs` runs the real main.js functions: a fog-surface
request with other inputs measures again, and the stored measurement equals
1703835's (frozen copy) when the strengths are reset for a new measurement
while a request is in flight; the open photo's automatic retype and "These
are positives" measure the new mode, equal to the photo opened in that mode.

`interpretationRoutes.test.mjs` executes the production recipe/detected/reference/
edge/positive writers and batch processor with tiny real conversion/rescue and
8/16 adjustment kernels. Frozen-base controls fail on retained completed anchors
and zero batch measurements. The targeted browser check covers actual current,
selected and positive-mode recipes, the detected-film button, saved restoration
and Undo/Redo, with exact consecutive PNG8/TIFF16 bytes, single/batch samples and
a fresh new-interpretation export reference. The semantic-model answer is a
bounded test leaf; these checks do not establish model quality, 60MP timing or
native acceptance.

The OpenCV test loads the real opencv-js build in Node, ages a scene with a
left-edge fog gradient and a bright wall, and checks the floor map follows
the gradient, the fitted surface is not tilted by the wall, the stage
flattens the halves, and the whole chain (8-bit and 16-bit) restores the
scene.

The unit test's roll section ages seven scenes with one ageing (four with
neutrals at every density, a lawn, a clear sky, a night scene): alone the
lawn goes grey and the night scene is lifted; with the roll's record the
lawn is green, the sky blue, every frame takes one brightness, a misty
frame keeps the roll's levels, and a healthy roll shares no cast.

The unit test ages a synthetic scene (fog, range loss, per-layer gamma,
green shadows / magenta highlights) and checks the rescue brings the neutral
ramp back within a few levels while coloured patches stay coloured, that
partial strengths land between, that the 8-bit LUT path, the per-pixel path
and the 16-bit path agree, and that a disabled stage is a true identity.
The smoke test drives the real Studio through the expired entry with an
aged positive (with a left-edge fog gradient) and an aged negative
synthesised from the fixture, and checks the tab, the diagnosis including
OpenCV's unevenness reading, that the left-right tilt is flattened and the
uneven-fog slider drives it, the hold-to-compare, the single and batch
exports.

Defaults were tuned on five real expired-roll scans (a blue-fogged backlit
frame, two green-shadow / pink-highlight frames, and two with a heavy
green-shadow / cyan-sky crossover): every colour strength at 100 %, levels
100 %, brightness and contrast from the measurement.
