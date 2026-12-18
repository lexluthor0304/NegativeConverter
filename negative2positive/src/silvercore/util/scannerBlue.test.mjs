import assert from 'node:assert/strict';
import { scannerBlueEstimate, quietScannerBlue } from './scannerBlue.js';

function scan(width, height, { weak = true, noise = 270, linked = true } = {}) {
  const data = new Uint16Array(width * height * 4);
  let seed = 420;
  const jitter = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - .5);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
    const g = 12000 + Math.round(x * 25000 / width) + (x >= width / 2 ? 7500 : 0);
    const b = linked ? (weak ? 27000 + g / 4 : g) : 35000 + 4500 * jitter();
    data[i] = g + Math.round(200 * jitter());
    data[i + 1] = g;
    data[i + 2] = Math.round(b + jitter() * 2 * noise);
    data[i + 3] = (x + y) % 17 ? 65535 : 0;
  }
  return { width, height, data };
}

// An independent direct box calculation, on the untouched input. Check all
// four corners, partial windows, the ring wrap and the last delayed rows.
function direct({ width: w, height: h, data: src }, { slope, edge, radius, sigma }) {
  const out = src.slice(), gain = Math.round(256 * slope);
  const at = (x, y) => 4 * (w * y + x);
  const residual = i => src[i + 2] - Math.floor((gain * src[i + 1] + 128) / 256);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const p = at(x, y), b = src[p + 2];
    if (!b || b === 65535) continue;
    let diff = 0;
    for (const step of [-4, 4, -4 * w, 4 * w]) diff = Math.max(diff, Math.abs(src[p + 1] - src[p + 1 + step]));
    if (diff >= edge) continue;
    let s = 0, q = 0, n = 0;
    for (let yy = Math.max(0, y - radius); yy <= Math.min(h - 1, y + radius); yy++) {
      for (let xx = Math.max(0, x - radius); xx <= Math.min(w - 1, x + radius); xx++) {
        const v = residual(at(xx, yy));
        s += v; q += v * v; n++;
      }
    }
    const mu = s / n;
    const strength = Math.min(1, 3.5 * sigma * sigma / Math.max(1, q / n - mu * mu));
    const k = .9 * strength * strength * Math.min(1, 3 * (1 - diff / edge));
    out[p + 2] = Math.round(Math.max(0, Math.min(65535, b + (mu - residual(p)) * k)));
  }
  return out;
}

for (const width of [241, 4801, 8101]) {
  const image = scan(width, 103);
  const p = scannerBlueEstimate(image);
  assert.ok(p && Math.abs(p.slope - .25) < .01);
  const { data, height } = image;
  const i = 4 * (21 * width + 25);
  data[i + 2] = 0;
  data[i + 6] = 65535;
  // Sharp blue-only detail with no corresponding change in green.
  for (let y = 30; y < 45; y++) for (let x = 30; x < 45; x++) data[4 * (y * width + x) + 2] += 15000;
  const expected = direct(image, scannerBlueEstimate(image));
  const before = data.slice();
  assert.ok(quietScannerBlue(image));
  assert.deepEqual(data, expected);
  let original = 0, filtered = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = 4 * (y * width + x);
    assert.ok(data[offset] === before[offset] && data[offset + 1] === before[offset + 1] &&
      data[offset + 3] === before[offset + 3], 'red, green and alpha must be exact');
    const b = offset + 2;
    if (Math.abs(x - width / 2) < 1 || before[b] === 0 || before[b] === 65535) assert.equal(data[b], before[b]);
    if (x === 30 && y >= 30 && y < 45) assert.ok(Math.abs(data[b] - before[b]) < 3, 'keep blue transitions');
    if (x < 70 || Math.abs(x - width / 2) < 10) continue;
    const truth = 27000 + data[offset + 1] / 4;
    original += (before[b] - truth) ** 2;
    filtered += (data[b] - truth) ** 2;
  }
  assert.ok(filtered / original < .25, 'expected a clear reduction in simulated blue noise');
}

for (const image of [scan(64, 64), scan(400, 300, { noise: 0 }),
  scan(400, 300, { weak: false }), scan(400, 300, { linked: false })]) {
  const before = image.data.slice();
  assert.equal(quietScannerBlue(image), false);
  assert.deepEqual(image.data, before);
}
console.log('Scanner noise: all three window sizes match, thin blue restored, strong channels and colour edges preserved');
