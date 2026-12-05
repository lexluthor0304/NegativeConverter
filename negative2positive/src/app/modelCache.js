// IndexedDB copy of the bundled ONNX models, shared by AI repair (MI-GAN) and
// the semantic colour pass (EfficientViT). The web app downloads a model once
// and keeps it through HTTP-cache eviction and offline sessions. Keys are the
// model URLs, which Vite fingerprints: a replaced model is a new key, and a
// successful write deletes the older keys of the same model family (earlier
// hashes, and the unversioned /models/… key of older builds).

const MODEL_DB = 'nc_ai_models';
const MODEL_STORE = 'models';

const MODEL_CACHE_TIMEOUT_MS = 5_000;
const MODEL_READ_TIMEOUT_MS = 120_000;

async function waitForModelIO(operation, timeoutMs, cancel) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new DOMException('Reading the AI model timed out.', 'TimeoutError'));
      cancel?.();
    }, timeoutMs);
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function openModelDb() {
  if (typeof indexedDB === 'undefined') return null;
  const request = indexedDB.open(MODEL_DB, 1);
  request.onupgradeneeded = () => { request.result.createObjectStore(MODEL_STORE); };
  return waitForModelIO(requestToPromise(request), MODEL_CACHE_TIMEOUT_MS, () => {
    // An open request blocked by another tab cannot be aborted.
    request.onsuccess = () => request.result.close();
  });
}

function waitForModelTransaction(operation, transaction) {
  return waitForModelIO(operation, MODEL_CACHE_TIMEOUT_MS, () => {
    try { transaction.abort(); } catch { /* the transaction already finished */ }
  });
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Whether a cache key holds a version of `family`: the file name of the key is
 * `<family>.onnx` (unversioned) or `<family>-<hash>.onnx` (fingerprinted).
 */
export function isModelFamilyKey(key, family) {
  if (typeof key !== 'string' || !family) return false;
  const name = key.split(/[?#]/)[0].split('/').pop();
  return name === `${family}.onnx` || (name.startsWith(`${family}-`) && name.endsWith('.onnx'));
}

/** The cached bytes (ArrayBuffer, or Blob for models stored as one), or null. */
export async function readCachedModel(key) {
  const db = await openModelDb();
  if (!db) return null;
  try {
    const transaction = db.transaction(MODEL_STORE, 'readonly');
    const record = await waitForModelTransaction(requestToPromise(transaction.objectStore(MODEL_STORE).get(key)), transaction);
    const bytes = record?.bytes;
    return bytes instanceof ArrayBuffer || (typeof Blob === 'function' && bytes instanceof Blob) ? bytes : null;
  } finally { db.close(); }
}

/**
 * Stores a model under `key`. With a `family`, the same transaction deletes
 * every other key of that family, so an aborted write keeps the old copy.
 */
export async function writeCachedModel(key, bytes, { family = null } = {}) {
  const db = await openModelDb();
  if (!db) return false;
  try {
    const transaction = db.transaction(MODEL_STORE, 'readwrite');
    const store = transaction.objectStore(MODEL_STORE);
    store.put({ bytes, savedAt: Date.now() }, key);
    if (family) {
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        for (const stale of keys.result) if (stale !== key && isModelFamilyKey(stale, family)) store.delete(stale);
      };
    }
    await waitForModelTransaction(new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('model cache write aborted'));
    }), transaction);
    return true;
  } catch (error) {
    console.warn('AI model cache write failed:', error);
    return false;
  } finally { db.close(); }
}

/** Loads a picked file or a cached/downloaded model. Each network read gets
 * its own deadline so a slow download can continue while it makes progress. */
export async function fetchModelBytes(source, { onProgress = null, family = null } = {}) {
  if (typeof Blob === 'function' && source instanceof Blob) {
    return waitForModelIO(source.arrayBuffer(), MODEL_READ_TIMEOUT_MS);
  }
  const cached = await readCachedModel(source).catch(() => null);
  if (cached instanceof ArrayBuffer) return cached;
  if (cached) {
    const bytes = await waitForModelIO(cached.arrayBuffer(), MODEL_CACHE_TIMEOUT_MS).catch(() => null);
    if (bytes) return bytes;
  }

  const controller = new AbortController();
  const read = operation => waitForModelIO(operation, MODEL_READ_TIMEOUT_MS, () => controller.abort());
  const response = await read(fetch(source, { signal: controller.signal }));
  if (!response.ok) throw new Error(`model download failed (${response.status})`);
  const reader = response.body?.getReader?.();
  let bytes;
  if (reader) {
    const total = Number(response.headers.get('content-length')) || 0;
    const chunks = [];
    let received = 0;
    try {
      while (true) {
        const { done, value } = await read(reader.read());
        if (done) break;
        chunks.push(value);
        received += value.length;
        onProgress?.(received, total);
      }
    } finally {
      // On older engines a read may still be pending just after abort.
      // Preserve the timeout that caused it.
      try { reader.releaseLock(); } catch { /* the aborted fetch owns cleanup */ }
    }
    const joined = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      joined.set(chunk, offset);
      offset += chunk.length;
    }
    bytes = joined.buffer;
  } else {
    bytes = await read(response.arrayBuffer());
  }
  await writeCachedModel(source, bytes, { family }).catch(() => false);
  return bytes;
}

/**
 * The model as a Blob: posting it to a worker copies nothing on the main
 * thread and keeps the bytes off the JS heap. `cache: false` skips IndexedDB
 * (the desktop app reads its embedded assets locally anyway).
 */
export async function fetchModelBlob(url, { family = null, cache = true } = {}) {
  if (cache) {
    const cached = await readCachedModel(url).catch(() => null);
    if (cached) return cached instanceof ArrayBuffer ? new Blob([cached]) : cached;
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`model download failed (${response.status})`);
  const blob = await response.blob();
  // The analysis need not wait for the IndexedDB copy.
  if (cache) void writeCachedModel(url, blob, { family }).catch(() => false);
  return blob;
}
