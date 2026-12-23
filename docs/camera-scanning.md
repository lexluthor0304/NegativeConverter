# Camera scanning: flat field, lab match, multi-shot merge, live loupe

Roadmap items #153, #154, #155 and #156. Negatives photographed with a
digital camera on a light pad bring their own problems: the pad and the lens
fall off towards the corners, the lab's scan looks different from ours, one
shot is noisy or clips a dense frame, and framing and focus are judged
through a viewfinder that shows an orange negative. These four tools address
them inside the Studio, with nothing leaving the browser.

## Flat field (#153)

**Uneven light** drawer on the Retouch page, for photos taken with a camera or a phone. Shoot one empty frame of the light
source with the same lens, aperture and exposure as the negatives. Then either
open it and press **This photo is the bare light**, or, with the edits going to the
roll, press **Find the bare light** (`scoreBlankFrame` picks the photo
with no structure and a bright, even tone; a photo that does not look blank
asks for confirmation).

`flatField.js` builds a 64×64 gain map in linear light: 3×3 median and a
±6 % speck suppression remove dust on the pad, two box passes smooth the
rest, and the map is normalised to its 98th percentile so gains are ≥ 1
except for the brightest spot. The map lives in a session registry
(`state.flatFields`) and each photo carries a `flatFieldId`, inherited by
the roll the way the film base is. `silverAdapter.js` applies it in
`_preprocessBuffer` before the film base compensation, in every cache slot
(preview, full, scratch) and in the analysis buffer, so the histogram
analysis sees the flattened frame too. Interactive requests keep the result
as the slot's pristine plane; `forceFullProcess` requests (settle, export,
frame repair) and frames over 16 MP apply it in place on their one work
plane and keep nothing (`docs/silvercore-conversion-cache.md`). The gain is looked up through the
frame geometry (`workingPointToBase`), so rotation and crop keep the map on
the right pixels. `stats.cornerFalloff` and `stats.castSpread` describe the
pad; the status line shows the falloff and how many photos use the map.

Lens vignetting correction and the flat field remove the same falloff; the
drawer warns when both are on.

### Flat field from the roll itself

A blank frame is not always there: the roll is already scanned, the light
was a flash that cannot be shot at film exposure without clipping, or the
strip was moved between sittings so that one blank frame fits none of them.
A roll analysis therefore also measures the light from the roll, with no
step for the user: on the frames' own **unexposed film**.

Unexposed film is the same everywhere on a roll and nothing on a frame is
less dense. Where a frame shows it (the deep shadows of a thin frame, a
night sky, a blank frame), what the scan recorded is the light itself, up to
one factor per frame and channel:

```
ln m_i(x) = L_s(x) + b_i − D_i(x),   D_i ≥ 0,   D_i = 0 on unexposed film
```

`L_s` is the light of the sitting `s` the frame was scanned in (a strip in
the holder, nothing moved), `b_i` the frame's own factor (exposure, the
decoder's automatic brightness, the camera's white balance) and `D_i` the
picture. An **underexposed roll** needs this most and gives it most easily:
its picture spans a few tenths of a stop of density, the light's falloff can
be a whole stop, the conversion's contrast stretches both, and most of each
frame is unexposed film.

`rollFlatField.js` does the measuring:

- **Cells.** `sampleFieldCells` reads the unrotated base of each decode as a
  48×32 grid (32×48 for a portrait base) in linear light: per cell the median
  of a 12×12 lattice of small block means in the three channels and the
  relative texture of the green one. The grid rides on the frame's roll
  sample (`__fieldCells`, about 25 KiB; `rollSample.js`, through the
  roll-frame worker, the sample store and the sample cache), so no frame is
  decoded for it. The curve the base is encoded with is named there: BT.709
  for a LibRaw decode, sRGB for everything else (`fieldTransferOf` in
  `main.js`; `transferCurves.js`).
- **Candidates.** A frame's candidates are its smooth, quiet cells of the
  colour of its own least dense film, within reach below the level its
  brightest cells have. Everything is relative to the frame (its own bright
  end, its own colour), so `b_i` drops out.
