# The Studio: one screen for the whole app

What the interface of 2.0 is made of and the rules it keeps. How it looks is in
`CLAUDE.md` (Design); this is how it works.

## Where things are

There is one screen. With no photo open it is a light table with a strip of
film on it, a loupe that shows the frame under it as the app prints it, and the
ways to bring photos in. With a photo open it has four parts:

- **The bar on top**: what is open and where it stands, the tools of the photo
  (turn, mirror, crop, dust, compare), undo and redo, Add, Export, the menu.
- **The print**, as large as the window allows.
- **The roll** (`docs/light-table.md`).
- **The card** with the controls, on four pages named after what they work on:
  *Print* (brightness, contrast, color, look), *Frame* (crop, film border),
  *Retouch* (dust, repair, focus, lens) and *Film* (what the film is, its orange
  mask, the roll, the details written into the files). What most photos need is
  on the page itself (`.pane-main`), the rest in drawers under it
  (`.pane-more`). A fifth page appears for an expired roll.

`studioLayout.js` decides from the size of the window where the roll stands, how
wide the card is and where the tools go; `studioFrame.js` puts that on the page.
It is one arrangement for every size, not a phone version beside a desktop one:

| Window | Roll | Card | Tools |
|---|---|---|---|
| wide and high | under the print or on its left, whichever leaves the print larger | right, in two columns where no print could use the room | in the bar from 1180 px on, else under the print |
| up to 860 px wide | under the print, one row | under the roll, scrolls | under the print |
| a phone on its side | a column on the left | right | in the bar, one row without the file name |

The edges between the parts can be dragged (or moved with the arrow keys) and
are remembered; a double click gives an edge back to the window.

Around a notch and a home indicator what can be pressed keeps to the safe area,
and the grounds under it (the bar, the roll, the card) run on to the edge of the
glass, in a browser too: whatever stands at an edge is that much wider or taller
and holds its content back (`workspace.css`, "Main areas").

The light table is light and the workbench dark, whatever the system is set to,
and what stands around the page follows (`screenTone.js`): the title bar, menus
and file dialogs of the desktop app, the clock and battery of a phone, which lie on
the page and must be readable there (`src-tauri/src/screen_tone.rs`), the bar of a
browser (`theme-color`).

## What a control has to earn

- **Automatic first.** Film type, orange mask, crop, color and the match of the
  roll are done on import, without a dialog. What the app is not sure of is
  marked on the frame ("to check") and has a button that settles it.
- **A question is asked only when the answer changes something**, as a notice
  that goes away by itself and can be ignored. Nothing that can be undone asks
  for a confirmation. Closing a roll can be undone too.
- **What does not concern this photo is not shown** (`panelRelevance.js`): no
  color sliders on a black and white print, no edge print without a film edge,
  no tools hardly anybody uses. A control whose value is not its default stays
  visible, or nobody could find out why the photo looks as it does. The menu can
  show everything, and the finder (`Cmd/Ctrl+K`) opens what it is asked for.

- **A thing is said once.** A new notice takes the place of one about the same
  matter, and there are never more than two (`ui/toast.js`), or they cover the
  photo. An export is one sentence at its end, however many photos it was
  (`exportProgress.js`). What somebody canceled with their own hand needs no
  notice: they saw it go. Files of an import that cannot be opened are one
  sentence too, with a button that takes them out of the roll; each keeps its
  reason on its frame (`unreadableFiles.js`).
- **A sample is large enough to judge.** The nine prints and the looks on the
  Print page show one picture: of a strip the one in the middle, of a panorama its
  middle part (`samplePrints.js`).

## Hands on the print

| | Mouse, pen | Trackpad | Fingers |
|---|---|---|---|
| magnify | wheel | pinch | two fingers, which also carry the photo along |
| magnify a spot, and go back | double click | double click | double tap |
| move a magnified photo | drag | drag | one finger |
| move it with a tool out | hold the space bar and drag, or drag with the middle button | hold the space bar and drag | two fingers |
| the photo beside it | arrow keys | arrow keys | swipe, while the whole photo shows |

`stageTouch.js` reads the fingers, and the pinch of a trackpad in WebKit, where
it is a gesture event and not a wheel; the mouse and the pen are in `main.js`.
The page itself never scrolls or zooms under a finger on the print
(`touch-action: none`). A tool has one finger to itself: a brush paints with it,
the picker of a gray looks for the spot with it, its loupe above the finger, and
takes the spot where the finger is lifted. Two fingers still magnify, and give up
the stroke the first of them began. While the photo is cropped, all fingers are
the frame's.

Everything a finger drags also takes its `touchmove` (`ui/touchDrags.js`).
`touch-action` alone leaves Chromium on Linux, Windows and Android a fling to
finish after a quick swipe: nothing moves, but the next tap only stops the fling
and never becomes a click.

The keyboard reaches the same things. While the photo is cropped the arrow keys
move the frame by one pixel of the screen (ten with `Shift`), `Alt` and an arrow
key move its right or lower edge, within the chosen ratio, and the angle has a
slider (`cropHandles.js`). `C`, `M`, `Y` and `D` add a little cyan, magenta,
yellow or density to the print, with `Shift` they take it away: on a print they
move the sliders of the Print page, and one press is one step of undo
(`correctionConsole.js`).

