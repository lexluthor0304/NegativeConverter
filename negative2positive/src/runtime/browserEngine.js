// Shared by pixel-buffer disposal and runtime compatibility checks.
// Return 'webkit', 'chromium' or 'none' for engines without a special path.
export function detectBrowserEngine(env = globalThis) {
  const nav = env && env.navigator;
  if (!nav) return 'none';
  const brands = nav.userAgentData && Array.isArray(nav.userAgentData.brands) ? nav.userAgentData.brands : null;
  if (brands && brands.some((brand) => /Chromium|Google Chrome|Microsoft Edge/i.test(brand.brand || ''))) return 'chromium';
  const ua = String(nav.userAgent || '');
  // Every browser on iOS and iPadOS runs WebKit, Chrome (CriOS), Edge
  // (EdgiOS) and Firefox (FxiOS) included, and none of them has
  // userAgentData there: never the worker sink.
  if (/AppleWebKit\//.test(ua) && /\b(?:iPhone|iPad|iPod)\b|\b(?:CriOS|EdgiOS|FxiOS)\//.test(ua)) return 'webkit';
  if (/Chrome\/|Chromium\/|Edg\//.test(ua)) return 'chromium';
  if (/AppleWebKit\//.test(ua)) return 'webkit';
  return 'none';
}

// RAW files are read in WebAssembly from module workers (Safari 15 and later). The browser asks for
// `type` as it starts a worker only when it knows module workers.
export function canDecodeRaw(env = globalThis) {
  let modules = false;
  try {
    new env.Worker('data:,', { get type() { modules = true; return 'module'; } }).terminate();
  } catch { /* A page that may not start this one has still been asked. */ }
  return modules && typeof env.WebAssembly === 'object';
}

// WebKit 27.2 on macOS can exit in JavaScriptCore's WASM compiler when
// starting the LibRaw or ORT pthread pools. A worker error handler cannot
// recover a lost page. Leave the shared pixel buffers and other workers on.
export function avoidWasmThreadPool(env = globalThis) {
  return /\bVersion\/27\.2(?:[.\s]|$)/.test(env?.navigator?.userAgent || '') && detectBrowserEngine(env) === 'webkit';
}
