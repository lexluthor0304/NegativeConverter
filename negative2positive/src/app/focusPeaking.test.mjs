// Standalone Node test for focusPeaking.js - run with:
// node negative2positive/src/app/focusPeaking.test.mjs

import assert from 'node:assert/strict';
import { focusPeakingMask, paintFocusPeaking, FOCUS_PEAKING_THRESHOLD } from './focusPeaking.js';

const W = 96, H = 64;
function frame(value) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = Math.max(0, Math.min(255, Math.round(value(x, y))));
    data.set([v, v, v, 255], (y * W + x) * 4);
  }
  return data;
}
// A low-contrast negative, tones 90 to 150: bars with sharp edges every
// eight pixels, and the same picture out of focus (a slow wave).
const bars = (soft) => frame((x) => 120 + 30 * (soft ? Math.sin(x * 2 * Math.PI / 64) : (Math.floor(x / 8) % 2 ? 1 : -1)));

const sharp = focusPeakingMask(bars(false), W, H);
const blurred = focusPeakingMask(bars(true), W, H);
assert.ok(sharp.count > 0, 'sharp edges light up on a low-contrast frame');
assert.equal(blurred.count, 0, 'the same picture out of focus lights nothing');
// Lit pixels are at the edges (x % 16 near 0 or 8), nowhere else.
for (let i = 0; i < sharp.mask.length; i++) {
  if (sharp.mask[i]) assert.ok([0, 7].includes((i % W) % 8), `lit at column ${i % W}`);
}
// The border pixels have no two neighbours and stay dark.
assert.equal(sharp.mask[0], 0);

// Nothing to focus on: a flat frame, and its noise.
assert.equal(focusPeakingMask(frame(() => 128), W, H).count, 0);
assert.equal(focusPeakingMask(frame((x, y) => 128 + ((x * 7 + y * 13) % 5)), W, H).count, 0, 'noise on a blank light table is not detail');
assert.equal(focusPeakingMask(new Uint8ClampedArray(16), 2, 2).count, 0);
assert.ok(focusPeakingMask(bars(false), W, H, { threshold: 5 }).count === 0 && FOCUS_PEAKING_THRESHOLD < 1);

// Painting: onto a picture half the size, in the colour, leaving other pixels.
{
  const target = { data: new Uint8ClampedArray((W / 2) * (H / 2) * 4).fill(10), width: W / 2, height: H / 2 };
  paintFocusPeaking(target, sharp, [255, 48, 48]);
  let lit = 0, untouched = 0;
  for (let p = 0; p < target.data.length; p += 4) {
    if (target.data[p] === 255 && target.data[p + 1] === 48) lit++;
    else { assert.equal(target.data[p], 10); untouched++; }
  }
  assert.ok(lit > 0 && untouched > 0);
  const same = { data: new Uint8ClampedArray(16).fill(10), width: 2, height: 2 };
  paintFocusPeaking(same, blurred);
  assert.ok(same.data.every((v) => v === 10), 'an empty mask paints nothing');
}

console.log('focusPeaking.test.mjs passed');
