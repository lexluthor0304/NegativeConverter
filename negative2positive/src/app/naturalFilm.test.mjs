// node negative2positive/src/app/naturalFilm.test.mjs
// The irregularities of real film stay within what was measured on real
// negatives (docs/film-edge-rendering.md, "Natural film"), are the same for
// the same key, and differ between frames and rolls.
import assert from 'node:assert/strict';
import { NATURAL_FILM, naturalRoll, naturalFrame, gateInsetMm, gateMask, holeJitterMm, printDensityAt, printSlotShiftMm, cutEndMm, lineNoise } from './naturalFilm.js';

const edgeOf = (i, extra = {}) => ({ style: ['ilford', 'kodakColor', 'fujiColor', 'custom'][i % 4], text: `ROLL ${i}`, rollSeed: i % 3 ? `roll-${i}|2026-11-0${i % 9}` : '', natural: 1, ...extra });

assert.equal(naturalRoll(edgeOf(0, { natural: 0 })), null, 'strength 0: nothing');
assert.equal(naturalRoll(edgeOf(0, { natural: undefined })), null, 'a setting without it: nothing');
assert.deepEqual(naturalRoll(edgeOf(5)), naturalRoll(edgeOf(5)), 'the same roll draws the same');
assert.notDeepEqual(naturalRoll(edgeOf(5)), naturalRoll(edgeOf(6)), 'another roll draws its own');

const eps = 1e-12;
for (let i = 0; i < 400; i++) {
  const roll = naturalRoll(edgeOf(i));
  assert.ok(Math.abs(roll.offsetYMm) <= NATURAL_FILM.gateOffsetMm + eps);
  assert.ok(Math.abs(roll.phaseMm) <= NATURAL_FILM.phaseRollMm + eps);
  assert.ok(Math.abs(roll.printShiftYMm) <= NATURAL_FILM.printShiftYMm + eps);
  assert.ok(Math.abs(roll.printShiftXMm) <= NATURAL_FILM.printShiftXMm + eps);
  assert.ok(roll.printBlur >= 1 && roll.printBlur <= NATURAL_FILM.printBlur[1] + eps);
  assert.equal(roll.holeRadiusMm, NATURAL_FILM.holeRadiusMm);
  for (const r of roll.corners) assert.ok(r >= 0 && r <= NATURAL_FILM.gateCornerMaxMm + eps);
  const edge = roll.edgeHalfMm * 0.8516;
  assert.ok(edge >= NATURAL_FILM.gateEdgeMm[0] - eps && edge <= NATURAL_FILM.gateEdgeMm[1] + eps, 'gate edge 20-80 % as measured');
  for (let n = 0; n < 40; n += 7) {
    const frame = naturalFrame(roll, n);
    assert.ok(Math.abs(frame.phaseMm - roll.phaseMm) <= NATURAL_FILM.phaseFrameMm + eps);
    assert.ok(Math.abs(frame.offsetYMm - roll.offsetYMm) <= NATURAL_FILM.gateWanderMm + eps);
    for (let side = 0; side < 4; side++) for (let t = 0; t < 36; t += 0.37) {
      const inset = gateInsetMm(roll, n, side, t);
      assert.ok(inset >= NATURAL_FILM.gateInsetMm - NATURAL_FILM.gateWaveLongMm - NATURAL_FILM.gateWaveShortMm - eps);
      assert.ok(inset <= NATURAL_FILM.gateInsetMm + NATURAL_FILM.gateWaveLongMm + NATURAL_FILM.gateWaveShortMm + eps);
    }
    const hole = holeJitterMm(roll, n * 8 + 3, n % 2);
    assert.ok(Math.abs(hole.x) <= 3 * NATURAL_FILM.holeJitterXMm + eps && Math.abs(hole.y) <= 3 * NATURAL_FILM.holeJitterYMm + eps, 'holes within three deviations of their grid');
    const density = printDensityAt(roll, n * 38 + 5);
    assert.ok(Math.abs(density - 1) <= NATURAL_FILM.printDensity + eps);
    assert.ok(Math.abs(printSlotShiftMm(roll, n) - roll.printShiftYMm) <= NATURAL_FILM.printSlotYMm + eps);
    const cut = cutEndMm(roll, n, n % 2, 0.6);
    assert.ok(cut.top >= 0 && cut.bottom >= 0 && cut.top <= 0.6 + eps && cut.bottom <= 0.6 + eps, 'a cut never reaches the picture');
    assert.ok(Math.abs(cut.top - cut.bottom) <= 34.98 * Math.tan(NATURAL_FILM.cutTiltDeg * Math.PI / 180) + 1e-9, 'a cut within its angle of square');
  }
}