- **Not taken on trust.** Smooth picture content looks like film too. A
  frame whose candidates are not its least dense part (other cells sit above
  them once the field is divided out, in any channel) shows no unexposed
  film and is left out. Two frames are different pictures when what they
  show beside the film does not correlate; the roll needs one sitting in
  which **two different pictures** agree on the field over 150 cells, and
  measured cells over 70 % of the frame's tiles, or nothing is measured.
- **Only film counts.** A candidate has to be as quiet as the roll's
  quietest film (denser film is grainier). That level is read off the
  frames that are film: a frame whose candidates are far quieter than the
  other frames' (below 15 % of the usual frame's quiet end) shows no film
  there. It is no evidence, and it does not set the level either, or every
  cell of real film would be too grainy to count. Measured: unexposed film
  among frames whose candidates are picture is down to a third of the usual
  frame, the bare light past the end of a strip a thirteenth, the drawn
  paper of a contact sheet nothing.
- **Kinds.** Frames are measured with those of their own kind, the same
  grid and the same curve, each kind as a roll of its own: a field is a
  picture of the frame as it was decoded, a map is applied through one
  curve, and each decoder leaves its own texture. So the roll's contact
  sheet saved beside the scans (it is typed like a B&W roll and analysed
  with it), or the JPEG beside every RAW file, changes nothing for the
  others.
- **Sittings.** Frames share a field until the evidence contradicts it, and
  a pause in the files' times that is long against the usual gap starts a
  new one (a strip being changed). A sitting with enough evidence of its own
  gets its own map, a surface of low order over the roll's field with detail
  only where two pictures agree; the others take the roll's.
- **Maps.** Each field becomes a 64×64 gain map like a blank frame's, with
  `stats.roll` and `transfer`. A field flatter than 6 % is dropped.

The maps are **achromatic**: thin exposure tints the film it sits on, so the
colour of the light is not measured (a blank frame gives that). They are
applied through the exact curve of their frames (`map.transfer`,
`applyFlatFieldToImage16`); a blank frame's map keeps the 2.2 power it has
always been built and applied with.

In the app (`runRollAnalysis`, `docs/roll-analysis.md`) the estimate runs
between pass 1 and the roll base, over the negatives that convert through
SilverCore and carry no blank frame's flat field. Its maps join
`state.flatFields`, the frames it covers name theirs in `flatFieldId`, the
frame's mean and the tone analysis of pass 2 are taken on the evened frame,
and the tiles show it. A run that does not commit takes its maps out again.
The toast of the roll analysis says how many photos were evened; the drawer
shows the open photo's field ("Measured from the roll itself (first – last
frame) · corner falloff · used by N photos").

- **Even out the light on this photo** switches the roll's field off
  for one photo: its recipe keeps the map's name behind `off:`
  (`FLAT_FIELD_DECLINED`), so the photo converts without it, a later roll
  analysis leaves it alone and the switch brings the same map back.
- With the whole roll or a selection chosen, the same switch gives each of
  those photos its own sitting's field back, and the shown one to photos that
  have none. **Stop correcting the light** removes every map and name, from any
  photo of the roll.
- **Measure the light from the roll** (on by default,
  `nc_roll_flat_field_v1`) turns the measuring off for later analyses.
- A roll's field is not inherited by other photos the way a blank frame's
  is: it belongs to the frames of its sitting. A look copied to other
  photos (edits that go to the roll or to a selection) leaves
  each receiving photo's own field in place, in use or switched off
  (`applySettingsToItems`); a blank frame's map travels with the look as
  before, and replaces it.
- The maps the recipes name are saved with the roll (`roll.flatFields` in
  the project file and the recovery copy, `packFlatFieldMap`: the gains as
  base64 of their float bytes, about 22 KiB of text per roll map) and are
  back in the registry before the recipes are restored. A blank frame's
  map is saved the same way, with its three channels, and is the drawer's
  map again. Before this a project restored its frames without their flat
  field.

