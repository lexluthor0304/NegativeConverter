# Roll analysis (one film base and one tone analysis for the whole roll)

Roadmap item #147. A minilab analyses the whole roll before it prints and then
varies only the exposure per frame. The app now offers the same: **Analyse
roll** in the Convert pane measures every selected frame, derives one film base
and one histogram analysis for the roll, locks the matching frames to them,
carries a per-frame exposure offset, and flags frames that do not belong.

## What the analysis does

`runRollAnalysis` (main.js) runs the same busy / undo / progress protocol as
"Auto frame selected":

1. **Pass 1, measure.** Each selected file is decoded once. Its rebate is read
   if that has not happened yet (`runImportDetections`: a fresh decode goes
   to the auto-frame worker without a copy, #251; the automatic roll import's
   pass 1 decodes RAWs into a roll-frame worker per frame in flight that
   measures and samples them on its own planes, #252, see
   `docs/batch-export-pipeline.md`), a 900 px sample with
   the file's rotation, mirror and crop applied is kept, and the frame's film
   base and mean negative luminance are recorded.
2. **The roll's own flat field.** The frames' unexposed film shows the light
   the roll was scanned on (`docs/camera-scanning.md`, "Flat field from the
   roll itself"). `measureRollFlatFields` hands the cells pass 1 took from
   each decode (`sample.__fieldCells`) and the files' times to
   `estimateRollFlatFields` (`rollFlatField.js`), for the negatives that
   convert through SilverCore and carry no blank frame's flat field. A roll
   that shows its light gets one gain map per sitting: the maps join
   `state.flatFields`, the frames name theirs in `flatFieldId`, and the
   frame's mean negative luminance is measured again on the evened sample
   (also under a blank frame's map), because that is what the conversion
   sees. A few thin frames are enough (night scenes, a blank frame); a
   roll without any shows no unexposed film and nothing changes. A run that
   does not commit takes its maps out of the registry.
3. **Roll base and outliers.** `aggregateRollAnalysis` (`src/app/rollAnalysis.js`)
   compares the base chromaticity of every frame (channel shares, independent
   of light-box brightness). Rebate and manual samples weigh 3, auto samples
   1 + confidence. Frames whose red or blue share differs by more than 0.03
   from the roll's base, or whose base brightness differs by more than
   35 %, are outliers ("film base colour" / "film base density"); a frame
   without a base is one too. With fewer than three frames only the missing
   base counts. The roll base is the weighted median of the frames that agree
   with it (`method: 'roll'`).

   A base that is neither a rebate reading nor a manual sample was read off
   the picture area: it is the film base under whatever the picture put
   there, so it can be denser than the base and of another colour, and never
   thinner. Such a reading whose colour differs from the roll's is compared
   with the roll base channel by channel (a channel within 8 % counts as
   equal: the RAW decode scales every frame to its own brightest percent,
   so the brightest channel of a reading moves by a few percent with what
   the frame shows):

   - **Denser**, no channel lighter: picture content over the roll's base,
     not another film. The frame is no outlier, takes the roll base, and its
     own reading does not move the roll base. A base of the same colour that
     is only darker is still a "film base density" outlier: that is what a
     change of the light source looks like.
   - **Lighter in one channel and darker in another**: no picture content
     does that to a base. Another film, "film base colour".
   - **Thinner**, no channel darker: against a measured base, another film
     (no film is thinner than its own base). In a roll without a measured
     base the frame shows the film thinner than the roll's estimate, and it
     joins the roll while no channel is past the brightness tolerance (35 %
     of the roll's base missing, a factor of 1.54). Further out (a night
     scene, a tunnel) it keeps its own analysis: the levels of the roll's
     denser frames lie above it and would clip it.

   When no frame has a measured base (a camera scan framed on the picture
   shows no rebate), the median of the frames sits in the picture. The
   frames that are thinner than the median in every channel show more of the
   film; when they are at least three and 15 % of the roll, the median of
   each of their channels is the roll base. Fewer thin frames are not
   believed, since one or two can be another stock or a scan made with more
   light: the median of all frames is then the base, as before, and the thin
   frames are flagged.

   Before these rules the roll base was the median of all frames and every
   reading of another colour was an outlier. On four rolls of VISION3 film
   scanned without rebates (Leica M11, 2026-11-29; the app itself in headless
   Chrome, the DNGs through the file picker) most frames then kept their own
   base and their own per-channel levels, which a frame full of one colour
   cannot set: three frames of a vermilion corridor on the first roll came
   out cyan. With the rules the three convert alike. One is right in the
   exported sheet; the other two still take a cyan cast there from the
   colour correction that follows the conversion
   (`docs/expired-film-rescue.md`), which measures each frame alone.

   | roll | colour frames | sharing the roll before | now | roll base before | now |
   |---|---|---|---|---|---|
   | 500T | 39 | 24 | 39 | R 211 G 75 B 27 | R 227 G 94 B 38 |
   | 50D | 27 | 10 | 26 | R 196 G 72 B 50 | R 209 G 85 B 71 |
   | 200T | 36 | 7 | 36 | R 225 G 79 B 95 | R 225 G 86 B 105 |
   | 500T | 37 | 17 | 35 | R 204 G 74 B 35 | R 223 G 102 B 48 |

   The three frames still on their own are a frame of red flowers whose
   reading is 1.7 times the roll's blue, and two frames of a dark tunnel at
   2.4 times: locked to the roll, the tunnel came out red and yellow with
   clipped shadows.
4. **Pass 2, shared analysis.** Every inlier sample is analysed with the roll
   base through `analyzeSilverCoreFrame` (silverAdapter.js), which applies film
   base compensation, B&W mix, pre-tone saturation and the analysis crop exactly
   as a conversion would (under the frame's flat field too) and returns the
   engine's channelData. The roll
   channelData takes the 20th percentile of the dark ends, the 80th percentile
   of the bright ends and the median mean point, so one odd frame cannot
   flatten the roll.
5. **Apply.** Each analysed file gets `settings.rollFrame = { rollId, locked,
   channelData, offsetStops, equalize, outlier, reasons }`. Inliers also take
   the roll film base (unless theirs was sampled manually). Outliers keep their
   own analysis and show the "≠ roll" badge on the strip.

Conversion honours the record through `buildCoreConversionSettings`:
`analysisOverride` hands the shared channelData to the engine
(`Engine.analyze` uses it instead of the frame's own histogram; the adapter's
analysis cache keys on it), and the per-frame offset is folded into the
exposure the engine sees. The offset is `log2(frame mean / roll mean)` of the
negative: a thinner (brighter) negative inverts to a darker positive and is
brightened. `exposureUnitsForStops` inverts the curve engine's mid-grey
exposure response so the offset is expressed in stops, not slider units.
**Equalise exposure across frames** (default on) toggles the offsets; the roll
lock stays. **Clear roll analysis** removes every `rollFrame`.

A colour roll whose dye layers have aged apart also gets `rollFrame.layers`:
the roll's layer curves and the shared channelData measured under them
(`layerCurves.js`; `docs/expired-film-rescue.md`, "The layers of a roll").
They are measured in pass 2 from the same samples and used by a frame only
while its colour correction is on; a healthy roll's record has no such key.

The record is per file: "Apply to selected" and the roll reference copy the
look but leave each frame's own `rollFrame` in place.

## Verification

Unit tests (`npm test`):

- `rollAnalysis.test.mjs`: chromaticity, negative mean with inset, aggregation
  of a five-frame roll with one foreign stock (outlier, weighted-median base,
  robust channelData, ±1 stop offsets), a light-box brightness outlier, the
  two-frame rule, a roll without rebates (the base readings of the 500T roll
  above: no outlier, the base from the thin frames, another stock among them
  is still flagged, one thin frame alone is not believed, and the smoke's
  three strips read off their pictures keep the lighter stock an outlier), a
  frame without a rebate in a roll that has them, the exposure mapping round
  trip at seven offsets, and the settings sanitiser.
- `layerCurves.test.mjs` and `layerCurves.conversion.test.mjs`: the roll's
  layer curves (an aged roll, a healthy one, the record, the conversion's
  caches); `scripts/roll-layer-curves-smoke.mjs` in the app.
- `silverAdapter.test.mjs` and `CurveEngine.test.mjs` still pass with the
  `analysisOverride` parameter added.

Smoke (`scripts/roll-analysis-smoke.mjs`, run by `npm run test:smoke` and by
`node scripts/smoke-test.mjs --film-edge-only`): three synthetic strips
(Ultra Max, Ultra Max with denser frames, Portra with a different base). After
**Analyse roll** the status reads "2/3 frames share one film base and tone
analysis · R 215 G 150 B 95 · 1 outlier(s): negative-strip-other.png", the
current frame is "locked to the roll, 0.0 stop", the denser strip opens with
the same film base and "-0.3 stop", the Portra strip shows "outlier (film base
colour)" and the badge, and **Clear roll analysis** resets everything.

```sh
npm test
node scripts/smoke-test.mjs --film-edge-only
node scripts/make-film-edge-fixture.mjs    # regenerates the three strips
```

## Limits

- Frames are decoded once more for the analysis (like "Auto frame selected");
  a 36-frame RAW roll takes as long as its decodes.
- The exposure offset is measured on the whole analysis region, so a frame that
  is legitimately dark (night scene) is brightened like an underexposed one.
  Switch off "Equalise exposure across frames" for such rolls.
- Outlier thresholds are fixed (0.03 chromaticity, 35 % brightness); a roll
  scanned under two different light sources is split into inliers and
  outliers rather than normalised.
- No white-balance residual per frame yet; the roll shares WB through the
  common base and analysis only.
- A frame without a rebate whose base reads denser than the roll's in every
  channel is taken for picture content. A frame of another stock that reads
  that way cannot be told from it and joins the roll. In a roll without a
  measured base the same holds for a stock that reads up to 1.54 times
  thinner in every channel. A reading that is lighter in one channel and
  darker in another is still flagged.
- The RAW decoder scales every frame to its own brightest 1 % (LibRaw's
  automatic brightness), so the same film density does not have the same
  value in two frames of a roll. Measured on five rolls scanned on
  2026-11-29 (each frame decoded with and without the automatic step), the
  factor it applied differed between the frames of one roll by 1.6, 2.1,
  2.2 and 3.7 times, and by 10 times on a roll with fogged frames. The
  shared levels are therefore exact only up to that factor; the per-frame
  exposure offset absorbs the brightness part of it, not the colour part.
