import { balanceUncalibrated } from '../silvercore/analysis/tonalBalance.js';
import assert from 'node:assert/strict';
import { analyzeSilverCoreFrame, convertColorWithSilverCore } from './silverAdapter.js';
import { convertInBands } from './silverBands.js';
import { checkedResponse } from '../silvercore/analysis/densityResponse.js';
import { accumulateAnalysisHistograms, createAnalysisHistograms } from '../silvercore/engine/ImageProcessor.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const settings = { filmType: 'color', colorModel: 'neutral-axis', borderBuffer: 0 };
const options = { forceFullProcess: true };

// A grey ramp with an intentionally stronger mismatch than the primary
// neutral fit can explain. Compare to the unchanged percentile fallback.
function chart(gamma, dominant = null, grain = 0, width = 180, height = 192) {
  const data = new Uint16Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const t = y / (height - 1);
    const patches = dominant == null ? [t * .75, t, Math.min(1, t * 1.25)] : [t * .64, t * .8, t];
    for (let x = 0; x < width; x++) {
      const p = 4 * (y * width + x);
      const grey = x < width * (dominant == null ? .5 : .25);
      const patch = dominant ?? Math.floor((x / width - .5) * 6);
      for (let c = 0; c < 3; c++) {
        const transmission = grey ? t : patches[(patch + c) % 3];
        const noise = ((x * 71431 * (c + 1) + y * 1777 + c * 347) % 773 / 386 - 1) * grain;
        data[p + c] = Math.round(6000 + 53000 * transmission ** gamma[c] + noise);
      }
      data[p + 3] = 65535;
    }
  }
  const image = new ImageData(Uint8ClampedArray.from(data, v => v >>> 8), width, height);
  image.__image16 = { width, height, data };
  return image;
}

function error({ __image16: { width, height, data } }) {
  const errors = [];
  for (let y = 8; y < height - 8; y++) {
    const i = y * width * 4;
    const rgb = data.subarray(i, i + 3);
    assert.ok(Math.min(...rgb) > 0 && Math.max(...rgb) < 65535);
    for (let c = 0; c < 3; c++) assert.ok(rgb[c] <= data[i - width * 4 + c]);
    errors.push((Math.max(...rgb) - Math.min(...rgb)) / 257);
  }
  return errors.reduce((s, v) => s + v) / errors.length;
}

const original = image => analyzeSilverCoreFrame(image, { ...settings, colorModel: 'basic' });
for (const gamma of [[.6, 1, 1.4], [.75, 1, 1.25], [1.2, .75, 1.1]]) {
  const image = chart(gamma);
  const before = await original(image);
  const after = await analyzeSilverCoreFrame(image, settings);
  for (const [i, c] of after.entries()) {
    assert.ok(checkedResponse(c.densityResponse));
    assert.equal(c.blackPointOrigin, before[i].blackPointOrigin);
    assert.equal(c.whitePointOrigin, before[i].whitePointOrigin);
  }
  const old = await convertColorWithSilverCore(image, { ...settings, analysisOverride: before }, options);
  const current = await convertColorWithSilverCore(image, settings, options);
  assert.ok(error(current) < .55 * error(old));
  for (const [x, channel] of [[105, 0], [135, 2], [165, 1]]) {
    const i = (90 * image.width + x) * 4;
    const rgb = current.__image16.data.subarray(i, i + 3);
    assert.equal(rgb[channel], Math.max(...rgb));
    assert.ok(Math.max(...rgb) - Math.min(...rgb) > 35 * 257);
  }
  const bands = await convertInBands({ imageData: image, settings, options }, 7);
  assert.deepEqual(bands.data16, current.__image16.data);
  assert.deepEqual(bands.data8, current.data);
}
for (const channel of [0, 1, 2]) for (const grain of [0, 180, 500, 750]) {
  const frame = chart([.75, 1, 1.25], channel, grain);
  assert.deepEqual(await analyzeSilverCoreFrame(frame, settings), await original(frame),
    'A single hue with grain is insufficient evidence for rank matching');
}
const small = chart([.6, 1, 1.4], null, 0, 50, 50);
assert.deepEqual(await analyzeSilverCoreFrame(small, settings), await original(small));

// The colour support has to match when crop and row boundaries are
// unrelated, even where the smoothing window meets a transparent edge.
const plane = chart([.75, 1, 1.25], null, 0, 263, 311).__image16;
const { width, data } = plane;
for (let i = 3; i < data.length; i += 4 * 17) data[i] = 0;
const rect = { left: 23, width: 228, top: 71, height: 217 };
const full = accumulateAnalysisHistograms(plane, rect, settings, createAnalysisHistograms());
const partial = createAnalysisHistograms();
for (let y = 0; y < plane.height; y += 13) {
  const height = Math.min(13, plane.height - y);
  const segment = { width, height, data: data.subarray(y * width * 4, (y + height) * width * 4) };
  accumulateAnalysisHistograms(segment, rect, settings, partial, y);
}
assert.deepEqual(partial, full);
// A preview samples a slightly different fraction of near-neutral tones
// than a full scan. Straddling 4% must not flip all three corrections.
{
  const image = chart([.6, 1, 1.4]);
  const plane = image.__image16;
  const { width, height } = plane;
  const stats = accumulateAnalysisHistograms(plane, { left: 0, top: 0, width, height },
    settings, createAnalysisHistograms()).axis;
  const basic = await original(image);
  const corrected = fraction => {
    const count = new Uint32Array(64);
    count.fill(Math.round(stats.total * fraction / 12), 16, 28);
    return balanceUncalibrated({ ...stats, count }, basic);
  };
  const full = corrected(.042);
  assert.notDeepEqual(full, basic);
  assert.deepEqual(corrected(.032), full);
  assert.deepEqual(corrected(.01), basic);
  assert.notDeepEqual(corrected(.023), basic);
  assert.notDeepEqual(corrected(.023), full);
}
console.log('Strong layer crossover, dominant colours, grain and strip boundaries passed');
