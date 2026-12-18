// The light's field from the unexposed film at a frame's edge
// (filmEdgeField.js): which frames are read, what the two rebates carry, and
// the maps a roll gets when its perforations are clipped.
import assert from 'node:assert/strict';
import { estimateFilmEdgeField, estimateFilmEdgeFields } from './filmEdgeField.js';
import { bareLightCells } from '../analysis/bareLightField.js';
import { sampleFlatFieldGain } from '../pipeline/flatField.js';

const GW = 48, GH = 32;
// A light with a round hot spot, a slope along the film and one across.
const fieldAt = (cx, cy, { slope = 0.12, tilt = 0.05, falloff = -0.3 } = {}) => {
  const x = ((cx + 0.5) / GW) * 2 - 1; const y = ((cy + 0.5) / GH) * 2 - 1;
  return tilt * x + slope * y + falloff * (x * x + y * y * (GH / GW) ** 2);
};
let seed = 11;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
// A frame as a camera scan shows it: the holder (black) around the strip,
// perforations in rows 3-4 and 28-29 (clipped: the exposure was set for the
// film), rebate around them, and a picture between rows 6 and 26 that is
// denser than the film base everywhere.
function frame({ holes = true, clipped = true, field = {}, base = 0.2, picture = () => 0.25 + 0.6 * random(), rebate = true } = {}) {
  const data = new Float32Array(GW * GH * 4);
  for (let cy = 0; cy < GH; cy++) {
    for (let cx = 0; cx < GW; cx++) {
      const o = (cy * GW + cx) * 4;
      const holder = cx < 5 || cx > 42 || cy < 1;
      if (holder) { data[o] = 0.0004; data[o + 1] = 0.0004; data[o + 2] = 0.0004; data[o + 3] = 0.5; continue; }
      const gain = Math.exp(fieldAt(cx, cy, field));
      const hole = holes && (cy === 3 || cy === 4 || cy === 28 || cy === 29) && cx % 4 < 2 && cx > 6 && cx < 41;
      if (hole) {
        const v = clipped ? 1 : 0.8 * gain;
        data[o] = v; data[o + 1] = v; data[o + 2] = v; data[o + 3] = 0.002;
        continue;
      }
      const inPicture = cy >= 6 && cy <= 26 && cx >= 7 && cx <= 40;
      const density = inPicture ? picture(cx, cy) : rebate ? 1 : 0.3 + 0.4 * random();
      const v = base * gain * density * (1 + 0.01 * (random() - 0.5));
      data[o] = v * 1.3; data[o + 1] = v; data[o + 2] = v * 0.8;
      data[o + 3] = inPicture ? 0.04 + 0.05 * random() : 0.012 + 0.004 * random();
    }
  }
  return { width: GW, height: GH, transfer: 'rec709', data };
}
// The worst error of a field on the film, without its constant.
const maxError = (result, field = {}) => {
  const d = [];
  for (let cy = 2; cy < GH; cy++) for (let cx = 6; cx < 42; cx++) d.push(result.field[cy * GW + cx] - fieldAt(cx, cy, field));
  d.sort((a, b) => a - b);
  const middle = d[d.length >> 1];
  return Math.max(middle - d[0], d[d.length - 1] - middle);
};

// Clipped perforations: the bare light says nothing, the rebate does.
const scan = frame();
assert.equal(bareLightCells(scan), null, 'clipped perforations are no bare light to measure');
const fit = estimateFilmEdgeField(scan);
assert.ok(fit, 'the rebate carries the field');
assert.equal(fit.stats.along, 'x', 'the perforations run along the top and bottom');
assert.ok(fit.stats.rebate >= 100 && fit.stats.residual < 0.02, `the rebate is found and lies on the surface (${fit.stats.rebate}, ${fit.stats.residual})`);
assert.ok(maxError(fit) < 0.05, `the field is recovered over the film (${maxError(fit).toFixed(4)})`);
assert.ok(fit.stats.range > 0.25, 'and it is the light\'s falloff');

// A picture with unexposed film in it (a night sky) pulls nothing down and
// may hold the curvature across.
const night = estimateFilmEdgeField(frame({ picture: (cx, cy) => (cy < 14 ? 1 : 0.3 + 0.5 * random()) }));
assert.ok(night && maxError(night) < 0.04, 'unexposed film inside the picture agrees with the rebate');

// A picture as thin as the film in one corner only (it is picture, a little
// denser): the envelope stays on the rebate.
const thin = estimateFilmEdgeField(frame({ picture: (cx, cy) => (cx < 16 && cy < 14 ? 0.9 : 0.3 + 0.5 * random()) }));
assert.ok(thin && maxError(thin) < 0.06, `smooth thin picture does not bend the field (${thin && maxError(thin).toFixed(4)})`);

