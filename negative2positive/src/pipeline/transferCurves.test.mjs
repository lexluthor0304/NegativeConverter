// Standalone Node test for transferCurves.js - run with:
// node negative2positive/src/pipeline/transferCurves.test.mjs

import assert from 'node:assert/strict';
import {
  ENCODE_STEPS, TRANSFER_GAMMA22, TRANSFER_REC709, TRANSFER_SRGB,
  encodeLut, linearLut16, linearLut8, normalizeTransfer, transferCurve
} from './transferCurves.js';

assert.equal(normalizeTransfer('rec709'), TRANSFER_REC709);
assert.equal(normalizeTransfer('srgb'), TRANSFER_SRGB);
assert.equal(normalizeTransfer('gamma22'), TRANSFER_GAMMA22);
assert.equal(normalizeTransfer(undefined), TRANSFER_GAMMA22, 'a map without a curve is a blank frame\'s');
assert.equal(normalizeTransfer('toString'), TRANSFER_GAMMA22, 'not a name from the prototype');

for (const name of [TRANSFER_GAMMA22, TRANSFER_SRGB, TRANSFER_REC709]) {
  const { toLinear, fromLinear } = transferCurve(name);
  assert.ok(Math.abs(toLinear(0)) < 1e-12 && Math.abs(toLinear(1) - 1) < 1e-9, `${name} ends`);
  let previous = -1;
  for (let i = 0; i <= 1000; i++) {
    const v = i / 1000; const linear = toLinear(v);
    assert.ok(linear > previous, `${name} rises`);
    previous = linear;
    assert.ok(Math.abs(fromLinear(linear) - v) < 1e-9, `${name} round trip at ${v}`);
  }
}

// sRGB: IEC 61966-2-1.
{
  const { toLinear, fromLinear } = transferCurve(TRANSFER_SRGB);
  assert.ok(Math.abs(toLinear(0.04045) - 0.04045 / 12.92) < 1e-12);
  assert.ok(Math.abs(toLinear(0.5) - 0.21404114) < 1e-7);
  assert.ok(Math.abs(fromLinear(0.18) - 0.46135613) < 1e-7);
}

// BT.709 as dcraw's gamma_curve(0.45, 4.5) writes it: a straight toe of slope
// 4.5 up to 0.018 linear, then 1.099 * L^0.45 - 0.099.
{
  const { toLinear, fromLinear } = transferCurve(TRANSFER_REC709);
  assert.ok(Math.abs(fromLinear(0.01) - 0.045) < 1e-9, 'the toe');
  assert.ok(Math.abs(fromLinear(0.018) - 0.081) < 2e-4, 'the knee');
  assert.ok(Math.abs(fromLinear(0.18) - (1.099 * Math.pow(0.18, 0.45) - 0.099)) < 2e-4);
  assert.ok(Math.abs(fromLinear(0.5) - (1.099 * Math.pow(0.5, 0.45) - 0.099)) < 2e-4);
  assert.ok(Math.abs(toLinear(0.045) - 0.01) < 1e-9);
  // What treating it as a 2.2 power would get wrong: a doubling of the light.
  const encoded = fromLinear(0.1); const doubled = fromLinear(0.2);
  const as22 = Math.pow(doubled, 2.2) / Math.pow(encoded, 2.2);
  assert.ok(Math.abs(as22 / 2 - 1) > 0.05, 'a 2.2 power misreads a doubling by more than 5 %');
}

// Tables.
for (const name of [TRANSFER_SRGB, TRANSFER_REC709]) {
  const { toLinear, fromLinear } = transferCurve(name);
  const lut16 = linearLut16(name); const lut8 = linearLut8(name);
  assert.equal(lut16.length, 65536); assert.equal(lut8.length, 256);
  assert.equal(linearLut16(name), lut16, 'built once');
  for (const code of [0, 1, 255, 4660, 32768, 65535]) assert.ok(Math.abs(lut16[code] - toLinear(code / 65535)) < 1e-6);
  for (const code of [0, 1, 128, 255]) assert.ok(Math.abs(lut8[code] - toLinear(code / 255)) < 1e-6);
  const encode = encodeLut(name);
  assert.equal(encode.length, ENCODE_STEPS + 1);
  // Interpolated, the table encodes within a tenth of a 16-bit code above the toe.
  let worst = 0;
  for (let i = 0; i < 4000; i++) {
    const linear = 0.02 + (i / 4000) * 0.98;
    const at = linear * ENCODE_STEPS; const i0 = Math.min(ENCODE_STEPS - 1, Math.floor(at)); const f = at - i0;
    worst = Math.max(worst, Math.abs((encode[i0] * (1 - f) + encode[i0 + 1] * f) - fromLinear(linear)) * 65535);
  }
  assert.ok(worst < 0.1, `${name} encode table (${worst.toFixed(3)} codes)`);
  // A code decoded and encoded again is the same code.
  for (const code of [300, 2000, 12000, 30000, 50000, 65000]) {
    const at = lut16[code] * ENCODE_STEPS; const i0 = Math.floor(at); const f = at - i0;
    assert.ok(Math.abs(Math.round((encode[i0] * (1 - f) + encode[i0 + 1] * f) * 65535) - code) <= 1, `${name} code ${code} survives`);
  }
}

console.log('transferCurves.test.mjs passed');
