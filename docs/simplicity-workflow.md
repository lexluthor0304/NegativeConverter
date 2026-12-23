# Fewer steps (roadmap #181)

## HEIC / HEIF

Select or drop HEIC/HEIF just like a JPEG. Native browser decoding is attempted
first; a bundled libheif 1.23.7 worker is the fallback. It selects the primary
image, uses libheif container transforms, checks dimensions, and terminates the
worker after each decode or timeout to release its heap. No conversion service
or CDN is involved. Codec source/licence information is in `public/codecs/`.
The bundled HEIC fixture is a macOS-generated container from the repository's
negative sample, not a camera-original iPhone capture.

## Review queue

Uncertain framing, a guessed film type, a guessed white balance, contradictory edge
polarity and decode failures share one predicate (`conversionReview.js`). A mark on the
frame explains the reasons; “To check” above the roll shows those frames alone, without
changing what the edits go to, what is exported or the stored indices. “Mark as checked”,
in the frame's menu, acknowledges a frame; opening it does not. Explicit manual
corrections resolve their corresponding reasons, and a crop made by hand is never asked
about. A frame that differs from the rest of its roll is no question: there is nothing to
decide, and the Film page says how it was treated. Decode errors remain visible even if
the frame was acknowledged. Export informs but does not block. The mark survives recipes,
saved rolls and recovery.

## Relevant panels

`panelRelevance.js` decides which controls a photo has. Flat-field controls apply
to phone/camera sources, lab matching to colour negatives, paper to negatives,
merge tools to multiple photos, and edge tools to detected/enabled rebates; a black and
white photo has no colour controls but its toning. The darkroom's own tools (test strip,
dodge and burn, enlarger units, the AI model, the engine's internals) stay away until
**Show professional tools** in the menu's settings is on, or the finder (⌘K) opens one.
An effect that is in use stays visible, so the user can inspect or undo it. Unknown input
sources use neutral rules; RAW metadata and HEIC extensions provide source hints.

## Desktop folder watch

The desktop's first screen, then the menu, offers “Watch a folder…”. Choose the directory
using the native picker. A notice says that new photos are added from now on; if the folder
holds photos already, it says how many and has a button that adds them too (`existing` in
`import_folder.rs`). The active entry shows the directory name and Stop. New matching files
must have unchanged size and modification time for at least a second; hidden,
temporary, symlink and nested files are excluded. A file whose name and size
are already queued is not read again. Files are read through a session grant
in checked chunks and take the normal import path (#247): arrivals within a
second of each other are queued in one batch, in the order of their names, and
nothing is converted on arrival. The first arrival opens when no photo is open.
Three or more in one batch, such as the photos the folder already held, are a
roll like any other import.

The light-table lane gives a photo that comes alone its recipe and final tile
from one silent background decode, with no blocking overlay. That recipe is
the one 1703835's watch made (#229 review, R1-124): a full-resolution render of
the frame (stopping before the adjustments), so its automatic gray point and
expired-film measurement are the whole frame's, not the tile's, and it is not
marked automatic; exports use it as it is. A frame imported with the picker
keeps the lane's tile recipe.

What arrives in one watch is one roll, however slowly it comes
(`scheduleHotFolderRoll` in `cameraScanning.js`). Each match measures the whole
roll again, so it comes 2.5 s after the recipe that makes three photos or twice
as many as were matched the last time, and else 45 s after the last arrival or
when the watch is stopped. Photos somebody edited keep their edits and are no
part of it. The first match uses the 900 px samples the lane kept from its
decodes, later ones decode again. The review toast counts watch-folder frames
that have a recipe.

Stop or a new session revokes the grant. The watch never persists across app
launches. There is no web menu entry. Grant/stability/chunk tests run with
`npm run test:rust`; the browser reader's chunk and cancellation tests run with
`npm test`. macOS sandbox and other desktop-platform checks are listed in
`simplicity-validation.md` and `mas-release.md`.
