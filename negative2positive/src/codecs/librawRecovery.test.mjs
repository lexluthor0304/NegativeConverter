import assert from 'node:assert/strict';
import { createLibRaw } from './librawRuntime.js';

const env = { crossOriginIsolated: true, SharedArrayBuffer, navigator: { hardwareConcurrency: 8 } };
const bytes = new Uint8Array([23, 14, 50, 46]);
const sourceBlob = new Blob([bytes]);
const recipe = { halfSize: false, outputBps: 16, outputColor: 0 };

async function test({ hang = false, cancel = false, large = false, unexpected = false, missing = false } = {}) {
  const log = [];
  let raw;
  class Decoder {
    static features = { threads: true, maxThreads: 8 };
    constructor(opts) { this.threads = opts?.threads || 1; log.push('new' + this.threads); }
    async runtimeInfo() { return { threads: this.threads }; }
    async open(buf, settings) {
      assert.deepEqual(settings, recipe);
      assert.deepEqual(buf, bytes);
      structuredClone(buf, { transfer: [buf.buffer] });
      log.push('opened');
    }
    async metadata() { return large ? { width: 8000, height: 7000 } : { width: 1600, height: 1066 }; }
    async imageData() {
      log.push('image' + this.threads);
      if (this.threads === 1) return 'sensor';
      if (hang) return new Promise(() => {});
      throw Object.assign(new Error('failure'), { code: unexpected ? 'BAD_FILE' : 'RAW_DECODE_TIMEOUT' });
    }
    dispose() { log.push('released' + this.threads); }
  }
  raw = createLibRaw({
    LibRawClass: Decoder, env, stallMs: 10, beforeDecode: () => { log.push('admitted'); },
    sourceBlob: missing ? null : cancel ? { size: bytes.length, arrayBuffer() { raw.dispose(); return sourceBlob.arrayBuffer(); } } : sourceBlob
  }).raw;
  await raw.open(bytes.slice(), recipe);
  await raw.metadata(true);
  if (cancel || large || unexpected || missing) {
    await assert.rejects(raw.imageData(), cancel ? /disposed/ : /failure/);
    raw.dispose();
    assert.deepEqual(log, ['new8', 'opened', 'admitted', 'image8', 'released8']);
    return;
  }
  assert.equal(await raw.imageData(), 'sensor');
  assert.equal(raw.threaded, false);
  raw.dispose();
  assert.deepEqual(log, ['new8', 'opened', 'admitted', 'image8', 'released8', 'new1', 'opened', 'admitted', 'image1', 'released1']);
}
for (const settings of [{}, { hang: true }, { cancel: true }, { large: true }, { unexpected: true }, { missing: true }]) await test(settings);
console.log('Recovery reopens the original once, releases the old worker and respects cancellation and admission');
