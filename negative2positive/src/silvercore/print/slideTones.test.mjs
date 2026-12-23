// How a positive came in: what looks finished stays as it is; a dark scan of a slide is lifted, and its cast lowered.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { analyzePositive, applyPositiveAnalysis } from '../engine/PositiveProcessing.js';
import { readSlide, slideStatistics } from './slideTones.js';

globalThis.ImageData ??= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
const UPNG = createRequire(import.meta.url)('upng-js');

// Six finished photographs, three beside each other in two rows.
const sheet = UPNG.decode(new Uint8Array(readFileSync(new URL('../../../test-fixtures/six-photographs.png', import.meta.url))).buffer);
const pixels = new Uint8Array(UPNG.toRGBA8(sheet)[0]);
const WIDE = sheet.width / 3, HIGH = sheet.height / 2, photos = [];
for (let n = 0; n < 6; n++) {
  const left = (n % 3) * WIDE, top = Math.floor(n / 3) * HIGH, data = new Uint16Array(WIDE * HIGH * 4);
  for (let y = 0; y < HIGH; y++) for (let x = 0; x < WIDE; x++) for (let c = 0; c < 4; c++) data[(y * WIDE + x) * 4 + c] = pixels[((top + y) * sheet.width + left + x) * 4 + c] * 257;
  photos.push({ width: WIDE, height: HIGH, data });
}
assert.equal(photos.length, 6);

const decode = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), encode = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const scanOf = (photo, stops, gains) => ({ ...photo, data: photo.data.map((v, i) => (i % 4 === 3 ? v : Math.min(65535, Math.round(encode(decode(v / 65535) * 2 ** -stops) * gains[i % 4] * 65535)))) });
const off = (a, b) => { let sum = 0; a.data.forEach((v, i) => { sum += Math.abs(v - b.data[i]); }); return sum / a.data.length / 257; };
const developed = (photo, params) => { const image = { ...photo, data: new Uint16Array(photo.data) }; applyPositiveAnalysis(image, analyzePositive(image, params)); return image; };
const careful = { positiveMode: 'correct', slide: true, borderBuffer: 0 };

for (const [n, photo] of photos.entries()) {
  assert.ok(off(developed(photo, careful), photo) < 2.5, `finished picture ${n} is moved by ${off(developed(photo, careful), photo).toFixed(2)} codes of 255`);
}
const total = (list) => list.reduce((sum, value) => sum + value, 0);
assert.ok(total(photos.map((photo) => off(developed(photo, careful), photo))) < 0.5 * total(photos.map((photo) => off(developed(photo, { ...careful, slide: false }), photo))),
  'finished pictures are moved far less than by the reading before');

// A stop and a half too dark, under a warm light.
const dark = photos.map((photo) => scanOf(photo, 1.5, [1.06, 1, 0.94]));
for (const [n, scan] of dark.entries()) {
  const before = off(scan, photos[n]), after = off(developed(scan, careful), photos[n]);
  assert.ok(after < before * 0.75, `dark scan ${n}: off by ${after.toFixed(1)} after, ${before.toFixed(1)} before`);
  const { wb, gain } = analyzePositive(scan, careful);
  assert.ok(gain > 1.5 && gain <= 3, `dark scan ${n} is lifted: ${gain}`);
  assert.equal(Math.max(...wb), 1, 'no channel is pushed into clipping');
}
assert.ok(total(dark.map((scan) => { const { wb } = analyzePositive(scan, careful); return Math.log(wb[0] / wb[2]); })) < 0, 'red goes down against blue');

// Black, white and the order of the tones stay.
const ramp = { width: 256, height: 1, data: Uint16Array.from({ length: 1024 }, (_, i) => (i % 4 === 3 ? 65535 : (i >> 2) * 257)) };
applyPositiveAnalysis(ramp, { gain: 2.4, wb: [1, 1, 1] });
assert.equal(ramp.data[0], 0);
assert.equal(ramp.data[1020], 65535);
for (let i = 4; i < 1024; i += 4) assert.ok(ramp.data[i] >= ramp.data[i - 4]);

// A black and white slide keeps its one grey; too small a picture is left alone.
const grey = dark[0].data.map((v, i, all) => (i % 4 === 3 ? v : all[i - i % 4 + 1]));
assert.deepEqual(analyzePositive({ ...dark[0], data: grey }, { ...careful, monochrome: true }).wb, [1, 1, 1]);
assert.equal(slideStatistics(new Uint8Array(400)), null);
assert.deepEqual(readSlide(new Uint8Array(400)), { gain: 1, wb: [1, 1, 1] });
assert.deepEqual(analyzePositive(null, { ...careful, positiveMode: 'edit' }), { gain: 1, wb: [1, 1, 1] }, 'Edit only reads nothing');
console.log('slideTones: finished pictures stay, dark scans are lifted, tones keep their order');
