# Folder import and film-type corrections

## Folder import

The active photo loads before background thumbnails and roll analysis. RAW tiles
fill at import from the embedded JPEG previews of TIFF-container RAWs, read with
small Blob slices and decoded in the scan-decode worker; they never invoke
LibRaw or read the whole file just to make a tile, and they are marked
provisional (`embedded`, pending) until a converted preview replaces them.
Files without a usable baseline JPEG preview (CR3, RAF, JPEG XL-only DNGs) keep
a numbered tile until opened or analysed. The image used for conversion/export
still uses the normal decoder; embedded previews are never an editing, analysis
or export source. The folder regression counts these jobs as their own
`embedded` route with a byte budget (tiles ≤ 200 KB per DNG, the viewer frame
≤ its preview + 32 KB).

Automatic roll preparation keeps the same geometry-applied, 900-pixel analysis
samples for the subsequent roll analysis, each with the base's size, a
16384-pixel 16-bit analysis reference and the frame's 384 px tile working
image, taken while the frame is decoded. Frames
a scheduled roll import owns get no lane render before it finishes, with or
without a recipe: a thumbnail recipe set in the gap would leave the frame
without a pass-1 sample, and any lane decode there would be a second decode of
the same file. The import gives them their final tiles from those samples
instead: the roll commit for grouped frames, and a render from the retained
sample for frames no group took (positives, mixed stocks, groups of fewer than
three). With default recipes the light table is complete when the import ends,
after exactly one read and one decode per photo. The cache counts both 8-bit
and 16-bit planes and is capped at 128 MiB. Evicted samples can be decoded
again. The current photo's base is not reused while it is a two-stage import's
half-size stand-in (`rawDecodePending`, `__decodeScale`; see
two-stage-raw-import.md): roll analysis waits for its full decode. Colour conversion and roll-analysis mathematics are
unchanged.

Automatic analysis does not lock the editor. Changes to the active file, manual
edits, cropping, or an explicit film-type choice invalidate pending background
results. Roll settings and thumbnails are committed together after validation.

## What kind of film it is

A frame is a color negative, a color positive, a black and white negative or a
black and white positive. Four things have a say (`filmTypeEvidence.js`), and
each says how much less likely every kind is than the likeliest one, in natural
logarithms, so that they can be added up:

1. **The film's own print.** A DX code or an edge text that names the stock
   settles it (`film-edge-reader.md`).
2. **The film itself**: rules that look for the orange mask, a mask of another
   color, clear film around the picture, or the absence of any color
   (`readFilm` in `filmTypeDetection.js`; the sections below).
3. **What the picture looks like** (`filmTypeNetwork.js`): the sky is above, light
   falls from there, skin and leaves have their colors. A person holds the film up
   and knows; the rules cannot.
4. **Clear film between two pictures** (`frameGap.js`): a straight band of one
   tone, lighter than the pictures on both sides. On a positive it would be black.
   It says negative, for any film, masked or not (`CLEAR_GAP` 2.7: seen on 12 % of
   simulated scans of negatives and, by mistake, on 0.8 % of positives).

A frame on its own gets the kind with the largest share. From 0.9 on it is taken
as it is (`medium`); under that it is a guess (`low`): the frame is marked "to
check", and a notice offers the other kind with one press.

The wrong answers do not cost the same. A photo in color that is called black and
white loses its colors. A black and white one that is called a slide loses nothing, and
one that is called a color negative no more than the evenness of its grays. So a frame
is called black and white only when that is twice as likely as the same in color for a
negative, and twenty times for a positive (`GREY_NEGATIVE`, `GREY_POSITIVE`), alone and
in a roll. And several colors at one density are proof of color, since a film with one
layer has one color at each: at most its tint changes with the density. `severalColours`
finds them in 59 % of the simulated color positives and 23 % of the color negatives, in
none of 1,915 simulated and 17 real black and white scans (`COLOURED` 7).

## The rules: black and white

A consistent, modest RGB tint can still be monochrome. The classifier checks
channel coherence after bounded gain normalization instead of requiring almost
perfectly equal RGB values. Two opposing thin, bright rebates can supply negative
polarity evidence, including clipped clear-film pixels. DX/edge text remains
stronger evidence.

