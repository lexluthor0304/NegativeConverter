// The light's field from the bare light in a frame (bareLightField.js):
// which cells are bare light, what the two bands of perforations carry, and
// the maps a roll gets.
import assert from 'node:assert/strict';
import { bareLightCells, fitBareLight, estimateBareLightFields } from './bareLightField.js';

const GW = 48, GH = 32;
// A lens-like field: falloff from the centre, a slope across and along.
const fieldAt = (cx, cy, { slope = 0.2, tilt = -0.03, falloff = -0.21 } = {}) => {
  const x = ((cx + 0.5) / GW) * 2 - 1; const y = ((cy + 0.5) / GH) * 2 - 1;
  return tilt * x + slope * y + falloff * (x * x + y * y * (GH / GW) ** 2);
};
let seed = 7;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
// A frame: film (orange base, a picture) with holes of bare light in rows 2 and 29.
function frame({ light = 0.6, base = 0.05, holes = true, rows = [2, 29], field = {}, texture = 0.008 } = {}) {
  const data = new Float32Array(GW * GH * 4);
  for (let cy = 0; cy < GH; cy++) {
    for (let cx = 0; cx < GW; cx++) {
      const o = (cy * GW + cx) * 4;
      const gain = Math.exp(fieldAt(cx, cy, field));
      const hole = holes && rows.includes(cy) && cx % 3 !== 2 && cx > 2 && cx < GW - 3;
      if (hole) {
        const v = light * gain * (1 + 0.004 * (random() - 0.5));
        data[o] = v * 0.98; data[o + 1] = v; data[o + 2] = v * 1.02; data[o + 3] = texture;
      } else {
        const density = cy > 4 && cy < 27 ? 0.2 + 0.7 * random() : 1;
        const v = base * gain * density;
        data[o] = v * 2.4; data[o + 1] = v; data[o + 2] = v * 0.35; data[o + 3] = 0.03 + 0.05 * random();
      }
    }
  }
  return { width: GW, height: GH, transfer: 'rec709', data };
}
const maxError = (fit, field = {}) => {
  // Compare without the constant: the level of the light is not the field.
  const ratio = GH / GW; let worst = 0; let offset = null;
  for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
    const x = ((cx + 0.5) / GW) * 2 - 1; const y = ((cy + 0.5) / GH) * 2 - 1;
    const c = fit.coefficients;
    const value = c[1] * x + c[2] * y + c[3] * x * y + c[4] * (x * x + y * y * ratio * ratio) + c[5] * x * x * y;
    const d = value - fieldAt(cx, cy, field);
    if (offset === null) offset = d;
    worst = Math.max(worst, Math.abs(d - offset));
  }
  return worst;
};

// Bare light: the holes, not the film.
const cells = bareLightCells(frame());
assert.ok(cells && cells.length >= 50, 'the holes are found');
assert.ok(cells.every(c => c.cy === 2 || c.cy === 29), 'and nothing of the film');
const fit = fitBareLight(cells, GW, GH);
assert.ok(fit && fit.across === 'y' && fit.rms < 0.005, 'two rows of holes carry the field');
assert.ok(maxError(fit) < 0.012, `the field is recovered over the whole frame (${maxError(fit).toFixed(4)})`);

// No holes: nothing. The thinnest film is not the light.
assert.equal(bareLightCells(frame({ holes: false })), null, 'a frame of film only has no bare light');
// A step too small to be the light (unexposed film beside a picture).
assert.equal(bareLightCells(frame({ light: 0.085 })), null, 'cells a little above the film are not bare light');
// Textured bright cells (a window in the picture) are not light.
assert.equal(bareLightCells(frame({ texture: 0.08 })), null, 'bright texture is not bare light');
// One band says nothing about the slope across.
assert.equal(fitBareLight(bareLightCells(frame({ rows: [2] })), GW, GH), null, 'one row of holes carries no field');
assert.equal(fitBareLight(bareLightCells(frame({ rows: [2, 6] })), GW, GH), null, 'two rows on one side carry no field');

// A roll: the frames that agree share one map; a frame lit differently gets its own; a frame without holes takes the roll's.
const roll = [
  ...Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, cells: frame({ field: { slope: 0.2 + 0.004 * i } }) })),
  { id: 'moved', cells: frame({ field: { slope: 0.34 } }) },
  { id: 'plain', cells: frame({ holes: false }) }
];
const result = await estimateBareLightFields(roll, { idFor: i => `m${i}`, sourceFor: ids => ids.join('+') });
assert.ok(result, 'the roll has a field');
assert.equal(result.maps.length, 2, 'the roll\'s map and one of its own');
assert.equal(result.assignment.get('a0'), result.assignment.get('a4'));
assert.equal(result.assignment.get('plain'), result.assignment.get('a0'), 'a frame without holes takes the roll\'s field');
assert.notEqual(result.assignment.get('moved'), result.assignment.get('a0'), 'a frame lit differently keeps its own');
assert.equal(result.summary.evidenceFrames, 6);
assert.ok(result.summary.bareLight && result.maps.every(map => map.stats.roll && map.stats.bareLight && map.gains.length === 64 * 64 * 3 && map.transfer === 'rec709'));
// The map brightens where the light falls off: gains rise from the brightest part.
const shared = result.maps[result.assignment.get('a0')];
const gainAt = (mx, my) => shared.gains[(my * 64 + mx) * 3];
assert.ok(gainAt(0, 0) > gainAt(32, 40) && gainAt(63, 0) > gainAt(32, 40), 'corners are lifted');
assert.ok(gainAt(32, 2) > gainAt(32, 61), 'and the darker side across the film');

// Too few frames with bare light: no field.
assert.equal(await estimateBareLightFields([roll[0], roll[1], roll[6], { id: 'p2', cells: frame({ holes: false }) }]), null, 'two frames are not a roll');
// A flat light is left alone.
const flat = Array.from({ length: 4 }, (_, i) => ({ id: `f${i}`, cells: frame({ field: { slope: 0.01, tilt: 0, falloff: -0.01 } }) }));
assert.equal(await estimateBareLightFields(flat), null, 'an even light needs no map');

console.log('bareLightField: bare light found, the field from two bands, a roll\'s maps');
