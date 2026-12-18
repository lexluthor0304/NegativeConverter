// Build and request routing must agree on the *exact* fingerprinted URLs
// allowed to reach the asset binding. Never concatenate arbitrary paths.
export const MAX_ASSET_BYTES = 25 * 1024 * 1024;
export function splitAssetType(path) {
  if (/^\/assets\/migan_pipeline_v2-[\w-]+\.onnx$/.test(path)) return 'application/octet-stream';
  if (/^\/assets\/ort-wasm-simd-threaded\.asyncify-[\w-]+\.wasm$/.test(path)) return 'application/wasm';
  return null;
}
