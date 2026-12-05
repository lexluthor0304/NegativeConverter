# Tethered capture

A camera on one USB cable: its live view in the live loupe, the shutter from
the app, and the RAW imported and converted as it arrives. No vendor SDK, no
Wi-Fi, nothing for the user to install.

## Where it works

Leica M11 series: measured. Every other Leica (vendor 0x1A98) is offered as beta
with the same dialect, untried: a body that answers OperationNotSupported to the
Leica session is reported as unsupported. Sony and Fujifilm cameras: beta, see
their section below.

| | State |
|---|---|
| macOS desktop app, Leica M11 (firmware 2.6.4) | measured on the camera, 2026-11-13 |
| The rest of the M11 series (M11-P, M11 Monochrom, M11-D) | offered: same dialect by Leica's own tether clients; not measured here |
| Other Leica bodies (SL3, Q3 …) | not offered until measured |
| Sony, Fujifilm | beta: dialects from libgphoto2 and libfuji, not measured (section below) |
| Nikon, Canon | not implemented; each needs its dialect measured on a body |
| Windows desktop app | beta for every camera: the transport (`tether/wpd.rs`) was written from Microsoft's documentation and has not been run on a camera (section below) |
| Linux, iPad | no transport yet (libusb, ImageCaptureCore on iPadOS) |
| Web | not possible: the operating system owns the camera's USB interface |

The feature ships for the Leica M11 series only, and says so wherever it is
offered. `Camera.supported` is a Leica (USB vendor `0x1A98`) that names itself
an M11 (`ptp::leica::supported_model`); every other camera answers
"unsupported" rather than being guessed at. The page offers the feature from the shell's `tether` capability
(`platform.js`), never from the user agent.

## Shape

```
page: live loupe ── tetherCamera.js ── invoke('tether_frame' | 'tether_capture' | …)
shell: tether/mod.rs   sessions, live view, capture, fetch       (per dialect)
       tether/ptp.rs   PTP containers and datasets, Leica dialect (no I/O, unit tested)
       tether/macos.rs ImageCaptureCore: find cameras, carry PTP transactions
       tether/wpd.rs   Windows Portable Devices: the same, through the MTP driver
```

- **Live view** is pulled: the page asks for a frame, the shell asks the
  camera, the JPEG goes back as raw bytes. Each frame is drawn onto a canvas
  whose `captureStream()` is the loupe's video, so the loupe converts a
  tethered camera exactly as it converts a webcam.
- **Photos** go to the active watch folder, written beside their final name
  and renamed, and are imported by the watch folder like any other arrival
  (`import_folder.rs`). The folder is the one the user picked, so this works
  in the App Store sandbox and the RAW files are the user's. When none was
  ever picked, the direct-download builds use `Pictures/Negative Converter`
  (`watch_default_import_folder`) instead of opening a picker: on Windows the
  picker shows the camera as a device, users chose its card, and that is no
  file-system folder (first Windows report, 2026-11-15). The App Store build
  still asks, with a caption saying the folder is on the computer.
- A capture is fetched on the camera's `ObjectAdded` event, whether the app or
  the camera's own shutter button released it.
- One transaction at a time (`Inner::busy`); a page reload releases the
  camera (`tether::release`).

ImageCaptureCore hands cameras only to an app bundle with an identifier: a
bare executable (`tauri dev`, a command-line tool) sees none. Test with
`npx tauri build --debug --bundles app`. In the App Store sandbox it lists no
camera without `com.apple.security.device.usb` (`Entitlements.mas.plist`):
measured with a sandboxed build, with and without the entitlement. Listing
and opening a camera asks the user for nothing.

The system lists the card's files before it reports the session open, and
shares the camera with whatever else attached to it (Google Drive and Preview
did on the test Mac): 17 s for 748 files. `macos::open` waits a minute.

The listing also holds back every PTP command, even when the session itself
opens at once: with `ptpcamerad` freshly started on the same camera, each
command went unanswered for 66 to 100 s and then took 0.1 s (2026-11-14). A
connection made in that window used to fail at the 5 s command timeout, which
is what "often cannot connect" was after plugging in or waking the camera. So
the first command of a connection waits three minutes (`FIRST_ANSWER`), and
after four seconds the scan screen says the computer is reading the card. To see it
again without touching the cable: `kill -9 $(pgrep -x ptpcamerad)`.

