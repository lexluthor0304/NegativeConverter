# Desktop in-app updates

The direct-download desktop builds (Windows NSIS/MSI, Linux AppImage/deb/rpm,
macOS DMG) update themselves through `tauri-plugin-updater`. Every merge to
`main` that goes through `.github/workflows/desktop-release.yml` signs the
installers, uploads them to R2 and refreshes
`negative-converter/release/updater.json`; installed apps pick the new version
up from there. Nobody has to re-download anything by hand.

The Mac App Store build is excluded: App Store apps must not replace
themselves, so `scripts/build-mas.sh` compiles with `--no-default-features`
(drops the `updater` cargo feature) and `build.rs` then leaves the `updater`
capability out of the ACL.

## Flow inside the app

1. `main.js` fetches `latest.json` and shows the update banner when it lists
   a newer version than the running one (`get_app_version`). When it checks
   is decided in `src/app/desktopUpdateSchedule.js` (unit-tested in
   `desktopUpdateSchedule.test.mjs`):
   - on every start of the app, in the background after the page is up, so
     a restart always sees the latest release and start-up never waits on
     the network;
   - while the app stays open, again once the last successful check is 6 h
     old, looked at every 15 min and whenever the window becomes visible or
     gets focus again (after a night away the first look checks at once);
   - after a failed check (offline, bucket unreachable) again after 30 min.
     Automatic checks fail quietly: a console line, nothing on screen.
   Nothing about checks is stored between starts (the old 24 h throttle key
   `nc_desktop_update_last_check_ts` is no longer read).
2. "Later" hides the banner and snoozes that version for 24 h, across
   restarts (`nc_desktop_update_dismissed`, `{ version, at }`): automatic
   checks keep it hidden, a newer version shows at once, and after a day the
   banner comes back.
3. The Studio menu (Help & settings) has **Check for updates** under the
   guide and notices links. It checks at once and always answers: the banner
   when there is a newer version (also a snoozed one), "You're up to date
   (version x)" otherwise, and a plain message when the check fails. The
   entry and every check exist only where the shell reports the `updater`
   capability (`hasPlatformCapability('updater')`): the Mac App Store and
   iOS builds and the web show neither (`docs/ios-p1-platform.md`).
4. On start the webview asks the backend `get_desktop_update_capability`. When
   the build can replace itself the banner button reads "Download and
   install"; otherwise (App Store build, unpackaged binary, a previous in-app
   failure) it opens the download page as before.
5. "Download and install" calls `updater.check()`, then
   `downloadAndInstall()` with progress in the banner, then relaunches. On
   Windows the plugin hands over to the installer (`installMode: passive`) and
   exits by itself. deb/rpm installs go through `pkexec`, so a password prompt
   appears. If `updater.json` has no signed entry for the running build, or
   the download fails, the app falls back to the download page.

## Where the manifests live

