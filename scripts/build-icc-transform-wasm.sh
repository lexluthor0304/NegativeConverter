#!/bin/sh
set -eu
cd "$(dirname "$0")/../wasm/icc-transform"
registry="${CARGO_HOME:-$HOME/.cargo}"
RUSTFLAGS="--remap-path-prefix=$registry=/cargo --remap-path-prefix=$PWD=/icc-transform" \
  cargo build --locked --target wasm32-unknown-unknown --release --target-dir target
asset=../../negative2positive/src/workers/icc-transform.wasm
cp target/wasm32-unknown-unknown/release/icc_transform.wasm "$asset"
chmod 644 "$asset"
shasum -a 256 "$asset"
