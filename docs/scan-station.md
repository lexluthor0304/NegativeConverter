# Scan station

On the welcome screen, drag the divider or focus it and use the arrow
keys. The welcome example uses the street scene in negative-sample-2.jpg.
A CSS filter simulates the negative on the left. This demonstration does
not run the conversion engine. After import, open Scan station from the edit
panel or the Studio menu. Choose the workspace in the dialog header.

- **Automatic** keeps essential adjustments visible and collapses advanced tools.
- **Darkroom** shows Studio's editing controls.
- **Live checks** also measures arrivals from the existing watched-folder
  and camera scan workflows. Start capture separately. No shutter or
  camera settings change when the mode changes.

## Check a roll

Select related captures, then inspect them. Expand a row to see the nine
detail readings in original image coordinates, the largest channel clipping
fractions, and suggested slider values. A dash indicates insufficient texture.
Open the editor to judge the actual frame. Reinspect after changing selection
or editing. Export the JSON report to keep those measurements.

| Code | What to check |
| --- | --- |
| detail, softRoll, corners | Fine detail relative to local contrast, other frames or other corners |
| tilt, curvature | Asymmetric sharpness or weaker corners. Check holder alignment and film flatness |
| channels | Clipping in the sampled decoded RGB channels, before inversion |
| banding | Horizontal brightness variation common to the left, centre and right |
| duplicate, gap | Identical spatial sample signatures or a jump between known frame numbers |
| fixed | Dark specks recurring in the same location on at least three distinct frames and 70% of compatible peers |
| frame, unmeasured | Uncertain crop or unavailable measurements |

Scene balancing groups by import, film interpretation, film name when known
and split status, then by brightness and colour. At least three distinct
photos in a scene are required. Low-key scenes keep their exposure.
Existing nonzero settings and manually sampled white balance take priority.
Use Undo application before further changes. These measurements cannot
distinguish a soft subject from scanner defocus, measure physical tilt,
or recover sensor data lost during RAW development.

With automatic cropping on, a missed frame or a loose, level contour can be refined using
four straight edges with a consistent orange base. An incomplete gate stays
uncropped. Use the [agent](agent-batch.md) to batch split multiple pictures,
generate TIFFs and proofs or save masks. Fixed-only dust repair runs on
export, skips split cells and lens-corrected geometry and is disabled in
the reopened project. Save its mask with the rendered file and rerun the
same roll for another fixed-only export.

## Keep repeatable settings

- **Calibration** takes a bright, unclipped blank exposure from the same setup.
  Record the lens, aperture, body, holder and light together. The profile
  stores the flat field, colour, brightness and illumination statistics.
  Apply it only to full captures made under the same conditions.
- **Lab profiles** take three or more selected photos and corresponding JPEG
  or PNG scans. Choose genuinely different scenes. The matcher excludes
  byte-identical inputs, ranks candidate pairs and requires geometric
  agreement. The final matched pair stays out of training. Only a reduction
  in its mean absolute display RGB error allows saving. Check the pair list
  in the exported profile. Export a 33³ .cube for use on a comparable
  developed image. A better score on one pair is no guarantee for another roll.
- **Roll library** stores an editable project, rating, metadata and physical
  location in local IndexedDB. Import original files before reopening. Export
  the project and profiles separately for backup. Clearing application data
  can remove local records. No source photographs are archived by this feature.

## Validation

Run the app with `npm run dev:web -- --port 5361 --strictPort` then run
`node scripts/station-smoke.mjs` in a second shell. The browser test checks
phone and desktop layouts, a blank light, inspection, three automatically
paired synthetic colour references, LUT output, undo and persisted entries.

Run `node scripts/scan-benchmark.mjs run /tmp/nc-fresh-roll` for 36 synthetic
9536 × 6336 CFA DNGs, JPEG exports and a contact sheet. Use a new directory
with at least 4 GB free. The DNGs use the repository generator without embedded
previews. To rescore, run `node scripts/scan-benchmark.mjs score MANIFEST`.
For independent data add a JSON labels path as the last argument.

```json
[{"name":"frame-01.dng","film":"color","crop":{"left":50,"top":35,"width":1600,"height":1100},"needsReview":false}]
```

Omit unknown fields. Use null for an expected uncropped image. Compare
only fresh exports, with unique basenames and optional #cell suffixes.
Crops use intersection over union at a 0.97 threshold. Failed or missing
frames count against labelled coverage. The review confusion matrix uses
only successfully exported frames with explicit human review labels.
Synthetic rolls exercise geometry and processing stability. Assess real
world acceptance, colour and repair accuracy on separate labelled photos.