The release workflows upload `latest.json` and `updater.json` to
`https://download.neoanaloglab.com/negative-converter/release/` (the R2
bucket's public origin, which answers with `Access-Control-Allow-Origin: *`)
and nowhere else. `main.js`'s check and `download.html` read
`latest.json` there and `plugins.updater.endpoints` names `updater.json`
there; `scripts/check-updater-manifest.mjs` fails when `main.js`,
`tauri.conf.json` or the page (`src/app/downloadCandidates.js`) names
another URL. The site has no copy, so there is no fallback: when the bucket
cannot be reached, the check gives up quietly and runs again half an hour
later (or at the next start, or from the menu), and the download page shows its Mac App Store and GitHub Releases
links.

`download.html` builds every download link on the base it read
`latest.json` from and shows the SHA-256 values that manifest gives. To try
the page against another bucket, open it on a loopback host (`localhost`,
`127.0.0.1`, `[::1]`) or a Vercel preview (`*.vercel.app`) with
`?r2_base=<base>` (or `?r2Base=`, http(s) only): it reads that base first,
then the release bucket. The site ignores the parameter, so a crafted link
cannot show another origin's installers and hashes on the official domain.

## Manifest keys

`.github/scripts/r2_sync_release.py` derives `updater.json` from the release
assets that have a `.sig` next to them (`scripts/check-updater-manifest.mjs`
covers it):

| Key | Asset |
| --- | --- |
| `windows-x86_64-nsis`, `windows-x86_64` | `*_x64-setup.exe` |
| `windows-x86_64-msi` | `*_x64_en-US.msi` |
| `linux-x86_64-appimage`, `linux-x86_64` | `*_amd64.AppImage` |
| `linux-x86_64-deb` / `linux-x86_64-rpm` | `.deb` / `.rpm` (only when the bundler signed them) |
| `linux-x86_64-glibc235` | `*_legacy-glibc235.AppImage` |
| `darwin-aarch64-app`, `darwin-aarch64` | `*_aarch64.app.tar.gz` |

The plugin looks up `<os>-<arch>-<installer>` first and `<os>-<arch>` second.
The legacy AppImage is compiled with `NC_UPDATER_TARGET=linux-x86_64-glibc235`
(read by `option_env!` in `src-tauri/src/lib.rs`), so it looks up exactly that
key and never replaces itself with the standard AppImage, which would not
start on the older distributions it exists for.

## Signing

The app bundle inside each macOS DMG and updater `.app.tar.gz` is signed by
Tauri **before packaging**. Without an Apple certificate, the build sets
`APPLE_SIGNING_IDENTITY=-`, Tauri's ad-hoc identity. Signing the loose `.app`
after `tauri build` cannot change an already-created DMG or updater archive;
it also cannot be repaired by changing the archive after its updater signature
has been generated.

`scripts/verify-macos-artifacts.py` mounts each DMG read-only and extracts each
updater archive, requires the bundle's `CodeResources` seal, and runs
`codesign --verify --deep --strict`. The fallback route also requires
`Signature=adhoc`, the app's bundle identifier and a bound `Info.plist`;
the linker's executable-only ad-hoc signature is insufficient. Verification
runs before uploading release artifacts. macOS CI also checks its real DMG
and regression fixtures for both formats, including signing after packaging
and tampered resources.

Ad-hoc signing is distinct from Apple notarization and may still require the
user to allow the app in Privacy & Security. See
[Tauri's signing instructions](https://v2.tauri.app/distribute/sign/macos/#ad-hoc-signing).
The Mac App Store keeps its separate certificate-signing process.

Separately, updater artifacts are signed with a minisign key pair generated by
`tauri signer generate`. The public key lives in `src-tauri/tauri.conf.json`
(`plugins.updater.pubkey`); the app refuses any download whose signature does
not match it.

| Secret | Content |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | contents of the private key file |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | its password |

The release workflow fails early when the private key secret is missing, and
the R2 step refuses to publish an `updater.json` without platforms. Only the
release workflow passes `--config src-tauri/tauri.release.conf.json`
(`createUpdaterArtifacts`), so pull-request and local builds need no key.

Keep an offline backup of the private key: a new key pair would leave every
installed copy unable to verify further updates, and users would have to
download the app once more by hand. Rotating it deliberately means shipping
one release that still carries the old public key, then switching.

## Local check

Build twice with a test manifest served from localhost, install the older
build somewhere writable, click the banner button, and confirm the bundle's
version afterwards:

```bash
# the CLI reads the key contents (TAURI_SIGNING_PRIVATE_KEY_PATH is not enough)
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/negative-converter.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(cat ~/.tauri/negative-converter.key.password)"
# override version + endpoint via --config (dangerousInsecureTransportProtocol for http://127.0.0.1)
npm run tauri:build -- --bundles app --config src-tauri/tauri.release.conf.json --config /tmp/updater-test.json
```

Give the test builds their own `identifier` in that override: a "Later"
pressed during the test is kept in the app's WebKit storage for a day, and a
separate identifier keeps the real app's data untouched. Every start checks,
and the menu's Check for updates checks on demand.
`r2_sync_release.py --dry-run --source-dir <dir> --manifest-dir <serve dir>`
writes the test `updater.json` (the dir needs at least one installer file).
Verified on macOS on 2026-09-09: 0.0.1 → banner → button → 0.0.2 relaunched.