Samples are block means. At 60 MP a camera scan resolves film grain, and
demosaicing turns it into about 3 % per-pixel false colour, which failed the grey
tests on single pixels. Each of the roughly 24 000 stride samples is the mean of
the opaque pixels in a k×k box, `k = clamp(round(shortSide / 800), 1, 8)`: 8 at
6336 px, 5 at 24 MP, 3 at 10.7 MP, 2 at 4 MP and a single pixel on small
previews. Both grey tests keep their thresholds and apply to the block mean. The
first rule (`shortSide / 1500`, 4 at 6336 px) left L1000619 of the 2026-09-23 B&W
roll `positive`/`noMask` on its full-resolution decode; every frame of
L1000618–628 is `monochrome` from k = 5 up. On full-resolution decodes with the
app's LibRaw options, the colour, positive and warm-scene controls keep their
verdicts at every k from 2 to 12 (`L1009967.dng`, `_DSC3111.NEF`, `_DSC5290.dng`,
L1000617, L1000700), as do the HE NEFs' embedded previews and the repository's
image fixtures under the new rule. Gathering the blocks costs a few milliseconds
because the sample count does not depend on the resolution: on a 60 MP decode the
whole detection takes about 15 ms at k = 8 (14–31 ms over 14 decodes) against
about 30 ms at 1703835 (Node, M1 Pro).

A camera scan that shows the holder is neither grey nor of one tint, and both
grey tests failed on it: the holder is dark and warm, the perforations are
clipped with coloured fringes, the rebate sits near clipping, and the film's own
tint changes with its density. On a Delta 3200 roll scanned with a Leica M11
(L1002299–334, 2026-11-23, the whole film width in a holder) 54–93 % of a frame's
samples were grey and 83–87 % shared one tint, so every frame without a readable
DX code came out `positive`/`noMask` and was shown uninverted. A third test,
`toneFollowsDensity`, compares each sample with the median colour of the samples
of its own luminance (24 bands) and asks two things: in the middle of the frame
(the central 40 % each way, the picture) at least 96 % within 0.0175, and over
the whole frame at least 96 % within 0.045, with no populated band's median
further than 0.2 from grey. Measured on the app's own decode: the middle of nine
B&W frames of two rolls holds 96.3–99.6 % and the whole frame 98 % or more;
thirteen colour negatives of 20261112 hold at most 75 % in the middle. The
middle's tolerance is that tight on purpose: two muted colours side by side
(0.02 either way from grey) must stay colour, and at 0.025 two colour
photographs of a nearly grey subject among 834 finished photos passed. At 0.0175
none of the 834 changes its verdict except one B&W frame with a white border,
which becomes `clearRebate`.

Dense frames of a camera-scanned B&W roll can miss both thresholds: their grain
spreads the samples past 0.0175 although their tint still follows the density.
On a B&W reversal roll (FP4 Plus developed as slides, Leica M11, 2026-11-29) 13 of
39 frames held 77–96 % in the middle and 83–96 % grey samples, and a B&W negative
roll of the same camera had 7 of 36 such frames; they came out `positive`/`noMask`
and, in runs of two or three, no roll decision took them. Such a frame is
`nearMonochrome` (`positive`, low confidence): at least 80 % grey samples, 97 %
within 0.03 in the middle, 98.5 % within 0.045 over the frame, and no populated
band's median further than 0.05 from grey. Every one of those 20 frames passes (at
least 97.5 %, 98.9 % and 83 %, medians within 0.043), as does a frame of a third B&W
roll; none of the 580 finished photos that come out unmasked colour does (the
nearest, a nearly grey colour photograph, holds 96 % over the frame), nor any of
60 colour-negative camera scans of the client rolls of 2026-11-12, 11-23 and
11-29. Such a frame says black and white and nothing about the polarity, which the
picture and the roll have to tell.

## The rules: masks that are not orange

