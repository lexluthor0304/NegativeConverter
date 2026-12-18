import { defaultInferencePreference } from './inferenceBackend.js';
import { sharedMemoryAvailable } from './crossOriginIsolation.js';
import { avoidWasmThreadPool } from './browserEngine.js';

const inWorkerRealm = () => typeof globalThis.WorkerGlobalScope === 'function'
  && globalThis instanceof globalThis.WorkerGlobalScope;

/**
 * ONNX Runtime's WASM threads for this realm (#264 Part A phase 1): with
 * cross-origin isolation and SharedArrayBuffer the threaded runtime can start
 * its pthreads, so a worker gets min(4, cores - 2), at least 1; everywhere
 * else (macOS WKWebView reports isolation without SharedArrayBuffer), and on
 * the page's main thread (the inference fallback, which must not block on its
 * pool), one thread as before. An explicit measurement can change the
 * count only in a realm where a pool is safe.
 */
export function inferenceThreadCount({
  env = globalThis,
  isolated = sharedMemoryAvailable(env),
  hardwareConcurrency = env?.navigator?.hardwareConcurrency,
  numThreads = null,
  worker = inWorkerRealm()
} = {}) {
  if (!isolated || !worker || avoidWasmThreadPool(env)) return 1;
  if (Number.isInteger(numThreads) && numThreads >= 1) return numThreads;
  const cores = Number.isFinite(hardwareConcurrency) && hardwareConcurrency > 0 ? Math.floor(hardwareConcurrency) : 4;
  return Math.min(4, Math.max(1, cores - 2));
}

// A browser can expose navigator.gpu but decline every adapter request.
// Resolve this before importing the much larger GPU bundle. Reuse the
// adapter through ORT's environment instead of probing again for each run.
export async function inferenceAdapter(gpu = globalThis.navigator?.gpu, timeoutMs = 2000) {
  if (!gpu?.requestAdapter) return null;
  let timer;
  try {
    const adapter = await Promise.race([
      gpu.requestAdapter(),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); }),
    ]);
    if (!adapter || adapter.isFallbackAdapter || adapter.info?.isFallbackAdapter) return null;
    return adapter;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

let runtimePromise;
let runtimeThreads = 1;
// Keep one runtime per realm: registering both bundles would overwrite ORT's
// provider registry. CPU fallback in Chromium can still use its Asyncify runtime.
// `numThreads` and `preference` override the defaults for the first load only
// (measurements compare thread counts in separate worker realms); ORT fixes
// its thread count when the first session initialises the WASM.
export function loadInferenceRuntime({ numThreads = null, preference = null } = {}) {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const adapter = (preference || defaultInferencePreference()) === 'webgpu'
        ? await inferenceAdapter() : null;
      const cpu = !adapter;
      const [ort, { wasmUrl, gpuUrl }] = await Promise.all([
        cpu ? import('onnxruntime-web/wasm') : import('onnxruntime-web/webgpu'),
        import('./inferenceRuntimeAssets.js'),
      ]);
      // Explicit URLs also work inside Vite's dev-optimized worker chunks.
      ort.env.wasm.wasmPaths = { wasm: new URL(cpu ? wasmUrl : gpuUrl, import.meta.url).href };
      runtimeThreads = inferenceThreadCount({ numThreads });
      ort.env.wasm.numThreads = runtimeThreads;
      if (adapter) ort.env.webgpu.adapter = adapter;
      return Object.freeze({ ...ort, hasGpuAdapter: Boolean(adapter) });
    })().catch(error => { runtimePromise = null; throw error; });
  }
  return runtimePromise;
}

/** The thread count this realm's runtime was loaded with (1 before loading). */
export function loadedInferenceThreads() {
  return runtimeThreads;
}
