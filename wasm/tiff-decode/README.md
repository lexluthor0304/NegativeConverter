# TIFF scan decoder

The [LibTIFF](https://libtiff.gitlab.io/libtiff/) 4.7.2 reader and
[the host adapter](../../negative2positive/src/codecs/tiffFileLoader.js)
decode the first image directory. RAW DNG mosaics and LinearRaw images use
LibRaw. UTIF is retained for comparison in tests.

- The WebAssembly instance reads from the supplied bytes via bounded
  seek and copy callbacks. It has no filesystem access. Its compiled
  module can be reused across files.
- The adapter receives one row at a time. It places tiles, separate planes
  and the eight orientations directly in the final image. Grayscale and
  RGB at 8 or 16 bits retain their precision. Unpremultiply associated
  alpha after all planes are present. The embedded ICC tag is limited to
  4 MiB and travels with the decoded image for the colour transform.
- Palette, separated inks, YCbCr and sub-byte inputs use LibTIFF's
  RGBA compatibility path at 8 bits. This path does not perform an
  ICC-managed CMYK conversion. Signed or floating-point samples are
  unsupported.
- A row, padded tile or compatibility strip may use up to 128 MiB of
  scratch space. The LibTIFF allocation limits are 384 MiB per request
  and 448 MiB cumulative. WASM linear memory can grow to 512 MiB.
  The compressed input and the destination planes live outside that heap.

## Build and verify

Run from the repository root with Emscripten 6.0.4 and CMake on PATH.

```sh
sh scripts/build-tiff-decode-wasm.sh
node negative2positive/src/codecs/tiffFileLoader.test.mjs
node scripts/check-tiff-decode.mjs
npm run test:color
```

The build checks the source archive and uses Emscripten's zlib 1.3.2 and
JPEG 9f ports. The resulting `negative2positive/src/workers/tiff-decode.wasm`
is 771593 bytes with SHA-256
`6a954ae06706e9c414253b7ec121883ad2cfa100a1fbe935f6bcd9fbe75fab51`.
The independent writer test uses `cc`, `pkg-config` and a native
`libtiff-4`. It compares every channel of a 307 × 217 image across
32 strip, tile, compression, planar and byte-order combinations.
The colour test also needs a local Chrome installation.

This software is based in part on the work of the Independent JPEG Group.
See the [licence notices](../../negative2positive/public/licenses/tiff-decoder-notices.txt).
Update the archive pin, module digest and notices together when rebuilding
against a new release.
