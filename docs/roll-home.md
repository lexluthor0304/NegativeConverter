# The roll's home: metadata, contact sheet, project file, recipes

Roadmap items #157, #158, #159 and #160. Once a roll is converted the app is
where its digital life begins, so it also writes what a film photographer
cares about into the files, prints the roll as a contact sheet, keeps the
whole roll state in one project file and lets a conversion travel as a
short recipe code. Nothing leaves the browser.

## Analog metadata in EXIF and XMP (#157)

**Roll and frame details** drawer on the Film page. Roll fields (roll name, stock,
ISO, camera, lens, process / developer, lab, date) are session-wide; frame
fields (frame number, notes) are a per-file setting (`settings.frameMetadata`).
The DX read prefills the stock; an empty frame number becomes the frame's
position in the export order, so a batch numbers its frames in roll order.

Every export carries the data, whatever the container:

- **TIFF** — IFD0 gets ImageDescription, Model, Software, DateTime and the
  XMP packet (tag 700); an Exif sub-IFD holds ISOSpeedRatings,
  DateTimeOriginal / Digitized, LensModel and a UNICODE UserComment.
  `codecs/tiffWriter.js` lays out IFDs, out-of-line values and data blocks,
  and `encodeTiffBlob` is built on it (`buildTiffParts` keeps the pixel
  strip out of any second copy).
- **PNG** — an `eXIf` chunk with the same TIFF-structured payload and an
  `iTXt` chunk under `XML:com.adobe.xmp`, spliced in after IHDR
  (`exportMetadata.js`), so the encoded image is not touched.
- **JPEG** — APP1 EXIF and APP1 XMP segments spliced after the JFIF APP0.

The XMP packet (`analogMetadata.buildXmpPacket`) uses the AnalogExif
community schema, `http://analogexif.sourceforge.net/ns` (Film, RollId,
ExposureNumber, DevelopProcess, Lab, ScannerSoftware), `dc:subject`
keywords for the stock and the lab (Lightroom shows them as keywords),
`dc:description` for the notes, and the exif / tiff / aux basics. The
sprocket border's edge text and frame number default to the stock and the
frame number while the user has not typed their own. `exiftool -a -G1` on
an export lists every field; `tiffWriter.test.mjs` and
`exifWriter.test.mjs` parse the containers back in Node.

## Contact sheet (#158)

