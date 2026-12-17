// The bundled ORT entrypoints include their own Emscripten glue. These
// imports emit fingerprinted URLs, without fetching either binary yet.
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import gpuUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
export { wasmUrl, gpuUrl };
