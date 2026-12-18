import assert from 'node:assert/strict';
import { packRawResult } from '../codecs/rawPostDecode.js';
import { projectCropRegion } from './provisionalPhoto.js';

for (const colors of [1, 3, 4]) for (const [width, height] of [[8, 6], [9, 5], [8, 7], [7, 8], [1, 1]]) {
  const data = Uint16Array.from({ length: width * height * colors }, (_, i) => (i * 8917 + 45000) & 65535);
  const original = packRawResult({ width, height, bits: 16, colors, data }, { releaseSource: false });
  const bin = packRawResult({ width, height, bits: 16, colors, data }, { releaseSource: false, compactPreview: true });
  assert.equal(bin.width, Math.ceil(width / 2));
  assert.equal(bin.height, Math.ceil(height / 2));
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
    for (let c = 0; c < 4; c++) {
      const values = [];
      for (let j = y; j < Math.min(height, y + 2); j++) for (let i = x; i < Math.min(width, x + 2); i++) {
        values.push(original.data[4 * (j * width + i) + c]);
      }
      assert.equal(bin.data[4 * ((y >> 1) * bin.width + (x >> 1)) + c],
        Math.round(values.reduce((a, b) => a + b) / values.length));
    }
  }
}
const raw = { width: 9535, height: 6337 }, preview = { width: 2384, height: 1585 };
assert.deepEqual(projectCropRegion({ left: 0, top: 0, ...preview }, 0, preview, raw), { left: 0, top: 0, ...raw });