Measured on thirteen rolls scanned with a Leica M11 (60 MP DNG; the app
itself in headless Chrome, each folder's files through the file picker, the
roll's contact sheet among them where the folder holds one, 2026-12-07):

| roll | frames in the roll analysis | maps | corners darker |
|---|---|---|---|
| colour, two to three stops under, scanned on a flash | 28 of 33 on import, 33 after the roll was retyped and analysed | 7 (6 sittings measured) | 31–52 % |
| B&W, an aquarium: dark water over most frames | 37 of 37 | 5 (4 sittings measured) | 10–42 % |
| B&W, normally exposed, one blank frame and a few dark ones | 34 of 36, and its contact sheet | 1 | 33 % |
| colour, normally exposed, a third of it night scenes | 20 of 36 on import: none, the night frames were typed positive; 36 after the roll was retyped and analysed | 2 | 27 and 30 % |
| five colour and two B&W rolls, normally exposed | 18 to 39 frames of each on import; two of the colour rolls again over all their 26 and 40 frames after they were retyped | none | |
| two colour rolls typed positive nearly throughout | 5 of 38 and none of 35 on import; both again over all their frames after they were retyped | none | |

The seven maps of the thin roll are within 1.2 % (90th percentile; 5 % at
most) of the estimate made outside the app from 16-bit decodes without the
decoder's automatic brightness. Its frames came out with white corners and a
dark middle before (the conversion stretches a thin frame, and the falloff
with it); with the maps the unexposed film is even to the frame's edge, in
the tiles and in the full-resolution exports (three of its frames exported
at 9536×6336 with the field and with it switched off for the photo). On
the aquarium roll the dark water no longer lightens towards the corners; one
of its sittings was lit evenly (10 %, its frames' corners are black without
any correction) and the others were not (34 to 42 %). The two normally
exposed rolls show what a few thin frames are enough for: the blank frame of
the B&W roll, a dark middle in a white surround before, comes out even, and
the night skies of the colour roll lose the pale haze they had towards the
corners, while the daylight frames of both barely change. Before frames were
measured by kind, the contact sheet in each of these two folders kept
anything from being measured: its paper, far quieter than film, was taken
for the roll's quietest film. The estimate itself takes 0.4 to 0.9 s for 33
to 37 frames in Node (0.1 s where it finds nothing); the import of the 33
frames took 72 and 77 s with it and 72 s without.

**Limits.**

- A roll that shows no unexposed film is left as it is: nine of the eleven
  normally exposed rolls above were. That is intended (a field guessed from
  picture content would be wrong), and it is where a blank frame still
  helps.
- Negatives only. A slide's clear film is its highlights, which this has not
  been measured on.
- A scan that shows the perforations or the holder's opening has cells
  brighter than the film: its frames fail the ceiling test and nothing is
  measured.
- Two different pictures that are both featureless over most of the frame
  (fog, a blank wall) in a roll without any unexposed film could pass for
  it.
- A frame the import typed as another film than its roll is not in the
  roll's analysis and gets no map. On these camera scans that is many
  frames: the import typed 5 of the thin roll's 33 frames positive, 16 of
  the 36 of the roll with the night scenes (8 of its 12 night frames, so
  the import measured nothing there), and 3 to 34 frames of six other
  colour rolls (`filmTypeDetection.js`: `noMask`, medium confidence, and
  `warmScene`, low). Once the film type is applied to the whole roll,
  **Measure the roll again** measures them with the others: all 33 frames of the thin
  roll then name a map, the maps of the 28 are the import's within 0.2 %
  (the page's decode and the roll-frame worker's give the same cells), and
  the roll with the night scenes gets its two.
- Frames that arrive one by one (watch folder, tethered capture) are one roll
  that grows: it is measured as a whole at three frames, each time it has
  doubled, and once nothing has come for 45 s or the watch is stopped
  (`docs/simplicity-workflow.md`). Frames that show too little unexposed film
  between them get their map as soon as enough others have come.
- Frames decoded to another grid (a portrait orientation flag among
  landscape frames) or through another curve are a kind of their own: a few
  of them among the others have too little unexposed film between them and
  are left as they are. Frames turned by half a turn share the grid; their
  fields are turned against each other, and the evidence tells them apart
  as sittings, they are not turned back.
- A blank frame of the bare light among the scans is not film and is not
  used here; **Find blank frame in selection** makes the flat field from
  it, which also measures the light's colour.

#### Bare light through the perforations

A strip scanned edge to edge, perforations included, shows unexposed film
in its rebates only: too little of the frame for the estimate above (it
asks for 70 % of the frame's tiles). It shows the light itself instead,
through every perforation, and `bareLightField.js` reads the field off
that. It runs when the estimate above returns nothing
(`measureRollFlatFields`).

- **Which cells.** Of the same 48 x 32 cells: within 0.75 (natural log) of
  the frame's brightest, at least 0.65 above 95 % of the other cells (a
  colour negative's base is 2 to 3 below the light), quiet (texture up to
  3 %) and of one colour. A perforation is about 1.6 x 2.5 cells on a
  full-width 35 mm scan, so each gives one or two cells that are light
  alone.
- **What two bands carry.** The cells sit in two rows. They hold the field
  along the film and its slope across, not its curvature across; that is
  taken from the curvature along, as a lens's falloff has it. Six terms in
  log green: 1, u, v, uv, u² + (v·ratio)², u²v (u along the bands, v
  across, `ratio` the frame's proportions), fitted by least squares with
  outliers dropped. A frame needs ten cells, both bands, 60 % of the
  length and a residual below 0.035.
- **The roll.** The median of the frames' coefficients is the roll's field
  and one map. A frame whose own fit differs from it by more than 0.05
  somewhere keeps its own map (the strip sat differently over the light);
  a frame without a fit takes the roll's. Three frames with a fit are
  needed, and a field flatter than 0.06 is left alone.
- The maps are grey gains like the roll's others (`stats.roll`, and
  `stats.bareLight`), switched and saved the same way.

On the roll this was made for (33 Leica DNGs of a 35 mm strip with its
perforations over a small light) 32 frames carry 50 to 60 such cells and
fit to 0.005; the field spans 0.39 within the picture area, mostly across
the film, and 18 frames keep a map of their own.

Tests: `bareLightField.test.mjs`.

#### Film edge, when the perforations are clipped

An exposure set for the film clips the light in the perforations (a colour
negative's base holds back two thirds of it or more), and then the bare
light has no level to read. The rebate beside the perforations is still
there on every frame: unexposed film, the same base everywhere, under the
light of each place. `filmEdgeField.js` reads the field off that. It runs
when the two estimates above return nothing (`measureRollFlatFields`).

- **Which frames.** Of the same 48 x 32 cells: bare light is a cell at the
  clipping point or 0.45 (natural log) above the brightest film. A frame
  needs six such cells, on both sides of the film, three or more in a line
  (the perforations; the line names the axis the film runs along), and no
  more than 12 % of the frame (a leader is not read).
- **Which cells.** The film's level is the 97th percentile of the cells
  that are not bare light, its colour that of the quiet cells within 0.3 of
  it. A candidate is of that colour (log ratios to green, sigma 0.045),
  within 0.9 below that level and quiet (2.5 times the frame's quietest
  film). Candidates within two cells of bare light or the holder are the
  rebate and weigh 1, the others (gaps between pictures, deep shadows) 0.5.
- **The surface.** A quadratic in log green, fitted by reweighted least
  squares as an upper envelope: a cell more than one residual scale below
  the surface has density and is let go, one above is kept until three
  scales out. The two rebates hold the surface along the film and its
  slope across; the curvature across is tied to the curvature along by a
  prior that scales with the evidence (a round hot spot), so candidates
  between the rebates can overrule it.
- **Not taken on trust.** Thirty supported cells, the rebate along 55 % of
  the film on each side, a residual below 0.045, and a range on the film
  between 0.06 and 1.6.
- **The roll.** Per cell the median of the frames' fields is the roll's.
  A frame whose own field differs from it by more than 0.05 somewhere on
  the film keeps its own map; a frame that could not be read takes the
  roll's. Three frames with a field are needed.
- The maps are grey gains like the roll's others (`stats.roll`, and
  `stats.filmEdge`), switched and saved the same way.

On the roll this was made for (26 Leica M11 DNGs of a 35 mm strip, the
perforations clipped in green, the light a hot spot that moved by up to a
third of a stop between frames) neither estimate above measured anything.
Here 25 frames carry 150 to 250 rebate cells and each keeps its own map;
the light over the picture area spans -24 % to +10 % of its median before
and about ±5 % after, against a field fitted to the bare light in the red
channel, which is not clipped.

Tests: `filmEdgeField.test.mjs`.

## Lab match (#154)

**Match a lab scan** drawer on the Print page. Pick the lab's JPEG of the same frame
and press **Match**. `imageAlignment.js` aligns it to our conversion (ORB
features on both images brought to a common scale, brute-force Hamming
matching with cross-check, RANSAC homography, a transform sanity check) and
`warpImageData` brings the lab scan onto our pixels. `labMatch.js` then collects pixel pairs (`collectPairs`, skipping
clipped and uncovered pixels) and fits a **look**: a 3×3 colour matrix with
offset, ridge-regularised towards the identity so a near-grey frame keeps its
gain on the diagonal (`fitAffineMatrix`), followed by per-channel
histogram-matched curves (`histogramMatchCurves`, smoothed). When fewer than
400 aligned pairs survive, the curves alone are fitted from the histograms
of the two images (`method: 'histogram'`).

The look is a per-photo setting (`settings.look`, sanitised by
`sanitizeLookForSettings`, identity looks dropped) applied as the last stage
of the 8-bit adjustment pipeline (`pixelAdjustments.js`), so it survives
export and can be pushed to the roll with **Apply look to selected**. The
status reports the inlier count and the mean colour difference before and
after the fit.

## Multi-shot merge (#155)

Batch menu on the photo strip: **Merge selected: average** and **Merge
selected: HDR brackets**, enabled for 2–5 selected photos. The shots are
aligned to the first with the same ORB/RANSAC homography, warped at full
resolution (16-bit when the source carries it), merged in linear light and
written back into the queue as a 16-bit PNG named
`merged-<mode>-<timestamp>.png`, which opens as the selected photo in place
of its sources.

`multiShot.js`:

- `estimateExposureRatio` — a frame's exposure relative to the reference,
  the median luminance ratio over pixels both frames expose well.
- `mergeFrames` — **average** weights every frame equally and, with three
  or more frames, drops the one sample farthest from the median when it is
  more than 25 % off (a speck that moved between shots); **hdr** weights
  each sample by a hat function of its raw value so clipped and noisy ends
  contribute nothing. The result is expressed at the darkest bracket's
  exposure, so anything a frame captured unclipped stays unclipped; the
  conversion's film-base analysis normalises the brightness afterwards.
  `mergeRows` merges a band of rows with the same arithmetic; rows are
  independent, so banding is exact.
- `coverageRect` — trims the wedges a warp leaves along the edges so the
  merged frame is fully covered.

The kernels read two 65,536-entry Float64 tables (`LIN`, the linear value of
every 16-bit sample, and `HAT`, its HDR weight) that hold exactly what the
per-sample interpolation computed, so the rewrite of #260 is bit-identical to
the first implementation (`multiShot.reference.mjs` keeps it for the parity
tests).

### Merge worker (#260)

The page only decodes. Everything else runs in a disposable module worker,
one per merge (`workers/multiShotWorker.js` hosting
`multiShotWorkerProcessor.js`, driven by `app/multiShotWorkerClient.js`),
so a 60 MP merge neither blocks the page nor grows the page's OpenCV heap,
which Emscripten never shrinks:

1. **Page, per selected file:** decode, sample the grey proxy the alignment
   needs (`sampleAlignmentGray`, longest side
   `min(1200, longest side of both frames)`; a reference under 1200 px keeps
   a small copy so it can be sampled again when a larger frame follows), and
   post the frame, transferring the 16-bit plane (or the 8-bit samples when
   the file has none). The page keeps no reference to the plane.
2. **Worker, per frame:** the first frame is the reference; each later one is
   matched (`matchAlignment`: ORB, BFMatcher, RANSAC; a failed match skips
   the frame as before), warped and given its exposure ratio. A 16-bit plane
   is warped alone (`warpPlane16`): only the source and destination 16-bit
   Mats live on the OpenCV heap (16 B/px, 967 MB at 60.4 MP, under the 1 GiB
   cap), where warping the 8-bit image alongside needed 24 B/px and failed
   above about 44 MP. 8-bit sources keep the 8-bit warp and ×257 widening.
3. **Worker, merge and encode:** `coverageRect`, then `mergeRows` in 64-row
   bands with a progress message per band, then the export worker's
   `encodePng16Blob(out, rect.width, rect.height, pako)`. The #257 band encoder
   takes the pako module: decoded samples are unchanged, but compressed bytes
   differ from the pre-band encoder at 1703835. The Blob crosses back
   without a copy; the page adds the sRGB iCCP chunk with
   `attachMetadataToBlob` and queues the file.

The worker posts progress after each stage (align, warp, exposure, each
merge band, encode); the progress modal shows the stage and a fraction and
has a **Cancel** button, which terminates the worker and releases the Studio
at once. It also aborts the current decode through its signal, disposing the
LibRaw, post-decode and HEIF workers, or withdraws a reservation still waiting
for memory. Ordinary JPEG/PNG browser decodes also receive the signal: an
`<img>` decode releases its URL and handlers, and a late `ImageBitmap` is closed
without copying its pixels or starting a fallback. The native bitmap API
cannot interrupt a decode already executing inside the browser: its memory
reservation stays held until that decode settles, even though Cancel has
already closed the merge UI. The merge
worker is terminated after the result, on any failure and on Cancel, which
releases its heap and planes.

RAW fallback previews use the same cancellation signal, including the heavy
IIQ shortcut. An embedded-JPEG worker terminates on abort; cancellation cannot
be swallowed as an ordinary decoder failure and start a native fallback.

Failures are classified before they leave the worker: OpenCV.js throws C++
exceptions as numeric pointers, readable only through
`cv.exceptionFromPtr(ptr).msg` in the realm that owns the heap. `StsNoMem`
("Insufficient memory", "Failed to allocate"), a `RangeError` from an
allocation and a worker crash or silence are memory failures and show the
`multiShotMemory` alert; OpenCV failing to load shows `multiShotOpenCv`;
anything else is logged and shows `multiShotFailed`. If the module worker
cannot start at all (no handshake), the same processor runs on the main
thread with the page's OpenCV, yielding between merge bands.

Memory at 60.4 MP (estimate): each stored frame is a 483 MB plane, plus the
output and the worker's idle heap — about 3.0 GB for 3 frames, 4.0 GB for 5
(`estimateMultiShotWorkerBytes`). A merge is refused up front when that does
not fit the renderer's memory budget minus retained bytes. One user
reservation covers the entire estimate from before the first decode through
worker disposal; posting a frame does not release its accounting.

Test hook: a `fault: 'warp-memory'` field in the worker's `start` message
makes the next warp request an over-cap Mat, a genuine OpenCV `StsNoMem`
pointer; the camera smoke uses it to check the alert, the released UI and
the terminated worker.

## Phone scan, formerly the live loupe (#156)

The screen opens the camera that focuses closest: one that calls itself macro,
else the phone's combined back camera, which switches to its macro lens by
itself (`app/phoneCamera.js`; labels are readable only after access was
granted, so the default camera opens first and is replaced). Choosing a camera
in the list overrides it. Not yet tried on a phone.

Phone scan runs the camera scan's sitting (`openScan('phone')`,
`data-mode="scan"` with `data-source="phone"`): the converted live view fills
the screen, each shot becomes a file in the photo list and a tile on the strip
once the light table has converted it, a tile opens the photo in the editor,
× takes it off the list, and the first shot opens when nothing was open. What
differs from a camera on USB: the shot is the stream's still (`ImageCapture`,
else the video frame) instead of a RAW from the camera, nothing is written to
a folder, and the phone's camera, zoom and torch controls stay on screen
instead of the exposure settings.

