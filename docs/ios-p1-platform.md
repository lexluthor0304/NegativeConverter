# iOS P1 platform and editor integration (#298)

This continues the P0/Tauri 2.12 work on the v1.0.42 baseline (`a59414a3`).
The shared Studio now asks the native shell for its OS and capabilities.
Native export, memory reporting and RAW decode still use the common Tauri
bridge; folder watching and in-app updates require separate capabilities.
The browser's `?shell=mobile` layout preview cannot override a real shell.
A failed/invalid platform query leaves desktop-only features disabled, with
no touchscreen or user-agent heuristic. Store builds do not fetch desktop
update manifests. Feedback preserves `ios`/`android` as its source.

## Mobile editor

The mobile shell is the same Studio as everywhere (`docs/studio.md`).
It hides the desktop folder picker, watch-folder controls, update banner and
marketing bar. Phone scan is offered since 2026-11-14 (the app declares
`NSCameraUsageDescription`); its camera feed was checked in Chrome's phone
emulation only, not yet on an iPhone or iPad. Feedback, privacy and help remain reachable through the menu.
What can be pressed keeps to the safe area around the notch and the home
indicator, while the grounds under it (the bar, the roll, the gray card) run on
to the edge of the glass, in the browser too (`workspace.css`, "Main areas").
Primary controls have 44 px touch targets; text/number fields use 16 px to avoid focus zoom.
On compact windows the Photos button expands the filmstrip on demand; short
landscape windows have it on the left and the controls on the right. The photo-processing algorithms
and desktop layout are shared with the existing app.

`npm run test:smoke -- --mobile-shell-only` exercises import/conversion and
real touch input on the editor tabs, help/export menus and compact filmstrip
at 375x667, 667x375, 390x844, 844x390, 820x1180, 1180x820 and 540x900, for English,
Chinese and Japanese, including simulated notch/home-indicator insets.
Screenshots are written
to `output/mobile-shell/`. This is Chromium layout coverage, not iOS/device
acceptance, Photos/Files picker coverage or a native export test.

## Permissions and recovery

The iOS config selects both `default` and `mobile`. Merely collecting a
capability in `build.rs` is insufficient when the config explicitly selects
capabilities. The mobile opener allows HTTPS URLs through the system browser;
no filesystem-opening permission or updater permission is granted. Desktop
updater capabilities are restricted to their own targets.

On iOS, repeated WebContent terminations are coalesced into one pending
load with delays of 0.5, 1, 2, 4, 10 and at most 30 seconds; a minute without
a termination resets the delay. Native resources owned by the dead page are
released immediately. The macOS app recovers the same way since a reload loop
was measured there too, and on both the page is loaded as a new navigation,
not with `reload()` (`docs/hidden-window-jobs.md`). This addresses the
P0 reload storm; persistent source-file recovery remains a separate P2 item.

## Build verification

The independent `iOS CI` workflow builds unsigned device and simulator apps,
including native Swift/plugin linkage. It uses Xcode 27.2 (the iOS 27 SDK, which App Store uploads need from April 2027) on GitHub's `xcode-27` runner, Rust
1.95.0, Node 24 and the committed dependency locks. It does not use signing
credentials, register devices, upload TestFlight builds or publish a release.
The same workflow runs `npm run test:smoke -- --studio-shell-only` independently
for early feedback on the shared desktop/browser Studio. The regular Desktop
CI still runs the full image-processing suite and four desktop builds.

References: [Tauri capabilities](https://v2.tauri.app/security/capabilities/),
[Tauri opener](https://v2.tauri.app/plugin/opener/), and
[GitHub runner toolchains](https://github.com/actions/runner-images/blob/main/images/macos/xcode-27-arm64-Readme.md).

Local validation on 2026-10-19: 82 Rust unit tests passed; both
`aarch64-apple-ios` and `aarch64-apple-ios-sim` passed `cargo check --locked
--offline --no-default-features`. Web build passed. The full JS run passed
379 of 380 files; its only failure was the feedback endpoint check still
matching the renamed `isTauriDesktop()` function. After updating that check
to `isTauriRuntime()`, it passed independently. Local Chrome smoke could
not start: Chrome exited with SIGABRT before loading the app. The computer-use
browser also could not load its request-header policy. Native install/launch
and the new opener/reload behavior have not been revalidated on a device.

## Remaining roadmap work

- P2: Photos/Files native import, persistent source copies and atomic edit
  checkpoints, Files/share/Photos export with cancellation and success semantics.
- Lifecycle: whole-app and WebContent recovery, background pause/resume,
  cancellation and durable export reconciliation.
- iPhone/iPad native acceptance, including 4/6 GB devices, split view,
  external keyboards and VoiceOver; RAW/16-bit quality and memory matrix.
- Store record/universal-purchase decision before any TestFlight upload,
  independent iOS build numbers, privacy metadata, screenshots, review and
  installation from the public App Store on both device families.

P0/P1 development is not an iPhone/iPad App Store release.
