#!/bin/sh
set -eu
cd "$(dirname "$0")/../wasm/icc-transform"
cargo build --locked --target wasm32-unknown-unknown --release --target-dir target
asset=../../negative2positive/src/workers/icc-transform.wasm
cp target/wasm32-unknown-unknown/release/icc_transform.wasm "$asset"
chmod 644 "$asset"
shasum -a 256 "$asset"
