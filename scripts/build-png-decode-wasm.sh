#!/bin/sh
set -eu
cd "$(dirname "$0")/../wasm/png-decode"
cargo build --locked --target wasm32-unknown-unknown --release --target-dir target
asset=../../negative2positive/src/workers/png-decode.wasm
cp target/wasm32-unknown-unknown/release/png_decode.wasm "$asset"
chmod 644 "$asset"
shasum -a 256 "$asset"
