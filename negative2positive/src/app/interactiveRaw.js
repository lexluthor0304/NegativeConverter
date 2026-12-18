// The preview is expendable. It has its own cancellation scope so that a
// completed full decode, or a stuck preview worker, never blocks editing.
// The exact decode remains owned by the activation (including retries).
export async function firstEditableRaw({
  record, signal, preview, reconcile, timeoutMs = 8000,
}) {
  if (signal?.aborted) throw signal.reason;
  const cancel = new AbortController();
  const leave = () => cancel.abort(signal.reason);
  signal?.addEventListener('abort', leave, { once: true });
  let timer;
  const exact = async () => ({ image: await record.decoded(), exact: true });
  try {
    const ready = new Promise((resolve, reject) => {
      const onAbort = () => reject(cancel.signal.reason);
      cancel.signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => cancel.abort(new Error('RAW preview timed out')), timeoutMs);
      // Register the winner only on success. A failed exact attempt leaves a
      // working stand-in on screen, with the normal full-resolution retry.
      const watch = () => record.attempt?.then(image => resolve({ image, exact: true }), () => {});
      if (record.started) watch();
      const released = () => {
        if (!record.started && !signal?.aborted) {
          record.start();
          watch();
        }
      };
      preview(cancel.signal, released).then(image => resolve({ image, exact: false }), reject);
    });
    let result;
    try { result = await ready; }
    catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
      console.warn('[RAW] Skipping preview:', error?.message || error);
      return exact();
    }
    if (signal?.aborted) throw signal.reason;
    if (result.exact) cancel.abort();
    else {
      reconcile(record.file, result.image);
      if (result.image.__halfSizeUncertain) return exact();
    }
    return result;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', leave);
  }
}