The orange tests ask for R > 1.18 G > 1.18² B. Camera scans of C-41 rolls with
a Leica M11 (client rolls of 2026-11-12, the app's own decode) are red to
magenta instead, blue at or above green, so none of their pixels were orange
and 12 of 14 sampled frames came out `positive`/`noMask`, uninverted. The
mask is still there, over the whole frame and deeper where the film is
denser, and `magentaMask` reads it (`color`, medium confidence):

A camera scan with the lamp set for the bare light shows the film dark beside
it: the orange never reaches the thresholds above. `orangeUnderLight` reads
it (`color`, medium confidence): the frame shows neutral light (through the
perforations, around the film), everything else is at most 0.45 of it, and
nine tenths of that are orange (red over green and green over blue by 1.18).
A warm print reaches its light, a toned black-and-white film is not orange
enough, and a slide has neutral and blue areas.

- red is the largest channel of at least 90 % of the samples;
- at least 75 % have red a tenth over green and blue not under 0.85 of green;
- in the darkest fifth red is at least 1.7 times green and blue at least 0.8
  of green;
- in the brightest fifth red is still a tenth over green.

The last two tell it from a positive: a red-lit scene's shadows fall to black
and its lights to white, a slide faded to magenta keeps its clear film white,
and a magenta subject sits on a paper without a mask. The twelve frames have
84–99 % such samples, 1.86–3.25 in the dark fifth and 1.15–1.44 in the bright
fifth. Of 834 finished photos none meets all four conditions, and the two
nearest fail two of them (`L1000496` red-largest 0.87 and 68 % magenta,
`L1005288` 55 % magenta). Two of the fourteen stay as they were: `L1002036`,
a thin frame whose lights are nearly white (42 % magenta, bright fifth 1.03),
and `L1002067`, half orange and half magenta (`warmScene`).

## The rules: negatives without a mask

Some colour negatives have no orange mask at all: HARMAN Phoenix and Phoenix
II have a pale, purplish base, and a lab may hand over a scan with the mask
already taken out. None of the mask tests can see one, so such a frame came
out `positive`/`noMask`, uninverted. Its film base was wrong too: the base
search looks for an orange area, and on a Phoenix II lab scan (8-bit TIFF,
3130 x 2075, bare film 203 / 198 / 216 above and below a panoramic picture)
it took the sky, 176 / 172 / 132.

What gives such a negative away is its bare film, where no light reached the
emulsion (the gap between frames, a panoramic mask, a rebate without print):
the thinnest film in every layer, so the lightest thing of the scan in every
channel, of one colour and short of clipping, while the densest part of the
picture still passes light. `paleRebate` (after the mask and monochrome
tests, `color`, medium confidence) asks, on two opposite sides of the frame
(the outer 1.5 % strips):

- each side uniform (luma 20-80 % spread under 0.06) and both of one colour
  (each channel's median within 0.04);
- not clipped (every channel under 0.94) and not dense (every channel over
  0.35);
- the picture's lightest samples (99.5 %) no lighter in any channel than the
  bare film's own, by 0.02;
- no deep black in the picture: its darkest 1 % above luma 0.25. A print or
  slide in a light mount has its blacks, a white border clips;
- under 80 % grey samples (a colour picture).

Line by line from those sides inward, the band of bare film runs while nine
in ten 4 px boxes keep its colour (`bareFilm`); the picture is what lies
between the two bands, and the base is the bands' mean colour.

- `autoDetectFilmBase` takes that bare film as the film base, whatever its
  hue, before the orange search.
- An import whose frame detection found no window reads the colour
  analysis from the picture between the bands (`imageArea`), so neither the
  histogram levels nor the automatic colour correction measure the bare
  film. On the Phoenix II scan the bands are 38 % of the frame; measured with
  them the correction fitted a fog surface of up to 0.29 to their edge and
  laid a pink-to-blue gradient over the sky.

A frame cropped to its picture, or a phone photo of a strip on a light box,
shows no bare film on two sides, and no rule can tell it from a positive: that is
what the picture is asked for. Measured on the app's own decode of the local sets (2026-12-01), no frame
but the Phoenix II scan changes its verdict: 834 finished photos (580 of
them unmasked colour), 580 more finished photos (client exports, prints,
the expired and healthy rescue sets), 404 camera-scanned client DNGs
(colour and B&W negatives), 43 loose camera scans, the B&W negative roll of
2026-11-29 (36) and the B&W slide roll (39, still B&W, so its toast still
offers B&W slides). The positives nearest the rule are photos with white
borders: they clip and have their blacks.

Borderless monochrome without a rebate says black and white; the polarity is the
picture's to tell. Projects and recovery copies keep the film type they were saved
with.

## What the picture looks like

A small convolution network (96 pixels on the long side, 153,000 weights of one
byte each, `filmTypeModel.js`) reads the frame three times, whole and the middle 80 %
and 60 % of it, because a camera scan shows a good deal beside the picture. The
three answers are averaged: they are views of one scan and not three opinions. It
takes about 20 ms a frame. `scripts/print-model/fit_film_type.py` fits it to scans
simulated from openly licensed photographs (`docs/print-model.md`).

On photographs it was not fitted to, by how sure it has to be before it answers:

| | answers at 0.5 | at 0.8 | at 0.95 |
|---|---|---|---|
| color, negative or positive | 2.4 % wrong of all | 1.1 % of 96 % | 0.3 % of 86 % |
| black and white, negative or positive | 9.5 % wrong of all | 1.8 % of 72 % | 0.25 % of 39 % |

A grey picture without its rebate is often a guess, for people as well. Negatives
without a mask, which no rule can tell from a positive once they are cropped, come
out wrong 3.6 % of the time (1456 held out).

With everything together, on real scans: 21 of 21 color negatives are right alone.
Of finished photographs, which are positives, three of 32 healthy ones and three of
34 from expired rolls come out wrong alone; judged as rolls, none and one.

A synthetic gradient is not a photograph, and the network has no reason to be right
about one. Tests that need a film of a given kind make it from a photograph
(`scripts/film-frames.mjs`).

## The roll decides

Each import transaction of at least three frames, with automatic roll import on
(and a folder watch's roll: three or more arrivals whose recipes landed within
2.5 s of each other, `docs/simplicity-workflow.md`), keeps every frame's own
evidence in import order (`filmTypeEvidence` in its recipe).

`judgeRoll` tells an import in two ways, and each counts for as much as it explains:

- **As rolls.** Every frame is judged together with all the others, forward and
  backward along them, as a hidden Markov model does: the film may change from one
  frame to the next, but seldom (`CHANGE` 1.5 %), and the change has to be worth it.
  One roll, two rolls in one import and a holder whose first frame is a leader come
  out of the same rule, without counting runs. The mistakes made about the frames of
  one roll are alike, so there each frame's word counts for less (`ON_A_ROLL` 0.7).
- **As single frames from anywhere** (`ANYTHING`, one import in twenty), mostly of one
  kind or of all of them: a folder of somebody's favourites, or the first few scans a
  person tries. There each speaks for itself.

A roll is scanned in one sitting. Between two files made more than 12 hours apart
(`SITTING`, from their dates) the film is as likely to change as not, and a file with
such a gap on both sides is judged much as it is alone.

- From a share of 0.97 on the roll settles a frame (`decideRollFilmType`): it is
  retyped, or its guess is confirmed. It gets the reason `roll`, so it raises no
  mark and no question of its own, and its status line says that the roll decided.
- Frames the roll is not sure of keep a guess and are asked about **together**, in
  one notice for the whole roll (`framesInDoubt`): it is one film.
- Manual choices, saved or recovered settings and edited frames are never changed.
  They count as evidence with the type they have.

On rolls of simulated scans (72 and 96 frames, holders, clear film, JPEG) every
frame is right once the roll has decided, also where up to 11 of 24 frames are
wrong alone. A single frame of HARMAN Phoenix opened alone still reads as a
positive, marked as a guess; its roll reads as negative.

In 1500 made-up folders of 3 to 12 single frames of every kind of film, 8.7 % of the
frames come out wrong, and 6.3 % when the files' dates show that they are no roll; alone
it is 5.6 %. When every import was taken for rolls it was 32 %, a quarter of them
without a word. A photo in color turns out gray in 0.9 % of these frames; it was 1.6 %
before the cost of an answer counted, among them an evening sky between two black and
white prints of the same day.

A retype is applied like a film-type change but stays automatic: automatic white
balance is reset and learned defaults are re-applied under the B&W key. The
decision is incremental while the import's first pass reads the frames (it only
adds frames then) and authoritative when that pass ends. It is applied before
roll grouping, so the shared roll analysis runs once, in B&W, from the samples
the first pass kept: a retype changes only film-type fields, and the samples are
re-keyed instead of decoded again. The open photo follows the decision only while
untouched, from its loaded base, with no decode and no undo entry; a newer load,
an edit or a roll revision wins. A decision that only confirms its type (a guess
becoming `roll`) changes what the detection describes, not what converts: the status line follows and the photo is not converted
again. When the end of the first pass waits for the open photo (crop mode) and
the user leaves it for another frame, it is retyped as a background frame
before grouping and joins its roll; a decision that finds another flip holding
the photo is applied again once that flip is done. Auto-frame keeps the film
type the first pass started with, so the decision does not change framing
within an import. Frames that get settings outside the first pass (batch
export, batch auto-frame, thumbnails) take the recorded decision.

One notice per import reports what the roll was taken for, and only when the roll
could not be sure: "4 photos were treated as black and white negatives. Please
check.", with the other polarity as its button. The button gives that type to
exactly those frames as one undo step (`rollFilmType`), leaving a color roll in the
same import alone. The notice is up while the import's roll groups are analysed, and
a click cancels nothing else: only the group of the retyped frames stops (a group
formed before the click and not yet analysed waits for the next grouping, which
leaves them out), the color roll is still analysed from the first pass's samples,
other imports and their decisions go on, and an open photo that is not one of those
frames is not counted as edited. Its time counts from when it is shown: one made
while the window is hidden waits until the window is seen again. Imports of one or
two photos ask about the open photo by itself, at once.

## Changing it

The Film page has the four kinds. The choice goes to the photos the edits go to
(`docs/studio.md`): with one photo open, a notice then offers it to the rest of the
roll. It covers unopened photos too. Crop, exposure, repair and other edits remain.
Analysis shared under the old film type is cleared; automatic white balance is
reset only when it has not been manually overridden. The positive processing mode
travels with the choice.

A choice is manual and is not replaced by automatic detection, a DX code included.
Undo and redo apply across the roll, each frame's tile included with its rank and
settings key, and project and recovery files keep the choice for unopened photos.
Later imports are a separate operation.

## Validation

- Film classifier: neutral/tinted monochrome, thin/opposing/clipped rebates,
  borderless uncertainty, ordinary colour and orange-mask negatives, 8/16-bit,
  seeded ±3 % grain on neutral and colour frames, and single-pixel parity with
  the previous classifier.
- Negatives without a mask: a synthetic Phoenix II scan in 8 and 16 bit with
  bands above and below or beside the picture, its base and picture area,
  against a pale border around blacks, a white border, one pale side, a
  picture lighter than the bands, B&W and masked negatives
  (`paleBaseNegative.test.mjs`); in Studio, its import and export and a
  Color retype whose full frame arrives late (`npm run test:smoke --
  --pale-base-only`).
- The network against its own fitting code on six photographs
  (`filmTypeNetwork.test.mjs`), the evidence and its sums
  (`filmTypeEvidence.test.mjs`), the clear gap (`frameGap.test.mjs`).
- Roll decision: majority, leader, a warm frame, locked and edited frames and two
  rolls in one import (`rollFilmType.test.mjs`); the orchestration with decode counts, sample reuse,
  the open-photo flip, the toast and its correction (`automaticRollImport.test.mjs`,
  which also covers the correction while the roll groups are analysed, the
  leader left while the first pass waits for it and a confirmation without a
  conversion); the toast's duration in a hidden page (`toast.test.mjs`); the
  status line of a restored monochrome positive (`filmModeStatus.test.mjs`);
  and `npm run test:smoke -- --bw-roll-only` on frames made from photographs,
  including a colour roll followed by B&W frames, corrected in the roll's notice as
  it appears: the colour roll is still analysed, and its PNG and TIFF
  exports match the same import without the click.
- Whole-roll override: preserve per-frame edits and manual white balance; project
  round-trip for unopened photos.
- Real Chrome: pause background preparation, set B&W, apply to the roll, undo,
  redo, release the stale analysis, open an untouched frame with colour-film DX.
- Folder smoke: 12 PNG files, one full read per frame, no thumbnail before the
  first photo is ready, and no editor lock during automatic analysis.
- Optional real RAW run: `NC_FOLDER_RAW_FIXTURE=/path/to/file.dng npm run test:smoke -- --folder-only`.

Measured locally on the real 60 MP `L1009967.dng` fixture duplicated into a
three-file import: exactly three LibRaw image decodes, only the active frame
decoded before first-ready, and no busy-editor samples after first-ready. This
verifies scheduling and decode counts; it is not a general hardware speed claim.
Cached versus freshly decoded roll analysis produced identical exported PNG
pixel SHA-256 hashes in the 12-frame fixture.
