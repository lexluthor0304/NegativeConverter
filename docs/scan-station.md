# Scan station

For people who photograph their film with a camera: it checks the scans, evens
out the light of the setup, learns the colours of a lab and keeps finished
rolls. Open it from the menu (Scan group), with or without photos open. It has
four pages: Check scans, Even light, Lab colours and Saved rolls. The texts are
in `app/stationLabels.js`, the page in `app/scanStation.js`.

**Check new scans as they arrive** measures every photo that a watched folder or
the camera scan brings in, as it comes, and says so in a message. A line above
the controls then opens the station. Capture is started separately: nothing here
changes the shutter or the camera. The choice is kept on the device (`nc-mode`).

## Check scans

It measures the photos that edits go to: the ones picked in the strip, or the
whole roll when none is picked. A row says what was found; opened, it shows the
detail in nine parts of the scan, the largest share of pure white and black, and
the brightness, warmth and tint it would suggest. A dash means too little texture
to measure. Open the photo to judge it, and check again after an edit. Save the
results writes them as JSON.

| Code in the JSON | What to look at |
| --- | --- |
| detail, softRoll, corners | Fine detail relative to local contrast, other frames or other corners |
| tilt, curvature | Asymmetric sharpness or weaker corners. Check holder alignment and film flatness |
| channels | Clipping in the sampled decoded RGB channels, before inversion |
| banding | Horizontal brightness variation common to the left, centre and right |
| duplicate, gap | Identical spatial sample signatures or a jump between known frame numbers |
| fixed | Dark specks recurring in the same location on at least three distinct frames and 70% of compatible peers |
| frame, unmeasured | Uncertain crop or unavailable measurements |

**Even out exposure and colour by scene** groups by import, kind of film, film
name when known and split status, then by brightness and colour. It takes at
least three distinct photos in a scene. Low-key scenes keep their exposure, and
what somebody set by hand stays. Undo takes the whole step back. These
measurements cannot tell a soft subject from a scanner out of focus, measure
physical tilt, or recover sensor data lost during RAW development.

With automatic cropping on, a missed frame or a loose, level contour can be refined using
four straight edges with a consistent orange base. An incomplete gate stays
uncropped. Use the [agent](agent-batch.md) to batch split multiple pictures,
generate TIFFs and proofs or save masks. Fixed-only dust repair runs on
export, skips split cells and lens-corrected geometry and is disabled in
the reopened project. Save its mask with the rendered file and rerun the
same roll for another fixed-only export.

## What it keeps

- **Even light** takes one bright, unclipped picture of the bare light, made with
  the same camera, lens, holder and exposure as the scans. It stores the flat
  field with the colour, brightness and evenness of the light. Use it for whole
  scans made under the same conditions only; split pictures are left out.
- **Lab colours** takes three or more open scans and the lab's JPEG or PNG files
  of the same pictures, of different scenes. It finds the pairs itself: identical
  files are left out, and a pair has to agree geometrically. The last pair is kept
  back to check the result; when its mean absolute RGB error does not get smaller,
  nothing is saved. The exported profile lists the pairs, and a 33³ `.cube` can be
  exported for a comparable developed image. A better score on one pair is no
  guarantee for another roll.
- **Saved rolls** keeps a roll's edits, its rating, its film data and where the
  film is stored, in IndexedDB on this device. The photographs are not kept: to
  open a roll again, choose the original files too. Clearing the application's
  data removes these entries, so export what matters.

## Validation

Run the app with `npm run dev:web -- --port 5361 --strictPort` then run
`node scripts/station-smoke.mjs` in a second shell. The browser test checks
the phone and the desktop layout, a blank light, the check of a roll, three
synthetic lab scans that it pairs itself, the `.cube` output, undo, and a saved
roll that is opened again with its edits.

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
