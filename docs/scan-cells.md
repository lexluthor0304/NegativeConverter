# Several pictures on one scan

Some cameras expose a grid of small pictures on each 35 mm frame (a 2 x 4
grid of half-second exposures, a multi-lens camera), and a strip may be
scanned whole. One conversion cannot suit pictures that were exposed
differently: the app has one black point, one white point and one colour
balance per photo. **Batch tools → Split selected: several pictures per scan**
cuts every picture into a photo of its own, and develops the pictures of a
negative into positives while it does.

## Finding the pictures (`src/analysis/scanCells.js`)

`scanPlane` reduces a decoded scan to a small plane (about 1200 columns):
the log of linear green, the encoded luma, and the scan's own bare-light fit
(`bareLightField.js`) where its perforations show the light. `findScanCells`
takes the planes of all the selected scans together:

1. The scan's light is taken out of green: the scan's own fit, or the roll's
   median fit for a scan that shows too little bare light.
2. The film is the band between the perforation rows (the whole height
   without them) over the columns the holder leaves open; its base is the
   97th percentile of green there.
3. Lines across the film: where pictures exposed differently meet there is a
   step over the whole width. One scan may show a faint step or none (two
   pictures exposed alike), so the edge profiles of the roll are averaged
   and a line must stand out of the average. Bands between lines that are
   mostly exposed are pictures; the others are rebate.
4. The pictures' extent along the film: one width for the roll (the median),
   placed per scan where its edges are strongest.
5. Lines along the film, per band, from the roll's average profile; each
   scan shifts the comb as a whole as far as its own profile says. A camera
   divides its frame evenly: of three or more lines, those evenly apart
   (within a tenth of their spacing) and strongest together stay
   (`evenLines`), so a subject's own edge that a few scans share is not
   taken for a line. Eight scans of the roll gave five columns in one row
   before that; any two or more give four now.

The result is `{ rows, columns, scans }`; each scan has its `cells`
(rectangles in its own pixels), the `rebates` beside them and the light
field taken out. A single picture per scan is one cell: nothing to split,
and the action says so.

## Cutting (`src/analysis/scanCellPlanes.js`)

`cutScanCell` copies a box of the full decode, divides the bare-light field
out and re-encodes the samples as sRGB, which is what a PNG is read as (a
RAW scan is decoded to BT.709, in the camera's own colour when the roll
decodes that way). `rebateBase` reads the film's base off the rebate strips
of the same scan, through the same cut. `pictureWithin` takes off rebate a
line left at a border (a column or row that is mostly no darker than the
base; the holder's edge outside it may be passed), `insetCell` draws the box
in by 1.2 %, and `cellIsEmpty` drops a box of unexposed film or bare light
(the roll's end).

## Developing (`src/analysis/scanCellDevelop.js`)

Pictures cut from a negative are developed at the cut: the file that joins
the queue is the positive. The app's conversion has one set of levels per
photo and a colour correction that reads each photo alone, and on pictures
this small and this differently exposed neither held: a picture of one pale
wall was "corrected" to yellow, and the roll's shared levels left some
pictures two stops bright. The development is the one the roll this was
built on (Vision3 500T, three years expired, 33 scans of 8 pictures) was
first printed with offline, and is checked against those prints.

1. **Densities.** Each layer's light, less the stray light the holder shows
   (`scanDensities`: the median of the holder beside the film) and the
   scan's bare-light field, over the film's base on the rebate of the same
   scan: `D = -log10(T / base)`, at most 1.8. The light is blurred a little
   first (Gaussian, 0.8 / 0.6 / 1.4 px for red, green, blue): the mean of a
   noisy layer's logarithm is under the logarithm of its mean, and blue on
   dense film is mostly noise. For the same reason the split decodes its
   scans without the decode's own chroma pass (`rawChroma`,
   `docs/raw-decoding.md`, "Starved chroma"): that pass works on the logs of
   a reduced grid, which darkened blue by 0.01 to 0.02 D here (a blue cast
   after the print's gamma) and handed green's grain on to blue.
2. **The roll's curves** (`buildCellCurves`). The densities of all the
   pictures of the selected scans are pooled (reduced planes, 5 x 5 means,
   each picture read 10 % inside its lines), and red and blue are mapped
   onto green percentile by percentile (0.3, 1 … 99, 99.7; smoothed; past
   the ends the slope goes on, held between a half and two). What the dye
   layers no longer agree on comes out for the roll as a whole, and no
   picture is balanced on its own. A scan with bare light over more than
   5 % of its pictures (a light leak, the roll's end) is left out of the
   pool and takes the roll's median base instead of its own rebate. Fewer
   than 16 pictures give no curves: the layers then keep their own
   densities. Black-and-white film has one layer: green's.
3. **Quiet layers.** Blue, then red, follow green where they share its
   structure: a guided filter on the densities at full size (windows of 29
   and 11 px, structure under 0.02² and 0.015² D² counts as noise). On a
   flat patch of that roll the print's blue-yellow noise (Lab b, against a
   25 px mean) is 3.1 at one pixel and 1.7 at 4 px, where the offline print
   has 2.7 and 1.7; through the decode's pass it was 6.4 and 3.0.
4. **Colour.** The layers are spread about their mean density by 1.8,
   fading to 0.45 on the base's fog (under 0.15 D), where their difference
   is noise.
5. **Tone, per picture.** Scene light is `0.18 · 10^((D − middle) / 0.45)`.
   `middle` is the picture's median green density, held between 1.2 and 3.3
   stops under its 99.7th percentile, so highlights neither clip nor sink;
   60 % of its thinnest tone (0.3rd percentile) is taken out as black, 92 %
   where the picture reaches the film's base. A shoulder
   (`s (1 + s / 64) / (1 + s)`, white at 8) and sRGB finish it.

The tones are read off the picture's box between the lines, 2 % of the
film's width and height inside them (`TONE_AREA_INSET`, `cellTone`;
`scanCell.develop.inset` keeps the pixels), not off the trimmed picture.
Where two pictures overlap the film was exposed twice, and that band is no
highlight of either; and the trimmed picture's edges move with its content.
A median between a bright sky and a dark ground falls on either side with a
few rows more or less: read off the trimmed picture, one such picture of the
roll printed 14 L darker than the offline print; off the box, 3.

Against the offline prints, on seven scans of that roll (56 pictures,
screenshots of the app's display against the prints' JPEGs, 6 x 6 block
means in Lab): mean ΔE 1.3 to 3.3 per scan; a and b within 1.3 of the print
on every picture; L within 1.2 on 47 pictures, within 3.1 on 54, and 4.4 and
6.1 off on two. What is left is where the lines are: the offline prints
split the rows at a fixed height, the app at the line it finds, and the
medians follow.

The project on real scans: six scans of that roll split (48 pictures),
the project saved, the page loaded again and the project opened with the
scans: all 48 pictures were cut and developed again to files of the same
size and content hash (55 s).

Pictures cut from positives are left as the scan has them.

## In the queue (`splitSelectedScans` in `main.js`)

A worker finds lines on sampled planes under a memory budget. Each
nonempty picture has a recipe with its trim and optional development.
On web and desktop the file named `<scan>-<n>.png` holds a recipe in
memory. A worker cuts the 16-bit pixels on demand, reusing one decoded
parent briefly for siblings. Native mobile recovery retains standalone
PNGs for checkpointing. The scans stay in the queue, deselected. The film type is the scans' (the
majority's where one was typed a positive, as a blank frame is; a scan
nobody typed yet is read with `detectFilmType`). Each picture's queue item
carries `scanCell`:

- a developed picture is a positive in Edit only mode (`adoptScanCell`), so
  the app shows the file as it is and every adjustment still applies; it
  never starts with the colour correction;
- frame: `autoFrameMeta.method: 'scan-cell'`, no crop and no detection
  (`analyzeStudioImportFrame` returns at once);
- no flat field: the light was taken out at the cut.

Three or more pictures cut from positives go through the automatic roll
analysis as any import does; developed pictures do not.

## Projects

A project file records `scanCell` for each
(`scanCellRecord`: the scan's name, size and fingerprint, the box on its full decode, the
field, the stray light, the film base, how it was developed, the picture's
number) and the roll's curves once (`roll.cellCurves`, `cellCurvesRecord`).
When restoring, the parent fingerprint can match a renamed scan. An
unambiguous name and size are the fallback for missing fingerprints.
Virtual pictures reopen from recipes. Older projects regenerate PNGs.
A missing scan leaves its pictures missing.

## The frame of a scan that is not split (`scanPictureArea`)

Frame detection looks for one picture: a window with its own edges, or a
format's template. On these scans it found nothing (31 of that roll's 33:
the import kept holder, perforations and rebate) or a half-frame template
that cut through the outer pictures (2). `beginFrameDetection` in
`autoFrameAnalyzer.js` therefore passes every result through
`filmAreaFrame`: the exposed area of film that shows its perforations
stands in

- when nothing was found, or
- when a density template (a guess; a window is read off real edges) leaves
  more than 4 % of the area's length outside at an end, and no frame line
  crosses the area (`gapless`: a band of flat, unexposed columns 1 to 12 %
  of the picture's height wide; ordinary frames have one between them, and
  the template's frame is then one of them).

It is reported as `method: 'film-exposed-area'` at confidence 0.74, angle 0.

The area: the film band between the perforation rows (`filmOf`), less the
unexposed strip at each side across the film, then trimmed along the film
to the columns that hold exposed film. The strip is told by being flat (log
green within 0.3 between a row's 10th and 90th percentile), not by its
level: aged film fogs it, and a night picture is thinner than the fog. Only
15 % of the band is searched at a side, and the narrower strip of the two
counts for both (the gate sits midway between the perforations; what the
other side adds is a dark picture), a side without one taking the other's.

On that roll, against the extent of the grid the whole roll gives: 32 of 33
scans are cropped on import; 22 within 1.7 % of the frame's width (160 of
9536 px), mostly by 40 to 100 px of the pictures' ragged ends; 10 keep the
rebate strips (450 px above and below: light leaks and scans whose strips
are not flat); one keeps the whole scan (a low-confidence template with
frame lines in the area).

## Tests

`src/analysis/scanCells.test.mjs` (synthetic grid scans: the grid, the base, the
rebate taken off, empty boxes, single pictures, the project record, one
scan's exposed area);
`src/analysis/scanCellDevelop.test.mjs` (the curves bring an aged roll's neutrals
back, thin and dense pictures print alike, a colour is kept, B&W, the
holder's stray light, a leaked scan); `scripts/scan-cells-smoke.mjs`
(`--scan-cells-only`): four scans split into 32 developed photos in the app,
and the project bringing them back from the scans.