A mode somebody can enter with a press ends with the same press: a phone has no
Esc.

While the dust found is shown, a tap is about the place under it, not about the
size of a brush (`dustTap.js`, `silvercore/engine/dustClick.js`): on a marked
place it takes the whole place out, anywhere else it marks the speck or the hair
lying there, lighter or darker than its surroundings, and where nothing stands
out the spot itself. A stroke marks what stands out under it. `Shift` only takes
out and `Alt` paints exactly what it covers; the panel names neither, because
nothing needs them.

Every brush shows a ring as large as what it will cover (`brushPointer.js`): at
the mouse or the pen, never under a finger, and for a moment in the middle of
the photo while its size is being changed, so that a phone shows it too. The dust
brush and the repair brush keep their size on the screen, so they work finer on a
magnified photo; the dodge and burn brush is about a part of the picture and
grows with it. While a brush is out, `[` and `]` change its size as in other
editors; without one they turn the photo. The space bar is the hand while it is
held over a magnified photo, and compares with the scan when it is let go
without a drag.

The repair brush waits for nothing. Several spots can be painted one after the
other: while the repair of the one before runs, while the photo is converted
again and while the model loads. A stroke stays marked on the photo until its
repair is on it (`waitingBrushMarks`, `main.js`), so what is still to come can
be seen; one pass repairs all that wait, and what it already filled in is not
computed again. Only a model that failed to load turns the brush away, and says
why.

## Whom an edit is for

"Edits apply to: This photo / N selected / The whole roll" above the pages of
the card is the only notion of scope (`editScope.js`). No control has an "apply
to selected" of its own.

While more than one photo is chosen, an edit to the open photo is made to the
others as well: what the edit changed, and nothing else (`sharedEdits.js`). What
a frame measured on itself (its film base, its gray point, its dust) and what
was painted on it stays its own; a turn is a turn from where each frame stands.
"Whole scan" gives each photo its own scan, the way up it stands. Measuring the
orange mask again is about the open photo; a mask color somebody picked by hand
is for all of them.
All of it is one step of undo. A photo that was never opened takes the edit when
it gets its first recipe.

An export without a selection is an export of the roll, so with nothing chosen
every photo counts as taken (`item.selected`). A photo that is left out
(`item.leftOut`) stays in the list and is no part of the roll.

"Match the others" gives the chosen photos the look, or the crop, the open photo
already has, for edits made before anything was chosen.

## Commands

`studioCommands.js` lists what can be done, once. The finder, the keys
(`shortcuts.js`) and the tools for agents (`docs/page-tools.md`) read that list.
Of two commands with the same key, the first that can do something now has it:
that is how a tool borrows a key while it is out.
`?` opens the finder too: with nothing typed it lists what can be done now, with
the keys.

## State a script can read

Smoke tests and agents read state from attributes; words change and come in
three languages.

- `body`: `.studio-loaded`, `.studio-ready`, `data-studio-busy`,
  `data-studio-preparing`, `data-roll`, `data-tools`, `.studio-lighttable`
- a frame of the roll: `.file-list-item[data-recipe]` with `.active`, `.is-taken`,
  `.is-out`; `.file-list-name[data-index][data-preview-state]`; its marks
  `.file-list-badge.needs-review`, `.left-out`, `.film-stock`
- `#studioFrameNotice[data-status]`: how the crop came about (`preparing`,
  `detecting`, `pictures`, `crop`, `rotateOnly`, `manual`, `none`)
- `#dustStatus`, `#dustAiStatus`, `#focusRecoveryStatus`, `#flatFieldStatus`,
  `#labMatchStatus`, `#expiredDiagnosis`: `data-state`
- `#rollAnalysisStatus[data-matched]`: `11/12`, or empty; two rolls that were
  imported together, each matched to itself, count as one number
- a notice: `.toast-message`, its buttons `.toast-action[data-toast-action]`

`scripts/studio-page.mjs` has the helpers for pages, drawers and menus that must
be open before a control can be pressed.

## One sync for a burst of changes (#261)

`studioWorkspace.sync()` marks the chrome as stale and queues one microtask, so
the many calls of one commit (a slider, a step, a cached photo) become one flush.
A microtask runs before the next task: `inert` and `disabled` hold before a click
that is already waiting, which an animation frame would not guarantee. A caller
that reads the result in the same turn calls `flush()`.

Every write of a flush goes through `createDiffedWriter()` (`domWriter.js`),
which compares with the live DOM and writes only what differs. A flush with
nothing to change writes nothing. A text with a `{placeholder}` is therefore
written by the flush alone and never carries `data-studio` as well.

One `ResizeObserver` watches the print, the histogram and the curve, reads every
size first and writes afterwards. Nothing dispatches a synthetic `resize`. The
hidden loading overlay has its animation paused: WebKit wakes the main thread at
each step of an animation nobody sees.

`studioWorkspace.test.mjs` and `scripts/studio-sync-smoke.mjs`
(`--studio-sync-only`, `?debugCounters=1`) hold all of this in place.

## Browsers it has to run in

Chrome, Edge, Firefox and Safari, WebView2, WebKitGTK and the WKWebView of macOS
10.15 and iOS 17. The oldest of them is a WebKit of 2022: `:has()` and
`aspect-ratio` are fine, container queries, the Popover API and subgrid are not.