**Phone scan** in the menu and on the first screen (shown when the browser can open a
camera). The camera feed is converted continuously at 640 px through the
current photo's recipe — film base, preset, colour controls and look,
without its geometry, strokes, flat field or roll lock — or, before any
photo is converted, through the automatic defaults for the camera frame
itself. That makes focusing and judging exposure possible on a positive
image instead of an orange negative. The conversion uses the adapter's
`scratch` cache slot, so the open photo's preview and export caches are
untouched.

How it runs (#261):

- **Paced by the camera.** `video.requestVideoFrameCallback` drives it:
  each presented camera frame converts at most once, one at a time; when a
  conversion ends, the newest frame converts at once and the ones in
  between are dropped. Without the API, or without a callback within
  200 ms of a playable video, display frames thinned to the track's frame
  rate (30 if unknown) drive it instead. Switching from raw to converted
  re-arms the 200 ms check, since hiding the video can stop callbacks in
  some engines. The first presented frame announces Live in either view.
- **Off the main thread.** The loupe has its own conversion worker
  (created when it opens, released when it closes, so the editor's
  preview worker keeps its cached source). The worker runs the router and
  then the adjustment stage with prepared settings
  (`pipeline/adjustedFrame.js`, shared with the main-thread fallback) and
  returns the 8-bit frame; the frame's pixels are transferred, not copied.
  The main thread only grabs (`drawImage` + `getImageData`) and paints.
  If the worker cannot start, crashes or times out, the loupe converts on
  the main thread for the rest of the session.
- **Recipe built once.** Router settings and prepared adjustments are
  built when needed and rebuilt when an edit bumps the edit revision (the
  panel, the C/M/Y/D/N keys, undo/redo), when "hold to see before",
  the photo, the step or the frame size changes, and at most once a
  second otherwise. The automatic recipe's film type and base therefore
  follow the camera once a second instead of every frame; auto levels
  still follow every frame (the analysis stays inside the conversion).
  The worker keeps the recipe until it changes.
- **Show raw** neither grabs nor converts; the canvas keeps the last
  converted frame, and switching back converts the newest one at once.

Controls: camera selection, zoom and torch where the track offers them
(`MediaStreamTrack.getCapabilities`), **Show raw** to see the feed itself,
and **Capture to photos**, which takes a still (`ImageCapture.takePhoto`
where supported, otherwise the video frame at stream resolution) and adds it
to the photo list as `loupe-<timestamp>.png`. Closing the loupe opens the
capture when no photo was open. Escape closes; the stream is stopped on
close and on page hide.

## Tests

- `flatField.test.mjs`, `imageAlignment.test.mjs`, `labMatch.test.mjs`,
  `multiShot.test.mjs` — unit tests (`npm test`).
- The roll's own flat field: `rollFlatField.test.mjs` (the model above as
  synthetic rolls: the light recovered within 2 %, sittings, a roll without
  unexposed film, smooth picture content, one frame, a flat light; a
  contact sheet, two pages of one and a frame of the bare light among the
  frames change no map; two kinds of frames are each measured as alone),
  `transferCurves.test.mjs`, `rollSample.test.mjs` (the cells on a sample,
  through the worker's packing and the stores), `flatField.test.mjs` (a map
  with its own curve, on regions of a frame, packed and unpacked),
  `automaticRollImport.test.mjs` (the roll analysis registers, names,
  re-measures and withdraws maps), `rollProject.test.mjs` and
  `projectThumbnails.test.mjs` (saved with the roll and back before the
  tiles are matched), `twoStageImport.test.mjs` (given to a selection, taken away),
  `interpretationRoutes.test.mjs` (a copied look keeps the receiving
  photo's own field).
- `scripts/roll-flat-field-smoke.mjs`
  (`npm run test:smoke -- --roll-flat-field-only`) — eight thin colour
  frames drawn in the page on a light that falls 53 % to the far corner:
  the import's roll analysis measures it within 0.4 % (90th percentile) and
  says so, every frame names the map, and the unexposed film of the
  converted tiles is even within one level of 255 from the hot spot to the
  far corner (124 to 143 levels apart once the map is cleared). One photo
  switches it off and on with undo and redo, and its PNG export follows
  (1 level with the map, 146 without); the project file brings the map back
  bit for bit, and with the drawer's switch off nothing is measured.
- `scripts/camera-smoke.mjs` (`npm run test:smoke -- --camera-only`) —
  flat field from a blank pad frame (corner deviation 0.40 → 0.02), lab
  match against a warmer, cropped, downscaled copy of the preview, average
  merge of three noisy shifted shots (grain 7 → 4) plus an HDR bracket pair,
  and the loupe against Chrome's fake camera (launch flags
  `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`):
  conversions in the loupe's worker, no more than the presented camera
  frames, the automatic recipe at most once a second, Show raw idle, the
  C key and Ctrl+Z reaching the loupe within two frames, and no loupe
  worker or track left after closing it (`?debugCounters=1`).
- `conversionWorker.test.mjs` — a 640×360 frame and recipe give
  byte-identical RGBA in the worker and on the main thread (colour, B&W,
  positive); `liveLoupe.test.mjs` runs the real loop from `main.js`
  against a scripted camera (pacing, raw view, recipe rebuilds, worker
  release and fallback).
- Fixtures come from `node scripts/make-camera-fixtures.mjs`.