## The scan screen

The live loupe in its scan mode (`openScan`, `data-mode="scan"`):

- **Entries.** The welcome screen and the menu always offer it where the
  shell has the `tether` capability, with "Leica M11 only for now"; the header
  button shows while a supported camera is plugged in (`tether-cameras`).
- **Phases** (`setScanPhase`): `waiting` (no camera: the steps to connect one,
  and it starts by itself when one is plugged in), `connecting`, `live`,
  `failed` (the reason and Try again).
- **The rail** holds this sitting's photos, the newest first and largest; a
  shot on its way is a placeholder until its import. A photo opens in the
  editor on a click and is discarded (Trash) with its ×. The folder the
  photos go to is named there and can be changed, which reconnects.
- Space releases the shutter. A transfer that fails says the photo is still
  on the card (`tether-error`).

**Film** (2026-12-03, camera and phone scans): Auto, colour negative, B&W
negative, colour slide or B&W slide, remembered on the device
(`nc.loupe.scanFilm`). With a film chosen the live view converts as that film
(`loupeRecipe`: the open photo's recipe only where it is of the same film,
otherwise the defaults measured on the frame, film base included) and every
shot of the sitting gets it as its `filmTypeOverride` (`applyScanFilm`), so
it converts as that film at once and the import's own typing leaves it. Auto
is the behaviour before the choice existed.

**Focus peaking** (same date, the plain loupe too): `focusPeaking.js` marks
the pixels whose luminance step is more than 0.4 of the frame's own tonal
range (1st to 99th percentile; a negative is a low-contrast picture) and
paints them red over the converted view. It is measured on the camera's
picture before the conversion, at up to 1280 px where the feed is larger
than the 640 px converted view. The threshold was set on the repository's
negative fixtures (3.7 % of the picture lit in focus, half of that blurred by
1.5 px, a fifteenth by 3 px); it has not been tuned on a camera's live view.
The raw view shows no peaking: nothing is grabbed there.

## PTP in two lines

A transaction is a command container (length, type 1, code, transaction id,
up to five u32 parameters), an optional data phase, and a response container
(type 3, a response code). Events are type 4. Little-endian throughout.

## Leica dialect

Until its Leica session is open the M11 advertises 28 standard operations and
no way to see through the lens. Opening the session raises that to 59.

| Step | Operation | Parameters / data |
|---|---|---|
| Open the Leica session | `0x9005` | `0xFF55`; anything else is answered GeneralError (`0x2002`) |
| Tethered shooting on / off | `0x1016` SetDevicePropValue, property `0xD018` | u32 `1` / `0` |
| Start live view | `0x901C` | `0`; answered DeviceBusy (`0x2019`) for about a second after the session opens: ask again |
| Enable the stream | `0x1016`, property `0x5021` | u32 `0x00020001`; takes only once the camera's live view runs: write, read back, repeat |
| Keep the session active | `0x901D` | none; every couple of seconds during live view |
| One live view frame | `0x9025` | none; NoStreamEnabled (`0x2022`) until the stream is on |
| Stop live view | `0x901C`, then property `0x5021` = `0` | `1` |
| Release the shutter | `0x100E` InitiateCapture | `0, 0` |
| Before fetching a capture | `0x9007` | none |
| Fetch | `0x1008` GetObjectInfo, `0x101B` GetPartialObject in pieces of 2 MiB | the handle from `ObjectAdded` (`0x4002`); handle, offset, most bytes wanted |

A live view frame is a header and a JPEG. The header's length is the u32 at
byte 16 (2016 on the M11); byte patterns that look like a JPEG start occur
inside the header, so the JPEG must not be searched for.

Sending `0x9025` without the Leica session made the camera drop off USB and
stop answering until it was power-cycled. The order above is fixed in
`tether/mod.rs` for that reason.

### Measured on the M11 (USB 2, 480 Mb/s)

| | |
|---|---|
| Live view | 1536×1024 MJPEG, about 74 KB a frame, 11–20 ms per request: about 75 requests a second answered, each with different bytes; the scan screen presents 57 converted frames a second (2026-11-14) |
| Shutter command → `ObjectAdded` | 2.3 s |
| First 512 KiB of the DNG (GetPartialObject `0x101B`) | 2.6 s after the command |
| Whole 67.9 MB DNG | 2.1 s to transfer (33 MB/s), 4.7 s after the command |

