// WebKit can keep compiling the JSEP/Asyncify runtime after inference and grow
// past its process memory limit (WebKit #304810, ONNX Runtime #26827). Selecting
// the WASM provider in the WebGPU bundle is insufficient: load the non-JSEP
// runtime as well. WKWebView on macOS/iOS and Safari use the CPU path.
//
// The shell can open an exception for its own WebKit, by its own answer and
// never by the user agent: the page allows it for its realm after it asked
// the shell, and passes it to the AI repair worker with the session's
// options; a realm nobody told stays on the CPU path. No system has it today.
// The macOS app had it from macOS 27.2 (#344), where the runtime no longer
// grows while idle, until a roll was exported with AI dust removal there: the
// buffers of a WebGPU session are charged to the page's process (6.2 GB of a
// 15 GB footprint by the 14th of 38 frames, where the CPU path stays under
// 0.2 GB), WebKit stops that process at 16 GiB, and the GPU process itself
// was stopped twice in one morning (docs/macos-export-cancel.md). A system is
// named here again only after that measurement, not the idle one.
const WEBKIT_GPU_FROM = null; // [major, minor] of the first macOS measured safe

let webKitGpu = false;
export function allowWebKitGpuInference(allowed) { webKitGpu = allowed === true; }
export function webKitGpuInferenceAllowed() { return webKitGpu; }

/** Whether this shell's WebKit may run GPU inference: the macOS desktop app from the system `from` names, none by default. */
export function webKitGpuInferenceSafe(platform, from = WEBKIT_GPU_FROM) {
  if (!from) return false;
  if (!platform || platform.shell !== 'tauri' || platform.os !== 'macos' || platform.mobile || platform.fallback || platform.simulated) return false;
  if (typeof platform.osVersion !== 'string' || !/^\d+(\.\d+){0,2}$/.test(platform.osVersion)) return false;
  const [major, minor = 0] = platform.osVersion.split('.').map(Number);
  return major > from[0] || (major === from[0] && minor >= from[1]);
}

export function defaultInferencePreference({
  desktop = Boolean(globalThis.window?.__TAURI__),
  platform = globalThis.navigator?.platform || '',
  userAgent = globalThis.navigator?.userAgent || '',
  gpu = Boolean(globalThis.navigator?.gpu),
  webKitGpuAllowed = webKitGpu,
} = {}) {
  const webkit = /AppleWebKit/.test(userAgent) && !/(Chrome|Chromium|Edg|OPR)\//.test(userAgent);
  if (!(webkit || (desktop && /^Mac/.test(platform)))) return 'webgpu';
  // Without WebGPU in this realm the JSEP runtime would only bring its risk.
  return webKitGpuAllowed && gpu ? 'webgpu' : 'wasm';
}
