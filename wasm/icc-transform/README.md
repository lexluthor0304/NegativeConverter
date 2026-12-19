# Local colour transforms

Run `sh scripts/build-icc-transform-wasm.sh` from the repository root with
rustup installed. The pinned build of [moxcms](https://github.com/awxkee/moxcms)
0.9.3 produces 276212 bytes with SHA-256
`873e709054df3f5a4d318744d69899ded2aa005354d247edc216fded301e72e9`.
Update the notices in `negative2positive/public/licenses` when changing dependencies.

The decoder hands a tagged greyscale or RGB scan to the local colour engine
before it reaches the editor. The engine uses relative colorimetric intent,
16-bit samples and a 16384-pixel scratch block. Calls into JS copy data
synchronously. A conversion owns its WASM instance. A worker compiles the
module on first use and reuses the compiled code. Embedded ICC profiles
are limited to 4 MiB each. An unsupported profile produces an error.
Untagged scans and a byte-identical working profile need no colour math.
The standard browser loader still manages JPEG and ordinary 8-bit PNG files.

For 16-bit scanner negatives only, the optional independent-channel path
decodes RGB tone curves and applies the working transfer without mixing
the channels through a primary matrix. Three 65536-entry u16 tables cost
384 KiB. Alpha is unchanged. Status 4 selects normal ICC before any writes
when a profile lacks suitable curves, uses a colour lookup table or is grey.
Keep this off for already rendered images. Test with
`node negative2positive/src/silvercore/color/scanChannels.test.mjs`.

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