// Hole jitter: about the measured spread (0.004 mm across, 0.002 along the
// rows' height), different from hole to hole.
{
  const roll = naturalRoll(edgeOf(1));
  const xs = Array.from({ length: 4000 }, (_, i) => holeJitterMm(roll, i, i % 2).x);
  const sd = Math.sqrt(xs.reduce((a, x) => a + x * x, 0) / xs.length);
  assert.ok(Math.abs(sd - NATURAL_FILM.holeJitterXMm) < 0.001, `hole spread ${sd.toFixed(4)} mm`);
  assert.notEqual(xs[0], xs[2]);
}

// Smooth noise: continuous, within [-1, 1].
for (let t = -3; t < 3; t += 0.013) {
  const a = lineNoise(77, t), b = lineNoise(77, t + 1e-6);
  assert.ok(Math.abs(a) <= 1 && Math.abs(a - b) < 1e-4);
}

// The gate: nothing deeper than its band, film at the very edge, round corners.
{
  const roll = naturalRoll(edgeOf(2));
  for (const pxPerMm of [8, 40, 83, 264]) {
    const width = Math.round(36 * pxPerMm), height = Math.round(24 * pxPerMm);
    const mask = gateMask(roll, 12, width, height, pxPerMm);
    assert.equal(mask.depth, Math.floor(NATURAL_FILM.gateBandMm * pxPerMm));
    // Deeper than the band the photo is the photo.
    for (let y = mask.depth; y < height - mask.depth; y += Math.max(1, Math.floor(height / 37))) {
      for (const x of [mask.depth, mask.depth + 1, width - 1 - mask.depth]) assert.equal(mask.film(x, y), 0, `${pxPerMm} px/mm: ${x},${y}`);
    }
    for (let x = mask.depth; x < width - mask.depth; x += Math.max(1, Math.floor(width / 41))) {
      for (const y of [mask.depth, height - 1 - mask.depth]) assert.equal(mask.film(x, y), 0, `${pxPerMm} px/mm: ${x},${y}`);
    }
    // The diagonal into each corner leaves the band with film 0.
    for (const [cx, cy, sx, sy] of [[0, 0, 1, 1], [width - 1, 0, -1, 1], [width - 1, height - 1, -1, -1], [0, height - 1, 1, -1]]) {
      assert.equal(mask.film(cx + sx * mask.depth, cy + sy * mask.depth), 0);
      if (pxPerMm >= 40) assert.ok(mask.film(cx, cy) > 200, 'the corner pixel is film');
    }
    if (pxPerMm >= 40) {
      // A corner is round: on the diagonal the gate's shadow reaches further than on a side.
      const k = Math.round(0.07 * pxPerMm);
      const corner = mask.film(k, k), side = mask.film(k, Math.floor(height / 2));
      assert.ok(corner > side, `round corner (${corner} > ${side})`);
    }
  }
  // A side that is no gate (a neighbour's cut) stays the picture's.
  const open = gateMask(roll, 12, 400, 600, 25, [true, true, true, false]);
  for (let y = 10; y < 590; y += 13) assert.equal(open.film(0, y), 0);
  assert.ok(open.film(399, 300) > 0);
}

console.log('naturalFilm.test.mjs passed');
