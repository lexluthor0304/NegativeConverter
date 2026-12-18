# Lensfun WASM for Negative Converter

This private build uses [LensfunWasm f8785389](https://github.com/lexluthor0304/LensfunWasm/tree/f8785389ac5acf7c3d1ba2d209465d824ae99f2f).
It includes the heap views required by the bridge and the database loading fix.
The 0.1.4 tag is a different revision. The package manifest here retains the
upstream entry points and omits development scripts and dependencies.

Rebuild from a clean clone with Emscripten 6.0.4 active.

```sh
git checkout f8785389ac5acf7c3d1ba2d209465d824ae99f2f
git submodule update --init
npm ci --ignore-scripts
emcmake cmake -S native -B wasm-build -DCMAKE_BUILD_TYPE=Release \
  "-DCMAKE_CXX_FLAGS=-ffile-prefix-map=$PWD=/lensfun" \
  "-DCMAKE_C_FLAGS=-ffile-prefix-map=$PWD=/lensfun"
cmake --build wasm-build --target lensfun-core -j2
mkdir -p dist/assets
cp wasm-build/lensfun-core.{js,data,wasm} dist/assets/
npm run build:js
npm run build:types
```

Replace this directory's dist as a unit. Run npm ci, npm test and npm run
build:web in Negative Converter to relink. The display proxy key hashes the
database and executable assets. See public/licenses/lensfun-notices.txt for
sources and notices.

The prefix maps keep local checkout paths out of C and C++ diagnostics.
