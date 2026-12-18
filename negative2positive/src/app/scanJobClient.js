import { createScanJob } from '../analysis/scanJob.js';

// One outstanding request per session. Only dedicated decodes may be handed
// to this client, never a plane borrowed from an editor or a background lane.
export function createScanClient(signal) {
  let worker, pending, closed = false;
  const abort = () => {
    closed = true;
    signal?.removeEventListener('abort', abort);
    worker?.terminate();
    pending?.reject(new DOMException('Scan closed', 'AbortError'));
    pending = null;
  };
  try {
    if (typeof Worker === 'function') worker = new Worker(new URL('../workers/scanJobWorker.js', import.meta.url), { type: 'module' });
  } catch { /* WebViews without module workers run the same kernel locally. */ }
  const local = worker ? null : createScanJob();
  if (worker) {
    worker.onmessage = ({ data }) => {
      const task = pending;
      pending = null;
      if (data.error) task?.reject(new Error(data.error));
      else task?.resolve(data.value);
    };
    worker.onerror = event => {
      pending?.reject(new Error(event.message || 'Scan worker failed'));
      abort();
    };
  }
  signal?.addEventListener('abort', abort, { once: true });
  return {
    dispose: abort,
    async run(message) {
      signal?.throwIfAborted();
      if (closed || pending) throw new Error('Scan session unavailable');
      if (local) return local(message);
      const buffer = message.image?.data?.buffer;
      return new Promise((resolve, reject) => {
        pending = { resolve, reject };
        try { worker.postMessage(message, buffer instanceof ArrayBuffer ? [buffer] : []); }
        catch (error) { pending = null; reject(error); }
      });
    }
  };
}
