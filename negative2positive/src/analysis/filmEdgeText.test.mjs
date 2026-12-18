import assert from 'node:assert/strict';
import { bandMedian, edgeTextTemplate, normalizedCorrelation, readEdgeTextLine, readTextInBands } from './filmEdgeText.js';
const monopan = readEdgeTextLine(edgeTextTemplate('LEICA      MONOPAN 50'));
assert.equal(monopan.filmName, 'LEICA MONOPAN 50');
assert.equal(monopan.filmKind, 'bw');
assert.equal(monopan.frameNumber, null);
assert.equal(readEdgeTextLine(edgeTextTemplate('LEICA  12')), null);
const template = edgeTextTemplate('KODAK PORTRA   12A');
assert.equal(normalizedCorrelation(template.data, template.data), 1);
const result = readEdgeTextLine(template);
assert.equal(result.filmName, 'KODAK PORTRA');
assert.equal(result.frameNumber, '12A');
assert.equal(readEdgeTextLine(edgeTextTemplate('UNKNOWN 12')), null);
assert.equal(readEdgeTextLine(edgeTextTemplate('18    KODAK PORTRA 160')).frameNumber, '18', 'do not read the last digit or ISO as a frame');
assert.equal(readEdgeTextLine(edgeTextTemplate('KODAK PORTRA 160')).frameNumber, null);
assert.equal(readEdgeTextLine(edgeTextTemplate('KODAK PORTRA 160')).filmName, 'KODAK PORTRA 160');
const width = template.width + 20, rows = 15, values = new Float32Array(width * rows).fill(180);
for (let y = 0; y < 7; y++) for (let x = 0; x < template.width; x++) values[(y + 4) * width + x + 10] = template.data[y * template.width + x] ? 30 : 180;
assert.equal(readTextInBands([{ cols: width, rows, values }]).mirrorDetected, false);
const mirrored = new Float32Array(values.length);
for (let y = 0; y < rows; y++) for (let x = 0; x < width; x++) mirrored[y * width + x] = values[y * width + width - x - 1];
assert.equal(readTextInBands([{ cols: width, rows, values: mirrored }]).mirrorDetected, true);

// The typed-array median must equal the comparator sort it replaced (HEAD
// 1703835), including NaN-filled rectified lanes and plain-array callers.
const referenceMedian = values => {
  const finite = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  return finite.length ? finite[Math.floor(finite.length * 0.5)] : null;
};
let seed = 236;
const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
for (let trial = 0; trial < 400; trial++) {
  const length = trial < 6 ? trial : Math.floor(random() * 4000);
  const band = new Float32Array(length);
  const nanShare = trial % 5 === 0 ? 1 : random() * 0.6;
  for (let i = 0; i < length; i++) {
    const roll = random();
    band[i] = roll < nanShare ? NaN : roll > 0.995 ? Infinity : trial % 3 ? Math.round(random() * 255) : random() * 255;
  }
  assert.equal(bandMedian(band), referenceMedian(band), `Float32 band median, trial ${trial}`);
  const plain = Array.from(band, v => v === Infinity ? '12' : v);
  if (trial % 7 === 0) plain.push(null, undefined, 0.1 + 0.2, -Infinity);
  assert.equal(bandMedian(plain), referenceMedian(plain), `plain-array median keeps its exact doubles, trial ${trial}`);
}
for (const band of [Float32Array.of(-0, 0, -0), Float64Array.of(0, -0), Float32Array.of(0, -0, 3, NaN)]) {
  const original = band.slice();
  assert.equal(bandMedian(band), band.slice().filter(Number.isFinite).sort()[1]);
  assert.deepEqual(band, original);
}
// The reader still finds text in a band whose rectified rows are NaN.
const lane = new Float32Array(width * (rows + 6)).fill(NaN);
lane.set(values, width * 3);
const laneHit = readTextInBands([{ cols: width, rows: rows + 6, values: lane }]);
assert.equal(laneHit.filmName, 'KODAK PORTRA');
assert.equal(laneHit.frameNumber, '12A');

// The real proportional inscription is much wider than the reader's bitmap
// alphabet. Check both polarities and directions at a full rebate resolution.
{
  const { composeSprocketFrame, DEFAULT_SPROCKET_EDGE_MARKINGS, getSprocketFrameMetrics } = await import('../app/sprocketFrame.js');
  const { applyEdgeMarkingStyle } = await import('./edgeMarkingStyles.js');
  globalThis.ImageData ??= class ImageData {
    constructor(data, width, height) { Object.assign(this, { data, width, height }); }
  };
  const w = 1344, h = 896;
  const options = { edgeMarkings: { ...applyEdgeMarkingStyle(DEFAULT_SPROCKET_EDGE_MARKINGS, 'leicaMonopan'), natural: 0 } };
  const frame = composeSprocketFrame(new ImageData(new Uint8ClampedArray(w * h * 4), w, h), options);
  // The worker reads the upper rebate from the perforations out, which
  // reverses the rows. That must not trigger an automatic photo flip.
  const { createFilmEdgeReader } = await import('../workers/filmEdgeRead.js');
  const read = createFilmEdgeReader(async () => {});
  const result = await read(frame);
  assert.ok(result.geometry);
  assert.equal(result.text?.filmName, 'LEICA MONOPAN 50');
  assert.equal(result.text.mirrorDetected, false);
  const cols = frame.width, rows = getSprocketFrameMetrics(w, h, options).topY;
  const plain = new Uint8Array(cols * rows);
  for (let i = 0; i < plain.length; i++) plain[i] = frame.data[i * 4];
  for (const reverse of [false, true]) for (const upsideDown of [false, true]) {
    const band = new Uint8Array(plain.length);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const pixel = plain[(upsideDown ? rows - 1 - y : y) * cols + (reverse ? cols - 1 - x : x)];
      band[y * cols + x] = reverse ? 255 - pixel : pixel;
    }
    const hit = readTextInBands([{ cols, rows, values: band }]);
    assert.equal(hit?.filmName, 'LEICA MONOPAN 50');
    assert.equal(hit.mirrorDetected, reverse !== upsideDown);
    assert.equal(hit.polarity, reverse ? 'dark' : 'light');
    assert.equal(hit.frameNumber, null);
  }
  for (let y = 0; y < rows; y++) plain.fill(0, y * cols, y * cols + Math.floor(cols / 2));
  assert.equal(readTextInBands([{ cols, rows, values: plain }]), null, 'incomplete proportional print');
}
console.log('film edge text: bitmap and proportional lettering, frames, orientation and typed median passed');
