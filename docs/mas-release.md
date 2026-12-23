# Mac App Store auto-release

Every push to `main` runs `.github/workflows/desktop-release.yml`. After the
GitHub Release + R2 sync succeed, the `mas-appstore` job calls the shared lane
`.github/workflows/mas-publish.yml`, which builds the sandboxed Mac App Store
package (`scripts/build-mas.sh`), uploads it with fastlane
(`fastlane/Fastfile`, lane `mac mas_upload`), submits it for review, and lets
it release automatically once Apple approves. If any required secret is
missing the job skips with a notice instead of failing.

## One version in flight: deferral and catch-up

App Store Connect allows one macOS version in flight. While the previous
release is still *Waiting for Review*, *In Review* or pending release, a new
version cannot be created, and fastlane deliver dies on "You cannot create a
new version of the App in the current state" (it hit v1.0.3x on 2026-10-09
and v1.0.45 on 2026-10-27; `reject_if_possible` cannot cancel a review that
Apple has started, and removing a waiting version from the queue would only
send the app to the back of it).

The lane therefore asks first. `.github/scripts/asc_mas_state.mjs` reads the
app's macOS versions through the App Store Connect API
(`scripts/asc-api.mjs`, the same ES256 JWT client as the iOS lane) and
decides:

| decision | meaning | lane |
| --- | --- | --- |
| `publish` | no version is in flight, or the release's own version is editable (`PREPARE_FOR_SUBMISSION`, rejected states) | build, upload, submit |
| `blocked` | another version is `WAITING_FOR_REVIEW`, `IN_REVIEW`, `PENDING_*`, `PROCESSING_*` … | warning "deferred", job ends green |
| `done` | the release's version is already there and not editable | notice, nothing to do |

`.github/workflows/mas-catchup.yml` runs every two hours (and on
`workflow_dispatch`): it takes the latest `v*` tag, asks the same question and,
on `publish`, calls `mas-publish.yml` for that tag. A release deferred behind a
review thus reaches the Mac App Store once Apple is done; releases that were
superseded in the meantime are skipped on purpose (users get the latest). The
two callers share the `mas-publish` concurrency group, so a catch-up never
builds beside a release. On a pull request that touches the lane the catch-up
workflow runs its check only and reports what it would do.

The iOS lane takes the same decision for the `IOS` platform through this
script's `decideStorePublish` (`.github/scripts/prepare_ios_release.mjs`;
`docs/ios-release.md`); its scheduled run is the iOS catch-up.

Build numbers stay unique: the state script also lists the builds already
uploaded for the version, and `set_mas_bundle_version.mjs` takes the larger of
the attempt formula below and the next free number, so a catch-up after a
failed submission never re-uses a `CFBundleVersion`.

The web app on Vercel deploys on every merge regardless; this pipeline only
concerns the packaged desktop app.

The App Store package is built with `--no-default-features`, which drops the
`updater` cargo feature: the in-app updater of the direct-download builds
(`docs/desktop-updater.md`) is not allowed in App Store apps, and `build.rs`
leaves the `updater` capability out of the ACL for that build.

## Third-party notices (LibRaw, CDDL-1.0)

