# The roll: the film beside the print, and the whole roll as one sheet

Roadmap item #148, rebuilt with the 2.0 interface. The roll stands under the
print or on its left, whichever leaves the print larger (`studioLayout.js`),
as a strip of 35 mm film with the frames in the shape the photos have. **Whole
roll** shows all of it at once, in the print's place, like a contact sheet.

## Behaviour

- **Whole roll / Back to photo** (`#studioToggleLightTable`, key `g`) toggles
  `body.studio-lighttable`. Turning it on also brings back a hidden strip. The
  state is session only. The button stands in front of the file name in the
  title bar; in a small window that line moves to the head of the sheet
  (`studioFrame.js`), or there would be no way back.
- The sheet covers the print and the strip, and only its list scrolls.
  `sheetFrames()` takes the largest frames that show every photo without
  scrolling (110 to 420 px wide). Where even the smallest do not fit, they are
  about 180 px wide in whole rows and the list scrolls. The **Size** slider
  sets another width and is remembered (`nc_layout_v1`), as are the edges a
  person drags; a double click gives either back to the window.
- The sheet's head has the sort (`#studioPhotoSort`: name or modified time, up
  or down), the size and, while some are marked, **To check**, which shows only
  the frames that ask for a look. A frame's tile carries the file name, the
  stock its edge print names (`film-stock`), and why it asks (`needs-review`).
  A frame left out of the roll is dimmed and says so (`left-out`).
- A click opens a photo. Ctrl/Cmd-click, Shift-click, Ctrl/Cmd+A, a long press
  or the mark in a frame's corner choose several, and edits then go to those
  (`docs/studio.md`). The button on a frame has a menu of its own: select it,
  mark it as checked, leave it out of exports, remove it from the list.
- **Thumbnails for every file.** At import every TIFF-container RAW (DNG,
  NEF, CR2, ARW, RW2, ...) gets an `embedded` tile: the scan-decode worker
  locates the smallest preview with a long side of at least 384 px through
  Blob slices (720 × 480 on the M11, ~50-140 KB read), inverts it and returns a
  384 px JPEG data URL. Two workers keep up to four jobs in flight, the first
  photo first, then rows on screen (`IntersectionObserver`), then the rest; the
  jobs are not gated on roll import, and tile DOM updates are batched once per
  frame. These tiles are provisional camera renderings: they stay
  `data-preview-state="pending"`. During automatic roll import each measured
  frame then gets a converted `analysis` tile from its sample, rendered with
  the roll's own tile recipe (the commit's renderer, with the frame's tile
  working image, analysis reference and automatic gray point) in a conversion
  worker without delaying the next decode, so the commit's tile of the same
  recipe has the same pixels. Final tiles come
  from data already in memory (#247): the roll commit renders each analysed
  frame's `processed` tile from its sample, frames no roll group took get
  theirs from their samples before the import ends, and recipe changes over
  unchanged geometry re-render from retained tile sources
  (`docs/photo-sessions.md`). Half-size RAW tile requests keep the units of
  an earlier full decode: unshrunk output clears false full-size tags, and
  proven half output carries the remembered full size even without metadata.
  Supplied shared/session bases follow the same rule before rendering and
  storing a tile source; ambiguous shrinkage takes a full decode.
  `halfSizeTile.test.mjs` checks page/held callers, every 16-bit crop sample,
  shared bases, full recovery and reopened retained tiles at 240×160 or less.
  The canonical lane (the background photo lanes,
  #243) decodes only what is left: unanalysed frames, lens-corrected frames,
  changed geometry, evicted sources. A tile never moves back from `processed`
  or `analysis` to `embedded` (`data-thumbnail-kind` on each tile), except
  that undoing a roll commit or a whole-roll film type puts back each frame's
  earlier tile with its rank and settings key. A reopened
  roll project restores the tiles it saved. CR3, RAF and other non-TIFF containers
  keep their numbered tile until a converted preview exists. Where workers
  cannot decode images (macOS 10.15 WebKit, older WebKitGTK) tiles decode on the
  main thread, one per animation frame.
- **Keyboard.** With a tile focused, Left/Right move by one tile, Up/Down by
  one row (the number of tiles sharing the first tile's top edge), Home/End to
  the ends, Space or Enter opens it.

## Verification

`studioLayout.test.mjs` has the arrangement and the frame sizes for the windows
people use. `scripts/light-table-smoke.mjs` (part of `npm run test:smoke`)
imports four fixtures, turns the sheet on and checks that it takes the print's
place, that its frames are larger than the strip's and that no badge is lost,
then drives the arrow keys and turns it off. A roll of 39 photos is measured at
several window sizes: every frame in view where they fit, only the list
scrolling where they do not. `scripts/roll-analysis-smoke.mjs` checks that the
thumbnails of unopened frames lose the orange mask after a roll analysis.

## Not in this change

Flags or stars for culling, and drag-to-reorder (the frame order of the contact
sheet), are still open on #148.
