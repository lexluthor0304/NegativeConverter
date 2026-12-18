import assert from 'node:assert/strict';
import { scanTiff } from '../../test-fixtures/tiffScan.mjs';
import { decodeTiffBuffer } from './tiffFileLoader.js';
import { encodeTiffBlob } from '../workers/imageEncoders.js';
import { shortEntry } from '../workers/tiffWriter.js';
import { P3_PROFILE } from '../silvercore/color/profiles.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};

// Non-aligned right and bottom edges, an incomplete last strip and separate
// planes. Compare every sample against the source, including low bytes.
for (const depth of [8, 16]) for (const channels of [1, 2, 3, 4]) {
  const w = 35, h = 23;
  const max = depth === 8 ? 255 : 65535;
  const source = Array.from({ length: w * h * channels }, (_, i) => ((i * 2281) ^ (i >> 3)) & max);
  const grey = channels < 3;
  const expected = [];
  for (let i = 0; i < source.length; i += channels) {
    const a = channels % 2 ? max : source[i + channels - 1];
    if (grey) expected.push(source[i], source[i], source[i], a);
    else expected.push(source[i], source[i + 1], source[i + 2], a);
  }
  for (const tile of [0, 16]) for (const planar of [false, true]) for (const compression of [1, 8]) {
    const encoded = scanTiff(source, w, h, {
      depth, channels, tile, planar, strip: 7, compression, photo: grey ? 1 : 2,
      alpha: channels % 2 ? null : 2, profile: grey ? null : P3_PROFILE,
    });
    const scan = decodeTiffBuffer(encoded);
    assert.deepEqual([scan.width, scan.height], [w, h]);
    assert.deepEqual(scan.__iccProfile, grey ? undefined : P3_PROFILE);
    assert.equal(Boolean(scan.__image16), depth === 16);
    if (depth === 16) assert.deepEqual([...scan.__image16.data], expected);
    assert.deepEqual([...scan.data], expected.map(v => depth === 8 ? v : v >>> 8));
  }
}
const orientations = [
  [1,2,3,4,5,6], [3,2,1,6,5,4], [6,5,4,3,2,1], [4,5,6,1,2,3],
  [1,4,2,5,3,6], [4,1,5,2,6,3], [6,3,5,2,4,1], [3,6,2,5,1,4],
];
for (const [index, order] of orientations.entries()) {
  const tiff = scanTiff([1,2,3,4,5,6], 3, 2, { channels: 1, photo: 0, orientation: index + 1 });
  const scan = decodeTiffBuffer(tiff);
  assert.deepEqual([scan.width, scan.height], index < 4 ? [3,2] : [2,3]);
  assert.deepEqual([...scan.__image16.data], order.flatMap(i => [65535-i, 65535-i, 65535-i, 65535]));
}
const transparency = new Uint8ClampedArray([97, 209, 41, 3, 32, 42, 55, 0]);
for (const bits of [8, 16]) {
  const file = await encodeTiffBlob(transparency, 2, 1, bits).arrayBuffer();
  assert.deepEqual(decodeTiffBuffer(file).data, transparency, 'straight alpha tag and values');
}
const premultiplied = scanTiff([16, 32, 48, 85], 1, 1, { depth: 8, channels: 4, alpha: 1 });
assert.deepEqual([...decodeTiffBuffer(premultiplied).data], [48, 96, 144, 85]);

// The RGBA fallback handles palette data. Odd last strips are top-down.
const lut = new Array(768).fill(0);
lut[1] = 65535; lut[258] = 65535; lut[515] = 65535;
const indexed = scanTiff([1,2,3], 1, 3, { channels: 1, depth: 8, photo: 3, strip: 2, extra: [shortEntry(320, lut)] });
assert.deepEqual([...decodeTiffBuffer(indexed).data], [255,0,0,255, 0,255,0,255, 0,0,255,255]);

const bad = scanTiff([12,34,56], 1, 1);
assert.throws(() => decodeTiffBuffer(bad.slice(0, -3)), /TIFF/);
assert.throws(() => decodeTiffBuffer(new Uint8Array(9)), /TIFF/);
assert.throws(() => decodeTiffBuffer(scanTiff([123], 1, 1, { photo: 32803, channels: 1 })), /Unsupported/);
console.log('TIFF exact scan samples, planes, tiles, strips, profiles, greys, orientations and alpha passed');