// The same strip turned: perforations along the sides.
function turned(source) {
  const data = new Float32Array(GW * GH * 4);
  const out = { width: GH, height: GW, transfer: source.transfer, data };
  for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
    const from = (cy * GW + cx) * 4; const to = (cx * GH + (GH - 1 - cy)) * 4;
    for (let k = 0; k < 4; k++) data[to + k] = source.data[from + k];
  }
  return out;
}
const upright = estimateFilmEdgeField(turned(frame()));
assert.ok(upright && upright.stats.along === 'y', 'a portrait base is read along its perforations');

// Not read: no perforations, a leader that is mostly bare light, a strip
// whose rebate is not film base (fogged), an even light.
assert.equal(estimateFilmEdgeField(frame({ holes: false })), null, 'a frame without perforations is not read');
const leader = frame();
for (let cy = 1; cy < GH; cy++) for (let cx = 5; cx < 20; cx++) { const o = (cy * GW + cx) * 4; leader.data[o] = 1; leader.data[o + 1] = 1; leader.data[o + 2] = 1; }
assert.equal(estimateFilmEdgeField(leader), null, 'a leader is not read');
assert.equal(estimateFilmEdgeField(frame({ rebate: false })), null, 'a rebate that is not one film base is no evidence');
assert.equal(estimateFilmEdgeField(frame({ field: { slope: 0, tilt: 0, falloff: 0 } })), null, 'an even light is no field');
assert.equal(estimateFilmEdgeField(null), null);
assert.equal(estimateFilmEdgeField({ width: 8, height: 8, data: new Float32Array(256) }), null);

// A roll: the light moves between the frames (a pad nudged at every
// advance), so most frames keep a map of their own; frames under the same
// light share one; a frame that cannot be read takes the roll's.
const lights = [{ tilt: 0.05 }, { tilt: 0.05 }, { tilt: 0.05 }, { tilt: 0.18 }, { tilt: -0.12 }];
const roll = lights.map((field, i) => ({ id: `f${i}`, cells: frame({ field }) }));
roll.push({ id: 'leader', cells: leader });
const result = await estimateFilmEdgeFields(roll, { idFor: (i) => `m${i}`, sourceFor: (ids) => ids.join('+') });
assert.ok(result && result.summary.filmEdge && result.summary.evidenceFrames === 5, 'five frames carry a field');
assert.equal(result.assignment.size, 6, 'every frame gets a map');
assert.equal(result.assignment.get('f0'), result.assignment.get('f1'), 'frames under one light share a map');
assert.equal(result.assignment.get('leader'), result.assignment.get('f0'), 'an unread frame takes the roll\'s');
assert.notEqual(result.assignment.get('f3'), result.assignment.get('f0'), 'a frame under a moved light keeps its own');
assert.notEqual(result.assignment.get('f3'), result.assignment.get('f4'));
for (const map of result.maps) {
  assert.ok(map.stats.roll && map.stats.filmEdge && map.transfer === 'rec709' && map.width === 64, 'maps are the roll\'s kind');
}
// The map of a frame evens its light: gain x light is level over the picture.
for (const [index, light] of [[3, lights[3]], [4, lights[4]]]) {
  const map = result.maps[result.assignment.get(`f${index}`)];
  const levels = [];
  for (let cy = 6; cy <= 26; cy++) for (let cx = 7; cx <= 40; cx++) {
    levels.push(Math.log(sampleFlatFieldGain(map, (cx + 0.5) / GW, (cy + 0.5) / GH, 1)) + fieldAt(cx, cy, light));
  }
  levels.sort((a, b) => a - b);
  const spread = levels[Math.floor(levels.length * 0.98)] - levels[Math.floor(levels.length * 0.02)];
  assert.ok(spread < 0.06, `the picture is evened to a few per cent (${spread.toFixed(4)})`);
}

// Too few frames, or frames that show no light, are no roll.
assert.equal(await estimateFilmEdgeFields(roll.slice(0, 2)), null, 'two frames are not a roll');
const even = [0, 1, 2].map((i) => ({ id: `e${i}`, cells: frame({ field: { slope: 0, tilt: 0, falloff: 0 } }) }));
assert.equal(await estimateFilmEdgeFields(even), null, 'an even light needs no map');
assert.equal(await estimateFilmEdgeFields([0, 1, 2].map((i) => ({ id: `n${i}`, cells: frame({ holes: false }) }))), null, 'pictures without perforations are left to the other estimates');

console.log('filmEdgeField tests passed');
