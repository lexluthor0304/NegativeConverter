# PNG scan decoder

Run `sh scripts/build-png-decode-wasm.sh` at the repository root to rebuild
with the pinned toolchain and Cargo.lock. The committed module is 120148 bytes,
SHA-256 `c3df631b59de4991c1b4ec318e2b6f3beddda12b7302de1bef6256ebb6f35e46`.
Check the licence texts under `negative2positive/public/licenses` on upgrades.
Changing the binary changes the display proxy code hash.

The lazy module compiles once per worker or page. Each decode gets a fresh
instance. JS owns compressed bytes and the two output planes. Rust reads from
a seekable 64 KiB buffer, expands palette and transparency, and hands the host
one row at a time, including sparse Adam7 rows. The host never holds a pointer
between calls. Only a genuine 16-bit PNG gets the wide plane. The importer
continues to prefer the browser for lower depths. The decoder loads one
still image and passes an embedded iCCP profile to the host for
[local colour conversion](../icc-transform/README.md).

## Checks

```sh
node negative2positive/src/codecs/pngFileLoader.test.mjs
node negative2positive/src/app/scanPlanes.shared.test.mjs
node negative2positive/src/app/decodeAheadLoaders.test.mjs
node negative2positive/src/app/displayProxyHashes.test.mjs
```

To benchmark against the previous UPNG loader, use the trusted source from
the base revision of this work. Run the benchmark from the repository root.

```sh
mkdir -p output
git show 3b043667:negative2positive/src/app/pngFileLoader.js >output/old-png.mjs
node --expose-gc scripts/bench-png-decode.mjs
```

This measures warm Node decoding including the output planes. For each input
the script discards one pair, interleaves the next nine pairs and checks
SHA-256 over the concatenated display and 16-bit planes on every pass.
