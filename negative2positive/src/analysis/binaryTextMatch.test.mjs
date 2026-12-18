import assert from 'node:assert/strict';
import { binaryTextColumns, mayMatchBinaryText } from './binaryTextMatch.js';
import { edgeTextTemplate, normalizedCorrelation, readEdgeTextLine } from './filmEdgeText.js';

function columns(data) {
  return binaryTextColumns({ width: data.length / 7, data });
}

assert.deepEqual(columns([1, 1, 1, 0, 1, 0, 1]), Uint8Array.of(87));
for (const invalid of [1.1, 0.5, -1, NaN, Infinity, undefined]) {
  assert.equal(columns([1, 1, 1, invalid, 1, 0, 1]), null);
}
assert.equal(binaryTextColumns({ width: 2, data: new Float32Array(13) }), null);
assert.ok(mayMatchBinaryText(null, Uint8Array.of(0)));
assert.ok(mayMatchBinaryText(Uint8Array.of(0), null));
assert.equal(mayMatchBinaryText(Uint8Array.of(0), Uint8Array.of(1)), false);

// Independent comparison against the original exhaustive correlation. Include
// left/right endpoints, near misses, dense and sparse windows, and texture.
let seed = 0x1982;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / (2 ** 32);
}
let matches = 0, rejected = 0, near = 0;
for (let trial = 0; trial < 6000; trial++) {
  const width = 1 + (trial % 72);
  const extra = trial % 11;
  const offset = [0, extra, Math.floor(random() * (extra + 1))][trial % 3];
  const density = [0.04, 0.3, 0.5, 0.8, 0.96][trial % 5];
  const word = Uint8Array.from({ length: width * 7 }, () => Number(random() < density));
  const line = Uint8Array.from({ length: (width + extra) * 7 }, () => Number(random() < 0.5));
  const crop = new Uint8Array(word.length);
  const damage = [0, 0.005, 0.024, 0.03, 0.04, 0.13, 0.45][trial % 7];
  for (let y = 0; y < 7; y++) {
    for (let i = 0; i < width; i++) {
      line[y * (width + extra) + offset + i] = word[y * width + i] ^ Number(random() < damage);
    }
  }
  let best = 0;
  for (let x = 0; x <= extra; x++) {
    for (let y = 0; y < 7; y++) {
      const start = y * (width + extra) + x;
      crop.set(line.subarray(start, start + width), y * width);
    }
    best = Math.max(best, normalizedCorrelation(crop, word));
  }
  const keep = mayMatchBinaryText(columns(line), columns(word));
  if (best >= 0.9) {
    assert.ok(keep, 'lost a possible match at trial ' + trial);
    matches++;
    if (best >= 0.94 && best < 0.95) near++;
  }
  if (!keep) rejected++;
}
assert.ok(matches > 1000 && rejected > 1000 && near > 20);

// Fractional intensities force the exhaustive path, but scaling a whole
// line by a positive constant does not change a correlation score.
const input = edgeTextTemplate('KODAK  ●■×  PORTRA 400    18A');
const result = readEdgeTextLine(input);
assert.equal(result.year, 1982);
assert.equal(result.filmName, 'KODAK PORTRA 400');
assert.equal(result.frameNumber, '18A');
assert.deepEqual(readEdgeTextLine({ ...input, data: input.data.map(v => v * 0.5) }), result);
assert.equal(readEdgeTextLine({ width: 1600, data: new Float32Array(1600 * 7) },
  { cv: { matchTemplate() {}, matFromArray() { assert.fail('impossible word reached OpenCV'); } } }), null);
console.log('Binary rebate text: %d supported matches, %d near cutoff, %d screened, stock/year/frame preserved', matches, near, rejected);

// Compare the actual OpenCV score, position-dependent frame number and
// classification with and without the prefilter. An epsilon takes the
// non-binary path yet disappears on conversion to the same CV_32F input.
const { loadOpenCv } = await import('../../../scripts/opencv-node.mjs');
for (const variant of ['simd', 'scalar']) {
  const cv = await loadOpenCv(variant);
  let accepted = 0, skipped = 0;
  for (const text of ['KODAK  ●■×  PORTRA 400    18A', '12    ILFORD HP5', 'FUJI SUPERIA 200    22',
    'LEICA MONOPAN 50     02', '      DELTA 3200', 'ULTRAMAX 400', 'NOT A FILM', '  KODAK  ▲■●']) {
    for (const flips of [0, 1, 4, 9, 50, 120]) {
      const line = edgeTextTemplate(text);
      for (let k = 0; k < flips; k++) line.data[Math.floor(random() * line.data.length)] ^= 1;
      const reference = Float64Array.from(line.data);
      reference[reference.indexOf(1)] += Number.EPSILON;
      assert.equal(columns(reference), null);
      assert.deepEqual(Float32Array.from(reference), line.data);
      const full = readEdgeTextLine({ ...line, data: reference }, { cv });
      const screened = readEdgeTextLine(line, { cv });
      assert.deepEqual(screened, full, variant + ' ' + text + ' with ' + flips + ' flipped cells');
      if (screened) accepted++;
      else skipped++;
    }
  }
  assert.ok(accepted >= 10 && skipped >= 10);
  console.log('OpenCV %s: %d recognitions and %d non-matches unchanged', variant, accepted, skipped);
}
