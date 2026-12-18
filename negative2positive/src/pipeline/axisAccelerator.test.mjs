import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createAxisAccelerator } from './axisAccelerator.js';
import { createWebGpuAxis } from '../silvercore/analysis/webGpuAxis.js';
import { accumulateAnalysisHistograms, createAnalysisHistograms } from '../silvercore/engine/ImageProcessor.js';
import { convertColorWithSilverCore } from './silverAdapter.js';

const image = { width: 900, height: 600, data: new Uint16Array(900 * 600 * 4) };
const params = { imageType: 'negative', colorModel: 'neutral-axis' };
const cpu = (plane, bounds) => accumulateAnalysisHistograms(plane, bounds, params, createAnalysisHistograms());

async function scenario(kind) {
  let samples = 0, disposed = 0, time = 0;
  const runner = createAxisAccelerator({
    available: true,
    idleMs: 2000,
    now: () => {
      const cold = time++ % 4;
      if (kind === 'slow') return time;
      return 10 * Math.floor((time - 1) / 4) + [0, 1, 2, 7][cold];
    },
    create: () => ({
      dispose() { disposed++; },
      async histogram(plane, bounds) {
        if (plane === image) {
          samples++;
          if (kind === 'lost') throw new Error('lost');
        }
        const reference = cpu(plane, bounds);
        if (kind === 'wrong') reference.axis.green[1]++;
        if (kind === 'unsupported') return null;
        return reference;
      }
    })
  });
  assert.equal(runner.request(image, { ...params, analysisOverride: [] }), null);
  assert.equal(runner.request(image, { ...params, imageType: 'positive' }), null);
  assert.equal(runner.request(image, { ...params, colorModel: 'basic' }), null);
  assert.equal(runner.request({ ...image, height: 12 }, params), null);
  assert.equal(runner.status, 'cold');
  assert.equal(runner.request(image, params), null, 'first frame is synchronous CPU');
  assert.equal(runner.request(image, params), null, 'probe cannot queue photos');
  assert.equal(runner.status, 'probing');
  await delay(5);
  assert.equal(samples, 0, 'only synthetic probe planes were used');
  if (kind === 'ok' || kind === 'lost') {
    assert.equal(runner.status, 'ready');
    const job = runner.request(image, params);
    assert.equal(runner.request(image, params), null, 'busy GPU falls back to CPU');
    if (kind === 'ok') assert.equal((await job).total, 0);
    else {
      assert.equal(await job, null);
      assert.equal(runner.status, 'cpu');
    }
    assert.equal(samples, 1);
  } else {
    assert.equal(runner.status, 'cpu');
    assert.equal(runner.request(image, params), null);
    assert.equal(samples, 0);
  }
  runner.dispose();
  assert.equal(disposed, 1);
}
for (const kind of ['unsupported', 'wrong', 'slow', 'ok', 'lost']) await scenario(kind);

const rect = { left: 0, top: 0, width: 900, height: 600 };
for (const adapter of [null, { isFallbackAdapter: true }, { info: { isFallbackAdapter: true } }]) {
  let asked = false;
  if (adapter) adapter.requestDevice = () => { asked = true; };
  const fallback = createWebGpuAxis({ gpu: { requestAdapter: async () => adapter } });
  assert.equal(await fallback.histogram(image, rect), null);
  assert.equal(asked, false);
  fallback.dispose();
}
let release, destroyed = false, errors = [];
const never = new Promise(resolve => { release = resolve; });
const slow = createWebGpuAxis({
  gpu: { requestAdapter: async () => ({ requestDevice: () => never }) },
  timeout: 10, onError: err => errors.push(err.message)
});
assert.equal(await slow.histogram(image, { ...rect, top: 1 }), null);
assert.equal(await slow.histogram(image, rect), null);
assert.deepEqual(errors, ['Neutral axis GPU timeout']);
release({ destroy() { destroyed = true; } });
await delay(0);
assert.equal(destroyed, true, 'late device never receives the source');
assert.equal(await slow.histogram(image, rect), null);
assert.equal(errors.length, 1);

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
image.data.fill(23017);
let calls = 0;
const axisAccelerator = { request() { calls++; return Promise.resolve(null); } };
for (const preSaturation of [100, 130]) {
  const settings = { ...params, preSaturation };
  const options = { forceFullProcess: true, returnAnalysis: true };
  const expected = await convertColorWithSilverCore(image, settings, options);
  const actual = await convertColorWithSilverCore(image, settings, { ...options, axisAccelerator });
  assert.deepEqual(actual.__image16.data, expected.__image16.data);
  assert.deepEqual(actual.__analysis, expected.__analysis);
  await convertColorWithSilverCore(image, { ...settings, analysisOverride: actual.__analysis.channelData }, { ...options, axisAccelerator });
}
assert.equal(calls, 1, 'the roll lock and pre-saturation must not be bypassed');
console.log('Axis acceleration: self-test, pixel parity, device loss, timeout and CPU fallback passed');