**Contact sheet** in the export menu. The selected photos, in roll order,
on A4 (2480 × 3508) or Letter (2550 × 3300) pages at 300 dpi: a header from
the roll metadata, frames in a grid with the frame number under each, and
optionally the sprocket border with the frame number on the rebate. Layouts:
35mm 6 × 6, half-frame 8 × 9, 120 in 6×4.5 and 6×6 (4 × 5), 6×7 (4 × 4), 6×8 and 6×9
(3 × 4) grids, panoramic 2 × 6; more frames continue on further pages.
Each frame's geometry and lens correction run exactly as for an export;
the frame is then reduced to twice the cell size and converted and adjusted
at that size (#247), on one conversion worker for the whole sheet, and drawn
with a neutral sans; the sheet is a PNG, or a TIFF when that is the export
format, with the roll's XMP attached. A frame whose full-resolution base is
already decoded (a cached photo session, or the open photo) is not decoded
again, and the sheet never writes a frame's recipe. `contactSheet.js` holds
the layout maths (tested) and draws through any 2D context. A sheet renders
in about half a second once the frames are converted.

**Proof-sheet approximation (a flagged quality trade-off).** The conversion
takes its levels from the full frame's analysis reference whenever an image
area or analysis area exists. Without either area, it measures levels on the
decimated cell instead; those levels can differ from a full-resolution render.
With a reference, every per-pixel stage (conversion, white balance, curves,
colour, CMY, look) runs unchanged, so without spatial effects a cell equals
the nearest-decimated full-resolution render (`contactSheetCells.test.mjs`). Spatial effects
(sharpening, glow, the dodge-and-burn raster, the expired fog surface) and
the measurements that read the converted frame (the automatic gray point of
a frame without an image area or with a semantic map, the expired-rescue
analysis) are evaluated at cell scale, and dust is not removed. Single and
batch exports are unchanged.

## The saved roll (#159)

**Save the roll's edits…** / **Open a saved roll…** in the menu write and read
`<roll>.ncroll.json`: a version field, the photo list (name, size, content
hash over the first megabyte plus the size, path where the platform gives
one), each frame's sanitised settings and colour copy, selection, roll
order, the roll reference, the roll analysis, the lens parameters (the lens
profile by lensfun's name for it, never a handle, which another lensfun
build does not share: #278, `docs/photo-sessions.md`), the roll metadata and
the edits that wait for a photo nobody has opened yet (`waiting`: they go over
the recipe it gets) (`rollProject.js`). Reopen by dropping the file anywhere on
the window, together with the originals (or through **Open a saved roll…**,
which accepts both): files are matched by hash, then by name and size, then by name alone
and reported as changed; missing originals are listed. Curve LUTs and
strokes survive as plain arrays and pass through the same sanitisers as a
live edit. A version bump gets a step in `MIGRATIONS` and a case in
`rollProject.test.mjs` (the unversioned prototype layout migrates today).

A frame's light-table tile is saved with it (#247) when the tile is final
and current for the saved recipe: `thumbnail` (the 384 px JPEG data URL,
20-45 KB) and `thumbnailContext` (`renderVersion`, the global dust settings,
the flat field the frame used, and whether the automatic gray point was
applied). Frames with dust removal on or repair strokes, whose key holds a
per-session AI-repair counter, are left out, as is the open photo in the
recovery copy. Reopening restores the tiles of frames matched by content,
never of changed ones, when the context still holds: the same
`THUMB_RENDER_VERSION` (bumped whenever conversion, adjustment or tile
rendering changes), dust settings and flat-field availability, and no
automatic gray point (a reopened recipe is restored as saved, so such tiles
are rendered again). The light table is then complete without decoding the
roll again. Both fields are optional: older files restore no tiles and older
readers ignore them, so the version stays 1; only JPEG data URLs of a tile's
size are accepted. A 116-frame roll grows by about 4 MB.

A recovery copy of the roll is written to IndexedDB a few seconds after
every change. A roll comes back in three ways (`pastRolls.js`, which keeps the
last eight):

- **Its photos are opened again.** If at least half of the files are from a
  roll that was edited, its edits come with them, and the notice says so and
  offers to begin anew. Nobody has to know about the copy.
- **Reopen**, in the notice that follows closing a roll, or **Restore last
  roll** in the menu. As long as the page still holds the originals nothing has
  to be chosen.
- **The empty screen after a new start** offers the last roll, up to 14 days
  old. The copy has the edits and not the pixels, so the picker for the
  originals opens at once.

Closing a roll therefore asks nothing. iPhone and iPad keep copies of the
originals (`docs/ios-p2-recovery.md`); closing a roll there deletes them.

## Shareable recipes (#160)

**Recipe** drawer on the Film page. **Copy the code** packs this photo's
conversion (film type, preset, colour model, paper, curves, colour
controls, WB, look, sharpening; never crop, rotation, mirror or file data)
into `NC1.<base64url(deflate(json))>` (`recipes.js`): keys travel as their
index in the schema list, curves as point pairs, numbers to four decimals,
and values equal to the photo's automatic defaults are left out, so a
typical recipe is well under 300 characters. Tags (stock, lab, note) ride
along. **Show a QR code** renders the code with `qrcode-generator`; **Scan with
the camera** appears where the browser has a `BarcodeDetector`, and a picture of
a code can be opened anywhere. A pasted code is read at once
(`recipeControls.js`): it goes through the existing sanitisers and the drawer
lists what it would change. **Apply the recipe** appears when there is something
to change; it goes to this photo, or to all the photos the edits go to
(`docs/studio.md`), with one undo entry. A code from a newer schema or a
damaged code says so.

## Tests

- `analogMetadata`, `tiffWriter`, `exifWriter`, `contactSheet`,
  `rollProject`, `recipes` — unit tests (`npm test`).
- `scripts/roll-home-smoke.mjs` (`npm run test:smoke -- --roll-home-only`):
  the strip's stock is prefilled, typed fields reach the PNG, TIFF and JPEG
  exports; a contact sheet measures A4 and Letter; the project saves and
  restores the metadata in a fresh page; a recipe copies as a short code
  with a QR, reads back with a diff, applies, and a newer version is refused.
