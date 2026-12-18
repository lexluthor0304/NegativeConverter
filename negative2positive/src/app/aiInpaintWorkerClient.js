import { createInpaintSession } from '../inference/aiInpaint.js';
import { defaultInferencePreference } from '../runtime/inferenceBackend.js';

function unavailable(message, cause) {
  const error = new Error(message, { cause });
  error.code = 'WORKER_UNAVAILABLE';
  return error;
}

/** A single model session in its own realm, retaining no model bytes on the UI. */
export async function createInpaintWorkerSession(modelBytes, options = {}, {
  workerFactory = () => new Worker(new URL('../workers/aiInpaintWorker.js', import.meta.url), { type: 'module' }),
  timeoutMs = 120000,
  startupTimeoutMs = 15000
} = {}) {
  let worker;
  try { worker = workerFactory(); }
  catch (cause) { throw unavailable('AI repair worker is unavailable', cause); }
  let sequence = 0, closing = false, releasePromise = null, runQueue = Promise.resolve();
  let ready = false, resolveStartup, rejectStartup;
  // The worker's WASM heap from its last reply (#258's ledger).
  let heapBytes = 0;
  const startup = new Promise((resolve, reject) => { resolveStartup = resolve; rejectStartup = reject; });
  const startupTimer = setTimeout(() => stop(unavailable('AI repair worker startup timed out')), startupTimeoutMs);
  const pending = new Map();
  function stop(error) {
    clearTimeout(startupTimer);
    rejectStartup?.(error);
    resolveStartup = rejectStartup = null;
    const dying = worker;
    worker = null;
    if (dying) {
      dying.onmessage = dying.onerror = dying.onmessageerror = null;
      try { dying.terminate(); } catch { /* already stopped */ }
    }
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
    pending.clear();
  }
  worker.onerror = () => stop(ready ? new Error('AI repair worker crashed')
    : unavailable('AI repair worker failed during startup'));
  worker.onmessageerror = () => stop(ready ? new Error('Invalid AI repair worker message')
    : unavailable('Invalid AI repair worker startup message'));
  worker.onmessage = ({ data }) => {
    if (Number.isFinite(data?.heapBytes)) heapBytes = data.heapBytes;
    if (!ready && data?.ready === true) {
      ready = true;
      clearTimeout(startupTimer);
      resolveStartup();
      resolveStartup = rejectStartup = null;
      return;
    }
    const entry = pending.get(data?.id);
    if (!entry) return;
    pending.delete(data.id);
    clearTimeout(entry.timer);
    if (data.error) entry.reject(new Error(data.error));
    else entry.resolve(data);
  };
  function request(type, payload = {}, transfers = []) {
    return new Promise((resolve, reject) => {
      if (!worker) { reject(new Error('AI repair worker was released')); return; }
      const id = ++sequence;
      const timer = setTimeout(() => stop(new Error('AI repair worker timed out')), timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try { worker.postMessage({ type, id, ...payload }, transfers); }
      catch (error) { stop(error); }
    });
  }
  let metadata;
  try {
    // A module worker can fail after its constructor succeeds. Wait until its
    // imports and message handler are ready before treating errors as model
    // failures or dispatching the caller's model to it.
    await startup;
    // Clone model bytes only once, retaining the caller's copy for backend or
    // session retries. Tile and result buffers use transfers below.
    metadata = await request('initialize', { modelBytes, options });
  } catch (error) { stop(error); throw error; }
  const run = (image, mask, size, { transferInputs = false, signal = null, shouldContinue = null, insert = true } = {}) => {
    if (closing) return Promise.reject(new Error('AI repair session was released'));
    const task = runQueue.then(async () => {
      if (signal?.aborted || (shouldContinue && !shouldContinue())) {
        throw new DOMException('AI repair was superseded', 'AbortError');
      }
      const transferable = (data) => transferInputs && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
        ? data : data.slice();
      const rgb = transferable(image), repair = transferable(mask);
      const response = await request('run', { image: rgb, mask: repair, size, insert }, [rgb.buffer, repair.buffer]);
      return response.output;
    });
    runQueue = task.catch(() => {});
    return task;
  };
  const release = () => {
    if (releasePromise) return releasePromise;
    closing = true;
    releasePromise = (async () => {
      await runQueue;
      if (!worker) return;
      try { await request('release'); }
      finally { stop(new Error('AI repair session was released')); }
    })();
    return releasePromise;
  };
  // The tile memo lives with the model in the worker. `trim(bytes)` shrinks it
  // to at most `bytes` right after the tile in flight and resolves to its size
  // and hit counts; `trim(Infinity)` only reports them.
  const trim = (bytes) => closing ? Promise.reject(new Error('AI repair session was released'))
    : request('trim', { bytes }).then(response => response.memo);
  return { provider: metadata.provider, threads: metadata.threads || 1, inputNames: metadata.inputNames,
    outputNames: metadata.outputNames, run, release, trim,
    /** WASM heap bytes while the worker lives (0 once released). */
    get residentBytes() { return worker ? heapBytes : 0; } };
}

export async function createInpaintSessionInWorker(modelBytes, options = {}, {
  workerSupported = typeof Worker === 'function',
  createWorkerSession = createInpaintWorkerSession,
  createMainThreadSession = createInpaintSession
} = {}) {
  const cpuOptions = { ...options, prefer: 'wasm', numThreads: 1 };
  if (workerSupported) {
    const preferGpu = (options.prefer ?? defaultInferencePreference()) === 'webgpu';
    // ORT remembers a failed initialization for the lifetime of its worker.
    // A GPU failure gets one more attempt in a fresh CPU-only worker.
    const attempts = preferGpu ? [options, cpuOptions] : [options];
    for (const attempt of attempts) {
      try {
        return await createWorkerSession(modelBytes, attempt);
      } catch (error) {
        if (error?.code === 'WORKER_UNAVAILABLE') break;
        if (attempt === attempts[attempts.length - 1]) throw error;
      }
    }
  }
  // The page has one ORT runtime shared across model loads. Start CPU-only
  // here, including when the replacement worker itself cannot start.
  return createMainThreadSession(modelBytes, cpuOptions);
}
