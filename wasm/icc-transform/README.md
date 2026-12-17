# Local colour transforms

Run `sh scripts/build-icc-transform-wasm.sh` from the repository root with
rustup installed. The pinned build of [moxcms](https://github.com/awxkee/moxcms)
0.9.3 produces 267142 bytes with SHA-256
`51819d698f135d50357e910ff2fcaf1b6cd5e005c6d9df37a51dc709ab22285a`.
Update the notices in `negative2positive/public/licenses` when changing dependencies.

The decoder hands a tagged greyscale or RGB scan to the local colour engine
before it reaches the editor. The engine uses relative colorimetric intent,
16-bit samples and a 16384-pixel scratch block. Calls into JS copy data
synchronously. A conversion owns its WASM instance. A worker compiles the
module on first use and reuses the compiled code. Embedded ICC profiles
are limited to 4 MiB each. An unsupported profile produces an error.
Untagged scans and a byte-identical working profile need no colour math.
The standard browser loader still manages JPEG and ordinary 8-bit PNG files.

Studio works in sRGB. Out-of-gamut input may clip at this boundary. Wider
output profiles encode the current edits and cannot restore clipped values.
The rendering step and saved recipes use the same working space for all
outputs. A wide 16-bit export performs a second transform after adjustments
and before quantization or compression. Only private export planes and row
bands can be modified in place. TIFF tag 34675 or PNG iCCP carries the
matching destination profile. Resumed jobs retain the original choice.
The DNG path has its own linear encoding. JPEG and 8-bit output stay sRGB.

Run `node negative2positive/src/silvercore/color/iccTransform.test.mjs` to
verify sample values, block boundaries and tagged TIFF and PNG round trips.
The export lifecycle and band pool tests cover the worker paths.