The App Store package contains LibRaw (CDDL-1.0), musl's math functions and
the LLVM OpenMP runtime, statically linked, because `build_libraw.rs` is not
a cargo feature (`docs/native-raw-decode.md`, "Licences"). Their notices ship
inside the app as `Contents/Resources/licenses/raw-decoder-notices.txt`
(`bundle.resources`, which `tauri.appstore.conf.json` must not override;
`scripts/check-tauri-config.mjs` checks both), and the Studio menu's
Third-party notices entry opens them. The App Store distributes the app under
Apple's licence agreement, so CDDL §3.5 also asks that any terms differing
from the CDDL be made clear as NEO ANALOG LABO K.K.'s alone, not LibRaw's
developers': the notices file says so. The App Store description is edited
in App Store Connect, not by this pipeline (fastlane uploads only "What's
New" and the screenshots); it should name LibRaw and the CDDL-1.0, say where
LibRaw's source is (https://github.com/LibRaw/LibRaw) and carry the same
§3.5 statement.

## Required GitHub secrets

| Secret | Content |
| --- | --- |
| `ASC_API_KEY_ID` | App Store Connect API key ID |
| `ASC_API_ISSUER_ID` | App Store Connect issuer ID |
| `ASC_API_KEY_P8` | **base64** of the `AuthKey_*.p8` file |
| `MAS_CERT_DIST_P12` | **base64** of the `Apple Distribution: NEO ANALOG LABO K.K.` identity (.p12 with private key) |
| `MAS_CERT_INSTALLER_P12` | **base64** of the `3rd Party Mac Developer Installer: NEO ANALOG LABO K.K.` identity (.p12 with private key) |
| `MAS_CERT_PASSWORD` | export password shared by both .p12 files |
| `MAS_PROVISION_PROFILE` | **base64** of `embedded.provisionprofile` (Mac App Store provisioning profile) |

Create the API key in App Store Connect → Users and Access → Integrations →
App Store Connect API → Team Keys → Generate (role: App Manager). Export the
two identities from Keychain Access → My Certificates (use one password for
both). The provisioning profile is the same file as the local, gitignored
`src-tauri/embedded.provisionprofile`.

## Versioning

- The `prepare` job computes the release version by bumping the patch against
  existing `v*` tags; `set_tauri_version.mjs` writes it into
  `tauri.conf.json` / `Cargo.toml` as usual.
- `set_mas_bundle_version.mjs` sets `CFBundleVersion` to
  `major*100000000 + minor*100000 + patch*100 + (run_attempt - 1)`
  (e.g. `1.0.13` → `100001300`). Mac App Store build numbers must increase
  across **all** uploads, and the attempt digit lets a re-run re-upload the
  same version after a failed submission. Three digits for patch keep
  `1.0.100` below `1.1.0`; the script fails loudly if minor/patch exceed 999.
- "What's New" lists the app changes since the version Mac App Store
  customers have: the newest version already submitted on App Store Connect
  (`store_version` from `asc_mas_state.mjs`, tag `v<version>`; the previous
  `v*` tag when there is none), so a release that waited for Apple's review
  still names the releases it replaces. `.github/scripts/store_changes.mjs`
  writes it with the iOS lane's rules (`docs/ios-release.md`, "What's New"):
  never docs, CI or test changes, a commit's own `Whats-New:` lines first, at
  most 3500 characters, "Bug fixes and improvements." when nothing is news;
  en-US only, the store's one locale.
- A merge whose message carried the wrong lines (a squash that collected
  every step of its branch) is corrected afterwards in
  `.github/scripts/store_changes.rewrites.mjs`: the lines listed there for
  the commit's full hash go out instead, in both stores. The Mac lane builds
  a tag, so its notes step takes the generator and that table from
  `origin/main`. Changing `mas-publish.yml` is a push that would cut a
  desktop release of the same app: merge such a change with `[skip ci]` in
  the squash subject.

## ストア画像

`fastlane/screenshots/en-US/` の 4 枚を新しい編集可能バージョンへアップロードし、
古いスクリーンショットを置き換える。公開済みバージョンの画像は Apple の承認まで変わらない。
アップロード前に `node scripts/check-appstore-screenshots.mjs` で全 4 枚の存在、
2880×1800、RGB・透過なし、デコード可否を検証する。失敗時は提出を中止する。

画像は `negative2positive/test-fixtures/roll/` の 12 枚（`scripts/print-model/demo_roll.py`
が CC0 の写真を仮想フィルムに露光して作る。出典は `docs/print-model.md`）を実際のアプリで
開いて撮影する。`01-print`（1 枚の仕上げ）、`02-whole-roll`（ロール全体）、
`03-film-border`（フィルム枠）、`04-start`（最初の画面）の 4 枚。
再撮影: `node scripts/appstore-screenshots.mjs [フォルダー]`。既定の出力先は
`output/appstore/en-US/`。大きいスキャンで撮る場合は `NC_ROLL=<フォルダー>` を付ける。
実画面を目視確認し、確認済み PNG だけを上記リリース用ディレクトリへコピーする。
ウェブサイトの画像は `node scripts/site-images.mjs` が同じロールから撮る。
既存ストアのロケール en-US に合わせる。中国語・日本語 UI 自体は引き続き使用可能。

仕様: https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/

## Renewals

- Signing certificates expire **2027-08-04**; the provisioning profile
  expires annually. Re-export/download and update the secrets, and refresh
  the local `src-tauri/embedded.provisionprofile` too.
- The WWDR G3 intermediate is fetched from apple.com during the job; if Apple
  rotates the issuing CA for renewed certificates, update that URL in the
  `Import signing assets` step.

## TestFlight

Every uploaded build automatically becomes available to **internal** TestFlight
testers (no extra CI work): create an internal group once in App Store Connect
→ TestFlight and add yourself. Internal builds need no beta review, so this is
the fastest way to run the latest merge on a Mac.

## Manual fallback

`npm run tauri:build:mas` still produces the signed .pkg locally, uploadable
with Transporter.app — nothing in the pipeline removes the manual path.

## Folder-watch validation (#190)

The new import watcher obtains its directory from an `rfd` native open panel,
keeps a session-only directory grant and rejects reads outside it. No bookmark
is persisted and no additional broad filesystem capability is requested.
Rust scope/stability tests pass, but they do not establish App Sandbox access.
Before releasing this feature in MAS, run `scripts/build-mas.sh`, choose a
folder in the sandboxed app, copy three scans into it, verify conversion, then
Stop/new session and verify imports cease. Also verify access remains valid
for the watch lifetime. This sandboxed manual check has not been performed in
the issue #181 local-preview work.
