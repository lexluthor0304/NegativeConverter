#!/bin/sh
# Emscripten 6.0.4. Build in the ignored build directory, never in the tree
# served to the browser. Only the WASM module is required at runtime.
set -eu
cd "$(dirname "$0")/.."
version=4.7.2
sha=672bd7d10aee4606171afb864f3570b83340f6a33e2c186dc0512f7145ffdf6a
base="build/tiff"
name="tiff-$version"
asset="negative2positive/src/workers/tiff-decode.wasm"
mkdir -p "$base"
if ! test -f "$base/$name.tar.gz"; then
  curl --fail --location --output "$base/$name.tar.gz" "https://download.osgeo.org/libtiff/$name.tar.gz"
fi
echo "$sha  $base/$name.tar.gz" | shasum -a 256 --check
tar -C "$base" -xzf "$base/$name.tar.gz"
# Build the Emscripten port libraries first so CMake can discover the headers.
embuilder build zlib libjpeg
sysroot="$(em-config CACHE)/sysroot"
lib="$sysroot/lib/wasm32-emscripten"
emcmake cmake -S "$base/$name" -B "$base/out" \
  "-DCMAKE_C_FLAGS=-ffile-prefix-map=$PWD/$base=/tiff-build" \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_FLAGS_RELEASE="-O3 -flto -DNDEBUG -fwasm-exceptions -sSUPPORT_LONGJMP=wasm" \
  -DBUILD_SHARED_LIBS=OFF -Dtiff-tools=OFF -Dtiff-tests=OFF -Dtiff-docs=OFF \
  -Dtiff-contrib=OFF -Dcxx=OFF -Dzlib=ON -Djpeg=ON -Djpeg-prefer-standard=ON \
  -DZLIB_INCLUDE_DIR="$sysroot/include" -DZLIB_LIBRARY="$lib/libz.a" \
  -DJPEG_INCLUDE_DIR="$sysroot/include" -DJPEG_LIBRARY="$lib/libjpeg.a" \
  -Dlibdeflate=OFF -Dlzma=OFF -Dwebp=OFF -Dzstd=OFF -Djbig=OFF -Dlerc=OFF
cmake --build "$base/out" --target tiff -j 4
emcc -O3 -flto -DNDEBUG -fwasm-exceptions -sSUPPORT_LONGJMP=wasm -I"$base/out/libtiff" -I"$base/$name/libtiff" \
  wasm/tiff-decode/scan.c "$base/out/libtiff/libtiff.a" -sUSE_ZLIB=1 -sUSE_LIBJPEG=1 \
  --no-entry -sSTANDALONE_WASM=1 -sFILESYSTEM=0 -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=4194304 -sMAXIMUM_MEMORY=536870912 -sSTACK_SIZE=262144 \
  -sEXPORTED_FUNCTIONS=_decode -o "$base/tiff-decode.wasm"
cp "$base/tiff-decode.wasm" "$asset"
chmod 644 "$asset"
shasum -a 256 "$asset"
