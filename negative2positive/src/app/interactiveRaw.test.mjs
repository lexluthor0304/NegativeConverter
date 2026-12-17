import assert from 'node:assert/strict';
import { firstEditableRaw } from './interactiveRaw.js';

const exact = { width: 9000 };
const pending = () => new Promise(() => {});
{
  // A worker that ignores cancellation is still bounded by the watchdog.
  let previewSignal, count = 0;
  const result = await firstEditableRaw({
    record: { decoded: () => { count++; return exact; } },
    preview: signal => { previewSignal = signal; return pending(); }, timeoutMs: 10,
  });
  assert.equal(result.image, exact);
  assert.ok(result.exact && previewSignal.aborted);
  assert.equal(count, 1);
}
{
  // Leaving aborts the preview without starting stage 2.
  const source = new AbortController();
  const waiting = firstEditableRaw({ record: { decoded: () => assert.fail() }, preview: pending, signal: source.signal });
  source.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
}
{
  // A slower post-decode after releasing a sequential WASM heap.
  const record = { start() { this.started = true; this.attempt = Promise.resolve(exact); } };
  const first = await firstEditableRaw({ record, preview(signal, released) { released(); return pending(); } });
  assert.equal(first.image, exact);
  assert.equal(first.exact, true);
}
