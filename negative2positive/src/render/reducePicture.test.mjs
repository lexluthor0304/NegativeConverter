import assert from 'node:assert/strict';
import { reducePicture, TILE_SIDE } from './reducePicture.js';

let seed = 0x2345;
const random = () => ((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0) >>> 0) / 2 ** 32;
function image(width, height, Type = Uint8ClampedArray, offset = 0) {
  const length = width * height * 4;
  const data = new Type(new ArrayBuffer((offset + length) * Type.BYTES_PER_ELEMENT), offset * Type.BYTES_PER_ELEMENT, length);
  for (let i = 0; i < length; i++) data[i] = Math.floor(random() * 256);
  return { width, height, data };
}
// What the reduction means, pixel by pixel.
function plain({ width: w, height: h, data }, maxSize, across) {
  const scale = Math.min(1, maxSize / Math.max(w, h));
  const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) {
    let sum = 0;
    for (let j = 0; j < across; j++) for (let k = 0; k < across; k++) {
      const sx = across === 1 ? Math.floor(x / scale) : Math.floor((x * across + k + .5) / across * w / width);
      const sy = across === 1 ? Math.floor(y / scale) : Math.floor((y * across + j + .5) / across * h / height);
      sum += data[(Math.min(h - 1, sy) * w + Math.min(w - 1, sx)) * 4 + c];
    }
    out[(y * width + x) * 4 + c] = sum / across ** 2;
  }
  return { width, height, data: out };
}
const same = (actual, expected, label) => {
  assert.deepEqual([actual.width, actual.height], [expected.width, expected.height], label);
  assert.ok(actual.data instanceof Uint8ClampedArray);
  assert.ok(Buffer.from(actual.data.buffer).equals(Buffer.from(expected.data.buffer)), `${label}: bytes`);
};

for (const [w, h] of [[1, 1], [3, 5], [143, 97], [384, 384], [385, 256], [600, 401], [401, 600], [1, 1000], [1000, 1], [2458, 1626]]) {
  const source = image(w, h), before = source.data.slice();
  for (const maxSize of [1, 17, 144, TILE_SIDE, 5000]) {
    const across = Math.min(4, Math.max(1, Math.round(Math.max(w, h) / maxSize)));
    same(reducePicture(source, maxSize), plain(source, maxSize, across), `${w}x${h}@${maxSize}`);
  }
  assert.ok(Buffer.from(source.data).equals(Buffer.from(before)), 'the source keeps its pixels');
}
// Bytes of another view, or at an odd address, give the same picture.
{
  const source = image(300, 211);
  for (const maxSize of [144, 300]) {
    const expected = reducePicture(source, maxSize);
    same(reducePicture({ ...source, data: new Uint8Array(source.data) }, maxSize), expected, 'Uint8Array');
    const odd = new Uint8ClampedArray(new ArrayBuffer(source.data.length + 1), 1);
    odd.set(source.data);
    same(reducePicture({ ...source, data: odd }, maxSize), expected, 'odd address');
  }
}
// Fine texture becomes its mean: a sample would make a pattern of its own.
{
  const w = 1200, h = 800, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set((i % w + (i / w | 0)) % 2 ? [220, 220, 220, 255] : [20, 20, 20, 255], i * 4);
  const tile = reducePicture({ width: w, height: h, data });
  const greens = Array.from({ length: tile.width * tile.height }, (_, i) => tile.data[i * 4 + 1]);
  assert.ok(Math.max(...greens) - Math.min(...greens) <= 90, 'a checkerboard turns grey');
}
// The reads are bounded: a stand-in the size of a screen is a plain sample, whatever the frame.
{
  const large = image(4243, 2828);
  same(reducePicture(large, 1200), plain(large, 1200, 1), 'a stand-in');
  const times = [];
  for (let run = 0; run < 7; run++) { const start = performance.now(); reducePicture(large); times.push(performance.now() - start); }
  console.log(`reducePicture: a tile of a 12 MP frame takes ${times.sort((a, b) => a - b)[3].toFixed(1)} ms`);
}
console.log('reducePicture: means of what each pixel covers, within a bound');
