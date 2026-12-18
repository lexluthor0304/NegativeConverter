# WebKitGTK memory pressure in the desktop build

This directory contains the build inputs of [wry 0.58.2](https://docs.rs/crate/wry/0.58.2/source/).
The [crates.io archive](https://static.crates.io/crates/wry/wry-0.58.2.crate) has SHA-256
`a9fadb3ce0a4ec6f7acddf364af8bbf14f5a1e532e5d5eed3b8141cdd3b3a774`.
Use the MIT licence option. The desktop bundle includes `licenses/wry-LICENSE-MIT.txt`.

Tauri creates its own WebKitGTK context. The application sets the default
before constructing any window in `src/memory_info.rs`. Every context must
read the same static setting. The path patch in `src-tauri/Cargo.toml`
applies on all hosts. On Linux we use the runtime's wry re-export so that
its context constructor and our setter cannot get separate copies.
See [memory budget](../../../docs/memory-budget.md#webkit-the-30-s-purge-and-the-idle-check).

## Reproducing the source

1. Verify the archive checksum. From its top directory take `src/`, `build.rs`,
   `README.md`, `MOBILE.md`, `LICENSE-APACHE`, `LICENSE-MIT`, `LICENSE.spdx`
   and `Cargo.toml.orig` as `Cargo.toml`. Add `"cfg(macos_12_unavailable)"`
   to `lints.rust.unexpected_cfgs.check-cfg` for the upstream condition.
2. Apply the source changes from the project's
   [context constructor](https://github.com/lexluthor0304/wry/commit/5202d044e2a61401aee873380dfaee4e00474c47)
   and [process default](https://github.com/lexluthor0304/wry/commit/547b9a08086e70ee831597d488a0b776dfe6d3e1).
   Only `src/lib.rs`, `src/web_context.rs` and `src/webkitgtk/web_context.rs`
   differ. In a checkout of that fork, produce the patch with
   `git diff 792d0359ba6501a4fc360ece17de2ae42329a47c 547b9a08086e70ee831597d488a0b776dfe6d3e1 -- src/`.
   Apply with `patch -p1` here. The checked-in sources already contain it.
3. On each Tauri upgrade check whether its context constructor now accepts
   pressure defaults. If it does, move the setting to that API and remove
   the local patch, the resource mapping and the corresponding pin check.
   Otherwise repeat the extraction against the new compatible version and
   review the diff before updating the Cargo lock. Keep the registry version.
4. From the repository root run `node scripts/check-pinned-versions.mjs`,
   `cargo tree --manifest-path src-tauri/Cargo.toml --locked -i wry`
   and `npm run test:rust -- --locked`. There must be a single local wry.
   Test startup on Linux too. The log should include
   `[memory] WebKitGTK memory-limit … MB of … MB` with the limit at half of RAM.
   Check the installed bundle for the licence.
