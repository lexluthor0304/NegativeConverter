#!/bin/sh
set -eu
cd "$(dirname "$0")/../wasm/png-decode"
registry="${CARGO_HOME:-$HOME/.cargo}"
RUSTFLAGS="--remap-path-prefix=$registry=/cargo --remap-path-prefix=$PWD=/png-decode" \
  cargo build --locked --target wasm32-unknown-unknown --release --target-dir target
asset=../../negative2positive/src/workers/png-decode.wasm
cp target/wasm32-unknown-unknown/release/png_decode.wasm "$asset"
chmod 644 "$asset"
shasum -a 256 "$asset"
