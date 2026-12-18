// Standalone Node test for the cells a roll sample carries for the roll's
// flat field (rollFlatField.js) - run with:
// node negative2positive/src/analysis/rollSample.test.mjs

import assert from 'node:assert/strict';

globalThis.ImageData = class ImageData {
  constructor(data, width, height) { this.data = data; this.width = width; this.height = height; }
};
const { buildRollSample, packRollSample, restoreRollSample } = await import('./rollSample.js');
const { serializableSample } = await import('../render/analysisSampleStore.js');
const { createRollSampleCache } = await import('../app/rollSampleCache.js');
const { transferCurve } = await import('../pipeline/transferCurves.js');

// A decoded frame as the loaders hand it on: 8-bit pixels with their 16-bit plane.
function frame(width, height, valueAt) {
  const data = new Uint8ClampedArray(width * height * 4);
  const data16 = new Uint16Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const value = valueAt(x / width, y / height);
      for (let ch = 0; ch < 3; ch++) { data16[o + ch] = Math.round(value * 65535); data[o + ch] = Math.round(value * 255); }
      data16[o + 3] = 65535; data[o + 3] = 255;
    }
  }
  return { width, height, data, __image16: { width, height, data: data16 } };
}

const base = frame(960, 640, (u) => 0.3 + 0.4 * u);
const settings = { rotationAngle: 0, mirrored: false, cropRegion: { x: 96, y: 64, width: 768, height: 512 } };
const before16 = base.__image16.data.slice();

// The cells are the whole unrotated base in linear light, whatever the recipe crops.
{
  const sample = buildRollSample(base, settings, { tileMax: 160, fieldTransfer: 'rec709' });
  const cells = sample.__fieldCells;
  assert.ok(cells, 'a sample built with the base\'s curve carries the cells');
  assert.equal(cells.transfer, 'rec709');
  assert.deepEqual([cells.width, cells.height], [48, 32], 'the long side takes the long grid');
  assert.ok(cells.data instanceof Float32Array && cells.data.length === 48 * 32 * 4);
  const { toLinear } = transferCurve('rec709');
  const left = cells.data[(16 * 48 + 2) * 4 + 1]; const right = cells.data[(16 * 48 + 45) * 4 + 1];
  assert.ok(Math.abs(left - toLinear(0.3 + 0.4 * 2.5 / 48)) < 0.01, `left cell ${left}`);
  assert.ok(Math.abs(right - toLinear(0.3 + 0.4 * 45.5 / 48)) < 0.01, `right cell ${right}`);
  assert.deepEqual(base.__image16.data, before16, 'the base is only read');
  assert.equal('__fieldCells' in base, false, 'the base gains no fields');

  // A turned or mirrored recipe does not move them: the map is the base's.
  const turned = buildRollSample(base, { rotationAngle: 180, mirrored: true, cropRegion: null }, { tileMax: 160, fieldTransfer: 'rec709' });
  assert.deepEqual(turned.__fieldCells.data, cells.data);

  // To the page from the roll-frame worker: one more plane, transferred once.
  const transfers = new Set();
  const packed = packRollSample(sample, transfers);
  assert.ok(transfers.has(cells.data.buffer), 'the cells travel by transfer');
  assert.equal(packed.__fieldCells.transfer, 'rec709');
  const restored = restoreRollSample(structuredClone(packed), { toImageData: (data, width, height) => ({ data, width, height }) });
  assert.deepEqual(restored.__fieldCells.data, cells.data);
  assert.equal(restored.__fieldCells.transfer, 'rec709');
  assert.deepEqual([restored.__fieldCells.width, restored.__fieldCells.height], [48, 32]);

  // Spilled to IndexedDB and read back as stored.
  const stored = structuredClone(serializableSample(sample));
  assert.deepEqual(stored.__fieldCells.data, cells.data);
  assert.equal(stored.__fieldCells.transfer, 'rec709');
  assert.equal('__fieldCells' in serializableSample({ ...sample, __fieldCells: null }), false);

  // The sample cache counts them.
  const cache = createRollSampleCache(64 * 1024 * 1024);
  cache.put('with', sample);
  const withCells = cache.bytes;
  cache.clear();
  cache.put('without', { ...sample, __fieldCells: null });
  assert.equal(withCells - cache.bytes, cells.data.byteLength);
}

// Without a curve (a caller that measures nothing on the roll) there are none,
// and a sample that carries none restores to none.
{
  const sample = buildRollSample(base, settings, { tileMax: 160 });
  assert.equal(sample.__fieldCells, null);
  const packed = packRollSample(sample, new Set());
  assert.equal(packed.__fieldCells, null);
  assert.equal(restoreRollSample(packed, { toImageData: (data, width, height) => ({ data, width, height }) }).__fieldCells, null);
  // Whatever a worker of another build posts is checked, never trusted.
  const bogus = { ...packed, __fieldCells: { width: 48, height: 32, data: new Float32Array(7), transfer: 'rec709' } };
  assert.equal(restoreRollSample(bogus, { toImageData: (data, width, height) => ({ data, width, height }) }).__fieldCells, null);
}

// The sample's own pixels do not depend on the cells: they feed recipes and exports.
{
  const plain = buildRollSample(base, settings, { tileMax: 160 });
  const withCells = buildRollSample(base, settings, { tileMax: 160, fieldTransfer: 'srgb' });
  assert.deepEqual(withCells.data, plain.data);
  assert.deepEqual(withCells.__image16?.data, plain.__image16?.data);
  assert.deepEqual(withCells.__tileWorking.data, plain.__tileWorking.data);
  assert.equal(withCells.__fieldCells.transfer, 'srgb');
}

console.log('rollSample.test.mjs passed');
