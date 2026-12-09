# Several pictures on one scan

Some cameras expose a grid of small pictures on each 35 mm frame (a 2 x 4
grid of half-second exposures, a multi-lens camera), and a strip may be
scanned whole. One conversion cannot suit pictures that were exposed
differently: the app has one black point, one white point and one colour
balance per photo. **Batch tools → Split selected: several pictures per scan**
cuts every picture into a photo of its own.

## Finding the pictures (`src/app/scanCells.js`)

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
   scan shifts the comb as a whole as far as its own profile says.

The result is `{ rows, columns, scans }`; each scan has its `cells`
(rectangles in its own pixels), the `rebates` beside them and the light
field taken out. A single picture per scan is one cell: nothing to split,
and the action says so.

## Cutting (`src/app/scanCellPlanes.js`)

`cutScanCell` copies a box of the full decode, divides the bare-light field
out and re-encodes the samples as sRGB, which is what a PNG is read as (a
RAW scan is decoded to BT.709, in the camera's own colour when the roll
decodes that way). `rebateBase` reads the film's base off the rebate strips
of the same scan, through the same cut. `pictureWithin` takes off rebate a
line left at a border (a column or row that is mostly no darker than the
base; the holder's edge outside it may be passed), `insetCell` draws the box
in by 1.2 %, and `cellIsEmpty` drops a box of unexposed film or bare light
(the roll's end).

## In the queue (`splitSelectedScans` in `main.js`)

The lines are found on half-size decodes; the pictures are cut from full
decodes, one scan at a time, and encoded as 16-bit PNG files named
`<scan>-<n>.png`. They are queued like the result of a multi-shot merge, and
the scans stay in the queue, deselected. Each picture's queue item carries
`scanCell`, from which its default settings come
(`scanCellDefaults`):

- film type: the scan's (the roll's majority where the scan was typed a
  positive, as a blank frame is);
- film base: the rebate's (`method: 'rebate'`);
- frame: `autoFrameMeta.method: 'scan-cell'`, no crop and no detection
  (`analyzeStudioImportFrame` returns at once);
- no roll flat field: the light was taken out at the cut;
- saturation 140 when the scan was decoded in the camera's own colour
  (`startingSaturationOf`; such a RAW starts there too): that decode has no
  matrix to spread its primaries.

With three or more pictures the automatic roll analysis runs over them as
over any import.

## Projects

The pictures are files in memory. A project file records `scanCell` for each
(`scanCellRecord`: the scan's name and size, the box on its full decode, the
field, the film base, the picture's number). Opening the project with the
scans in the queue cuts them again (`restoreScanCells`), with the scan
decoded as the project says; the cut is deterministic, so the files match
their entries by content hash. Without the scan a picture is reported
missing, like any original.

## Tests

`src/app/scanCells.test.mjs` (synthetic grid scans: the grid, the base, the
rebate taken off, empty boxes, single pictures, the project record);
`scripts/scan-cells-smoke.mjs` (`--scan-cells-only`): four scans split into
32 photos in the app, and the project bringing them back from the scans.