### The live view through a shot (2026-12-04)

A camera answers one command at a time, so a photo fetched in one GetObject
froze the live view for the whole transfer on top of the exposure. `fetch`
now leaves the camera alone for 1.2 s after `ObjectAdded` while the live view
runs (`SETTLE`: the body has the file ready about then, and a piece asked for
earlier is simply answered late, with nothing else answered meanwhile), then
asks for 2 MiB pieces and lets go of the camera after each, so a frame request
goes in between. A body that lists GetPartialObject and refuses the first
piece gets the one GetObject as before; Sony and Fujifilm are unchanged.

Measured on the M11 with the self-test (41 MB and 28 MB DNGs), times from the
shutter command:

| | |
|---|---|
| No frame (the exposure) | 0.03 s to 1.2 s, as before: the camera's own |
| `ObjectAdded` | 1.2–1.3 s |
| First piece asked at once | answered 1.2 s later, nothing else in between |
| First piece asked after 1.5 s of live view | answered in 0.16 s |
| 2 MiB pieces, a frame after each | 0.10 s a piece: 10 frames a second, 20 MB/s |
| 4 MiB pieces | 0.16 s a piece: 6 frames a second, 25 MB/s |

So the photo lands about a second later than in one piece (33 MB/s), and the
view moves again from 1.2 s on instead of after the transfer. The final pair
(1.2 s wait with 2 MiB pieces) was not run together on the camera: the wait
was measured with 4 MiB pieces and the 2 MiB pieces without the wait.

On the page, importing a 60 MP DNG while the scan view runs stalls the display
only when the first shot of a sitting opens in the editor behind it (one
`drawImage` of the full frame; headless Chrome with a fake camera, 0.2–0.8 s);
later shots caused no stall over 50 ms.

### Where the facts come from

The camera's own answers (`scripts/tether/camera-probe.swift`), the operation
names in the M11 firmware's debug strings, libgphoto2's `ptp.h` (operation
codes read from Leica's Lightroom tether plug-in), and the command table of
Lightroom Classic's built-in Leica tether for the parameters and their order.
Only protocol facts were taken: codes, parameters, order. Leica does not
document them, so a firmware update can change them.

## Sony and Fujifilm dialects (beta, not measured)

Every Sony camera (vendor 0x054C) and every Fujifilm camera (vendor 0x04CB) is
offered, since each brand shares one protocol across its bodies; what a body
cannot do it says at connection. They are driven from published protocol notes: libgphoto2
(`camlibs/ptp2/library.c`, `ptp.c`, `ptp-pack.c`) and, for Fujifilm, libfuji.
**Nothing below was run on a camera by this app** (shipped 2026-11-14 at the
owner's request, labelled Beta in the UI, `Dialect::measured`). The first
session with a real body should expect to correct it.

Sony, camera set to *PC Remote* (otherwise `sony-pc-remote`):
- Connect: `0x9201` with 1, then 2; `0x9202(0x12C, 1)` lists properties and
  controls; `0x9201` with 3; property `0xD25A` = 1 through `0x9205`.
- Live view: GetObject `0xFFFFC002`; the payload starts with the JPEG's offset
  and size. AccessDenied or InvalidObjectHandle means "ask again".
- Shutter: controls `0xD2C1` then `0xD2C2` = 2 through `0x9207`, held until
  `0xD213` reports focus (a second at most), then both = 1.
- The file: property `0xD215` in the `0x9209` blob reaches 0x8000 or more;
  GetObjectInfo and GetObject on `0xFFFFC001`. *Still image save destination*
  must include the PC.

Fujifilm, camera set to *USB tether shooting auto* (otherwise
`fuji-tether-mode`: property `0xD16E` is not 5, or no InitiateCapture):
- Live view: InitiateOpenCapture(0, 0); each frame is GetObjectInfo, GetObject
  and DeleteObject on the pseudo object `0x80000001`; TerminateOpenCapture with
  the transaction of the InitiateOpenCapture ends it. A capture ends it too and
  the next frame request starts it again.
- Shutter: `0xD207` = 2, `0xD208` = 0x0200 + InitiateCapture, wait while
  `0xD209` is 1 (3 is "no focus": `0xD208` = 4 + InitiateCapture cancels),
  `0xD208` = 0x0304 + InitiateCapture, `0xD207` = 1.
- The file: GetObjectHandles(0xFFFFFFFF, 0, 0) lists what waits in the camera.
  The handles present at connection are remembered and never fetched, so a
  body that turns out to list its card does not copy the card.

Both: no event announces a file, so the camera is asked once a second while
the live view runs and every 0.4 s for 40 s after a shutter press. Exposure
settings are not offered (each vendor encodes them its own way). The only
DeleteObject sent is the Fujifilm live view frame; no photo is deleted.

Wireless was looked at and not built: Sony's PC Remote over Wi-Fi sits behind
its access authentication, and Fujifilm's wireless tether has the camera call
a server on the computer (port 51560 in libfuji) before the same commands run
over TCP. Neither can be written responsibly without the cameras at hand.

## Windows

`tether/wpd.rs`, beta for every camera (`tether::beta`): it compiles and its
helpers are tested, but no camera has been driven through it. The page says
so (`scanEntryNoteWindows`, `scanSupportedWindows`).

Windows binds its own MTP driver to a camera in PTP mode, and Windows
Portable Devices passes any operation through it, vendor operations included:
`WPD_COMMAND_MTP_EXT_EXECUTE_COMMAND_WITHOUT_DATA_PHASE`, `…_WITH_DATA_TO_READ`
followed by `READ_DATA` in pieces, `…_WITH_DATA_TO_WRITE` followed by
`WRITE_DATA`, and `END_DATA_TRANSFER`, whose results carry the camera's
response. Nothing is installed and no driver is replaced (libusb would need
WinUSB bound to the camera, which takes it away from Explorer). What differs
from the Mac:

- The driver has to be told before the command goes out whether the camera
  answers with data. `ptp::wpd::sends_data` classifies every operation the
  session sends; one it does not know is refused, never guessed at. A new
  operation needs a line there (the test lists them).
- The driver owns the session and numbers the transactions. Fujifilm's
  TerminateOpenCapture wants the transaction of its InitiateOpenCapture, which
  this app cannot know on Windows; the number it sends is its own count. The
  capture sequence ends the live view anyway.
- A new object arrives as the driver's `WPD_EVENT_OBJECT_ADDED` with the
  driver's object id, `o` followed by the PTP handle in hexadecimal
  (`ptp::wpd::object_handle`). This is how a Leica's photo is found; if a
  driver names objects differently the photo stays on the card and nothing is
  imported. Sony and Fujifilm are asked for their files and do not depend on it.
- Cameras are found by reading the device list every three seconds while none
  is open (portable devices are also phones and card readers: only USB
  devices of the three vendors are listed). The id is the device path.
- COM objects stay on one thread (`tether-wpd`). A command the camera never
  answers is given up on by the caller but still occupies that thread until
  the driver's own timeout.
- A discarded shot goes to the Recycle Bin (`SHFileOperationW`).

The Windows target can be type-checked on a Mac: `rustup target add
x86_64-pc-windows-msvc`, a stand-in `llvm-rc` on `PATH` that creates the file
named after `/fo` (nothing links during a check), then
`cargo check --target x86_64-pc-windows-msvc --no-default-features`.

First things to look at when a Windows user reports a camera: whether it is
listed at all (its USB mode), the response code in the error text, and for a
Leica whether the photo arrives after the shutter.

## The probe

`scripts/tether/camera-probe.swift` is the research tool these numbers came
from. It must run from an app bundle:

```bash
swiftc -O scripts/tether/camera-probe.swift -o CameraProbe.app/Contents/MacOS/camera-probe
# with an Info.plist naming CFBundleIdentifier and CFBundleExecutable, then
open -W -n CameraProbe.app --stdout probe.out --args <output dir> <seconds> [liveview|capture]
```

With no mode it lists the cameras and their DeviceInfo and logs events while
you press the shutter; `liveview` and `capture` run the Leica sequences above.

## Not done yet

- A preview from the first 512 KiB of the DNG while the rest transfers.
- Leaving tethered shooting on app quit (the page-reload path releases the
  camera; a quit relies on the camera resetting when the session drops).
- Windows measured on a camera (it is beta until then); Linux (libusb; gvfs
  must let go of the camera), iPadOS.
- Sony and Fujifilm measured on real bodies (their dialects are beta), then
  Nikon and Canon; exposure settings for Sony and Fujifilm; wireless.
