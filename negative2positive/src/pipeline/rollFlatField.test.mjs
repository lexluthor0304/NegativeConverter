// Standalone Node test for rollFlatField.js - run with:
// node negative2positive/src/pipeline/rollFlatField.test.mjs

import assert from 'node:assert/strict';
import {
  estimateRollFlatFields,
  fieldGridFor,
  sampleFieldCells,
  sanitizeFieldCells
} from './rollFlatField.js';
import { transferCurve } from './transferCurves.js';

// ---------------------------------------------------------------------------
// A synthetic roll: the model the estimate is built on. A cell of frame i is
// light(x) * scale_i * exp(-density_i(x)); unexposed film has density 0 and
// the colour of the mask, exposure adds density, shifts the colour and adds
// grain.
// ---------------------------------------------------------------------------

const GW = 48; const GH = 32; const N = GW * GH;

function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Log light over the grid: a hot spot off the centre, falling to the corners.
function light({ fall = 0.3, cx = 0.15, cy = -0.1, tilt = 0 } = {}) {
  const field = new Float64Array(N);
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      const nx = ((x + 0.5) / GW) * 2 - 1; const ny = ((y + 0.5) / GH) * 2 - 1;
      field[y * GW + x] = -fall * ((nx - cx) ** 2 + (ny - cy) ** 2) + tilt * nx;
    }
  }
  return field;
}

// Smooth bumps of exposure: where the sum stays under `floor` the film is
// unexposed. `floor` sets how much of the frame that is.
function picture(rand, { floor = 0.9, bumps = 9, strength = 1 } = {}) {
  const density = new Float64Array(N);
  const blobs = [];
  for (let k = 0; k < bumps; k++) {
    blobs.push({ x: rand() * GW, y: rand() * GH, r: 3 + rand() * 7, a: (0.6 + rand() * 1.2) * strength });
  }
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      let sum = 0;
      for (const b of blobs) sum += b.a * Math.exp(-(((x - b.x) ** 2 + (y - b.y) ** 2) / (2 * b.r * b.r)));
      // Detail inside the picture: no exposed area is smooth.
      const detail = 0.18 * Math.sin(x * 1.9 + y * 0.7) * Math.sin(y * 2.3 - x * 0.4);
      density[y * GW + x] = sum > floor ? sum - floor + 0.15 + Math.abs(detail) : 0;
    }
  }
  return density;
}

// Cells of one frame. `mask` is the film's colour as log ratios to green
// ([1, -0.6] for an orange mask, [0, 0] for black-and-white film).
function cellsOf(field, density, rand, { scale = 0.3, mask = [1, -0.6], transfer = 'rec709', shift = 0.2 } = {}) {
  const data = new Float32Array(N * 4);
  for (let c = 0; c < N; c++) {
    const d = density[c];
    const noise = () => 1 + (rand() - 0.5) * 0.006;
    const g = scale * Math.exp(field[c] - d);
    data[c * 4] = g * Math.exp(mask[0] + shift * d) * noise();
    data[c * 4 + 1] = g * noise();
    data[c * 4 + 2] = g * Math.exp(mask[1] - shift * d) * noise();
    data[c * 4 + 3] = 0.01 * (1 + 1.5 * d) * (0.9 + rand() * 0.2);
  }
  return { width: GW, height: GH, transfer, data };
}

// The gain the map should hold at each of its 64 x 64 points for a log light.
function expectedGains(field) {
  const sorted = Float64Array.from(field).sort();
  const top = sorted[Math.floor(sorted.length * 0.98)];
  const at = (u, v) => {
    const fx = Math.min(GW - 1, Math.max(0, u * GW - 0.5)); const fy = Math.min(GH - 1, Math.max(0, v * GH - 0.5));
    const x0 = Math.floor(fx); const y0 = Math.floor(fy); const x1 = Math.min(GW - 1, x0 + 1); const y1 = Math.min(GH - 1, y0 + 1);
    const tx = fx - x0; const ty = fy - y0;
    return (field[y0 * GW + x0] * (1 - tx) + field[y0 * GW + x1] * tx) * (1 - ty)
      + (field[y1 * GW + x0] * (1 - tx) + field[y1 * GW + x1] * tx) * ty;
  };
  const gains = new Float64Array(64 * 64);
  for (let my = 0; my < 64; my++) for (let mx = 0; mx < 64; mx++) gains[my * 64 + mx] = Math.exp(top - at(mx / 63, my / 63));
  return gains;
}

// How far a map is from the light it should undo, in log units: the 90th
// percentile and the largest distance, up to one constant (a map is only
// defined up to its normalisation, which the percentile of a noisy estimate
// moves by a fraction of a percent).
function mapError(map, field) {
  const want = expectedGains(field);
  const differences = [];
  for (let i = 0; i < want.length; i++) differences.push(Math.log(map.gains[i * 3]) - Math.log(want[i]));
  const sorted = Float64Array.from(differences).sort();
  const mid = sorted[sorted.length >> 1];
  const off = Float64Array.from(differences, (d) => Math.abs(d - mid)).sort();
  return { offset: mid, p90: off[Math.floor(off.length * 0.9)], max: off[off.length - 1] };
}

function roll(seed, count, build) {
  const rand = random(seed);
  const frames = [];
  for (let i = 0; i < count; i++) frames.push({ id: `f${i}`, time: 1000 + i * 8000, ...build(i, rand) });
  return frames;
}

const options = { idFor: (index) => `map-${index}`, sourceFor: (ids, measured) => `${measured ? 'own' : 'roll'}:${ids.length}` };

// --- A thin roll under an uneven light: the light is found ------------------
{
  const field = light();
  const frames = roll(11, 8, (_, rand) => ({ cells: cellsOf(field, picture(rand), rand) }));
  const result = await estimateRollFlatFields(frames, options);
  assert.ok(result, 'a thin roll under an uneven light gives a field');
  assert.equal(result.assignment.size, 8, 'every frame gets a field');
  assert.ok(result.summary.confirmed >= 150, 'two different pictures agree on it');
  for (const frame of frames) {
    const map = result.maps[result.assignment.get(frame.id)];
    assert.equal(map.width, 64); assert.equal(map.height, 64); assert.equal(map.gains.length, 64 * 64 * 3);
    assert.equal(map.transfer, 'rec709', 'the map names the curve of its frames');
    assert.equal(map.stats.roll, true);
    const error = mapError(map, field);
    assert.ok(error.p90 < 0.02 && error.max < 0.06, `the map undoes the light (p90 ${error.p90.toFixed(3)}, max ${error.max.toFixed(3)})`);
    // Achromatic: the colour of the light is not measured.
    for (let i = 0; i < map.gains.length; i += 3) {
      assert.equal(map.gains[i], map.gains[i + 1]); assert.equal(map.gains[i], map.gains[i + 2]);
    }
  }
  const before = frames.map((f) => Float32Array.from(f.cells.data));
  await estimateRollFlatFields(frames, options);
  frames.forEach((f, i) => assert.deepEqual(f.cells.data, before[i], 'the cells are not written'));

  // A decoder that sets each frame's brightness itself, and a camera whose
  // white balance changes from frame to frame: the same field.
  const rand = random(5);
  const rescaled = frames.map((f) => {
    const k = 0.45 + rand() * 0.5; const kr = 0.8 + rand() * 0.4; const kb = 0.8 + rand() * 0.4;
    const data = Float32Array.from(f.cells.data);
    for (let c = 0; c < N; c++) { data[c * 4] *= k * kr; data[c * 4 + 1] *= k; data[c * 4 + 2] *= k * kb; }
    return { ...f, cells: { ...f.cells, data } };
  });
  const again = await estimateRollFlatFields(rescaled, options);
  assert.ok(again, 'per-frame brightness and white balance do not hide the field');
  for (const frame of frames) {
    const error = mapError(again.maps[again.assignment.get(frame.id)], field);
    assert.ok(error.p90 < 0.02 && error.max < 0.06, `the same field under per-frame scales (p90 ${error.p90.toFixed(3)}, max ${error.max.toFixed(3)})`);
  }
}

// --- Black-and-white film: no colour to tell the film by -------------------
{
  const field = light({ fall: 0.25, cx: -0.2, cy: 0.1 });
  const frames = roll(23, 8, (_, rand) => ({ cells: cellsOf(field, picture(rand), rand, { mask: [0, 0], shift: 0 }) }));
  const result = await estimateRollFlatFields(frames, options);
  assert.ok(result, 'a thin black-and-white roll gives a field');
  for (const frame of frames) {
    const error = mapError(result.maps[result.assignment.get(frame.id)], field);
    assert.ok(error.p90 < 0.025 && error.max < 0.07, `black and white (p90 ${error.p90.toFixed(3)}, max ${error.max.toFixed(3)})`);
  }
}

// --- Two sittings, two lights ----------------------------------------------
{
  const first = light(); const second = light({ tilt: 0.2 });
  const frames = roll(31, 12, (i, rand) => ({
    time: 1000 + i * 8000 + (i >= 6 ? 90000 : 0),
    cells: cellsOf(i < 6 ? first : second, picture(rand), rand)
  }));
  const result = await estimateRollFlatFields(frames, options);
  assert.ok(result, 'two sittings give fields');
  const a = result.assignment.get('f0'); const b = result.assignment.get('f11');
  assert.notEqual(a, b, 'the strip that was changed has its own field');
  for (let i = 0; i < 12; i++) {
    assert.equal(result.assignment.get(`f${i}`), i < 6 ? a : b, 'frames keep to their sitting');
    const error = mapError(result.maps[result.assignment.get(`f${i}`)], i < 6 ? first : second);
    assert.ok(error.p90 < 0.025 && error.max < 0.08, `sitting ${i < 6 ? 1 : 2} (p90 ${error.p90.toFixed(3)}, max ${error.max.toFixed(3)})`);
  }
  // The other sitting's field would be visibly wrong here.
  assert.ok(mapError(result.maps[a], second).max > 0.1);
  assert.equal(result.sittings.filter((s) => s.measured).length, 2);

  // Without times the two lights contradict each other in one run: still two fields.
  const untimed = await estimateRollFlatFields(frames.map(({ time, ...frame }) => frame), options);
  assert.ok(untimed, 'no scan times');
  assert.notEqual(untimed.assignment.get('f0'), untimed.assignment.get('f11'), 'the contradiction separates the sittings');
}

// --- A frame without evidence takes the field of its sitting ---------------
{
  const field = light();
  const frames = roll(41, 9, (i, rand) => ({
    // Frame 4 is exposed everywhere.
    cells: cellsOf(field, picture(rand, i === 4 ? { floor: -1 } : {}), rand)
  }));
  const result = await estimateRollFlatFields(frames, options);
  assert.ok(result);
  assert.ok(result.assignment.has('f4'), 'a frame that shows no film is corrected with its sitting');
  assert.ok(!result.sittings.some((s) => s.evidence.includes('f4')), 'and is no evidence itself');
  assert.ok(mapError(result.maps[result.assignment.get('f4')], field).max < 0.06);
}

// --- A normally exposed roll: nothing is measured --------------------------
{
  // Every cell carries density. Each frame has a smooth, even-looking area (a
  // wall, a sky) lit with its own gradient, and thinner detail beside it.
  const field = light();
  for (const mask of [[1, -0.6], [0, 0]]) {
    const frames = roll(53, 10, (i, rand) => {
      const density = new Float64Array(N);
      const angle = rand() * Math.PI * 2; const slope = 0.15 + rand() * 0.25; const edge = 0.3 + rand() * 0.4;
      const across = rand() < 0.5;
      for (let y = 0; y < GH; y++) {
        for (let x = 0; x < GW; x++) {
          const nx = ((x + 0.5) / GW) * 2 - 1; const ny = ((y + 0.5) / GH) * 2 - 1;
          const side = (across ? (x + 0.5) / GW : (y + 0.5) / GH) < edge;
          const wall = 0.45 + slope * (nx * Math.cos(angle) + ny * Math.sin(angle));
          const detail = 0.25 + 0.5 * Math.abs(Math.sin(x * 1.7 + i) * Math.sin(y * 2.1 - i)) + 0.4 * rand();
          density[y * GW + x] = side ? wall : detail;
        }
      }
      return { cells: cellsOf(field, density, rand, { mask, shift: mask[0] ? 0.2 : 0 }) };
    });
    assert.equal(await estimateRollFlatFields(frames, options), null, `a normally exposed roll is left alone (${mask[0] ? 'colour' : 'black and white'})`);
  }
}

// --- One scene shot three times proves nothing -----------------------------
{
  const field = light({ fall: 0.02 });
  const rand = random(67);
  // A dark wall with real light on it: smooth, nearly unexposed, the same in all three.
  const scene = picture(rand, { floor: 1.4 });
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) if (scene[y * GW + x] === 0) scene[y * GW + x] = 0.12 * (x / GW) + 0.08 * (y / GH);
  const frames = [];
  for (let i = 0; i < 3; i++) frames.push({ id: `same${i}`, time: 1000 + i * 8000, cells: cellsOf(field, scene, rand) });
  for (let i = 0; i < 5; i++) frames.push({ id: `full${i}`, time: 30000 + i * 8000, cells: cellsOf(field, picture(rand, { floor: -1 }), rand) });
  assert.equal(await estimateRollFlatFields(frames, options), null, 'the same picture three times is not two pictures agreeing');
}

// --- An even light needs no correction --------------------------------------
{
  const field = light({ fall: 0.01, cx: 0, cy: 0 });
  const frames = roll(71, 8, (_, rand) => ({ cells: cellsOf(field, picture(rand), rand) }));
  assert.equal(await estimateRollFlatFields(frames, options), null, 'an even light is left alone');
}

// --- The work pauses when asked to --------------------------------------------
{
  const field = light();
  const frames = roll(11, 8, (_, rand) => ({ cells: cellsOf(field, picture(rand), rand) }));
  let pauses = 0;
  const paused = await estimateRollFlatFields(frames, { ...options, pause: async () => { pauses++; } });
  const straight = await estimateRollFlatFields(frames, options);
  assert.ok(pauses > 0, 'a long estimate offers to pause');
  assert.deepEqual(paused.maps.map((map) => Array.from(map.gains)), straight.maps.map((map) => Array.from(map.gains)), 'pausing changes nothing');
}

// --- Too little to go by -----------------------------------------------------
{
  const field = light();
  const one = roll(73, 1, (_, rand) => ({ cells: cellsOf(field, picture(rand), rand) }));
  assert.equal(await estimateRollFlatFields(one, options), null, 'one frame is not a roll');
  assert.equal(await estimateRollFlatFields([], options), null);
  assert.equal(await estimateRollFlatFields(null, options), null);
  assert.equal(await estimateRollFlatFields([{ id: 'a', cells: null }, { id: 'b' }], options), null);
}

// --- The trace says why frames were left out --------------------------------
{
  const field = light();
  const frames = roll(79, 8, (i, rand) => {
    if (i !== 2) return { cells: cellsOf(field, picture(rand), rand) };
    // Frame 2: a smooth wall of some density with thinner film right beside it.
    const density = new Float64Array(N);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) density[y * GW + x] = x % 12 < 8 ? 0.4 : 0.15 + 0.1 * ((x + y) % 2);
    return { cells: cellsOf(field, density, rand, { shift: 0 }) };
  });
  const events = [];
  const result = await estimateRollFlatFields(frames, { ...options, trace: (event) => events.push(event) });
  assert.ok(result);
  assert.ok(events.some((event) => event.frame === 'f2'), 'the frame whose candidates are not its thinnest film is reported');
  assert.ok(!result.sittings.some((s) => s.evidence.includes('f2')));
}

// --- Pictures that are no film of the roll change nothing --------------------
{
  const field = light();
  const frames = roll(11, 8, (_, rand) => ({ cells: cellsOf(field, picture(rand), rand) }));
  const alone = await estimateRollFlatFields(frames, options);
  const gainsOf = (result) => frames.map((f) => Array.from(result.maps[result.assignment.get(f.id)].gains));
  const later = 1000 + 8 * 8000 + 86400e3;

  // The roll's contact sheet, saved beside the scans: thumbnails on drawn
  // paper, which has no grain at all.
  const sheetCells = (width, height, transfer) => {
    const data = new Float32Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const thumbnail = x % 8 > 1 && x % 8 < 7 && y % 8 > 1 && y % 8 < 6;
        const value = thumbnail ? 0.05 + 0.3 * Math.abs(Math.sin(x * 1.3 + y * 0.9)) : 0.9;
        const c = (y * width + x) * 4;
        data[c] = value; data[c + 1] = value; data[c + 2] = value; data[c + 3] = thumbnail ? 0.03 : 0;
      }
    }
    return { width, height, transfer, data };
  };
  const sheet = (id, cells, time = later) => ({ id, time, cells });

  // Portrait and eight bits: another grid, another encoding.
  const one = await estimateRollFlatFields([...frames, sheet('sheet', sheetCells(GH, GW, 'srgb'))], options);
  assert.ok(one, 'a contact sheet among the scans does not hide the field');
  assert.deepEqual(gainsOf(one), gainsOf(alone), 'the frames get the maps they get without it');
  assert.ok(!one.assignment.has('sheet'), 'a picture of another kind gets no field');
  assert.equal(one.summary.frames, 9);

  // Two pages of it agree with each other on a light that is even.
  const two = await estimateRollFlatFields([
    sheet('page1', sheetCells(GH, GW, 'srgb')), ...frames, sheet('page2', sheetCells(GH, GW, 'srgb'), later + 1000)
  ], options);
  assert.ok(two, 'two pages of a contact sheet do not speak for the roll');
  assert.deepEqual(gainsOf(two), gainsOf(alone));
  assert.ok(!two.assignment.has('page1') && !two.assignment.has('page2'));

  // A sheet of the frames' own grid and encoding: far quieter than film.
  const events = [];
  const same = await estimateRollFlatFields([...frames, sheet('sheet', sheetCells(GW, GH, 'rec709'))],
    { ...options, trace: (event) => events.push(event) });
  assert.ok(same, 'a drawn picture of the frames\' kind is not the roll\'s quietest film');
  assert.deepEqual(gainsOf(same), gainsOf(alone), 'the frames get the maps they get without it');
  assert.ok(events.some((event) => event.frame === 'sheet' && event.left === 'quiet'), 'it is reported as no film');
  assert.ok(!same.sittings.some((s) => s.evidence.includes('sheet')), 'and is no evidence');

  // A frame of the bare light (no film in the holder): no grain either, and
  // every cell of it a candidate.
  const rand = random(97);
  const bare = new Float32Array(N * 4);
  for (let c = 0; c < N; c++) {
    const value = 0.8 * Math.exp(field[c]) * (1 + (rand() - 0.5) * 0.002);
    bare[c * 4] = value; bare[c * 4 + 1] = value; bare[c * 4 + 2] = value; bare[c * 4 + 3] = 0.0008 * (0.9 + rand() * 0.2);
  }
  const lit = await estimateRollFlatFields([...frames, { id: 'bare', time: 1000 + 8 * 8000, cells: { width: GW, height: GH, transfer: 'rec709', data: bare } }], options);
  assert.ok(lit, 'a frame of the bare light does not make the film too grainy to count');
  assert.deepEqual(gainsOf(lit), gainsOf(alone), 'the film\'s own evidence stands as it was');
  assert.ok(!lit.sittings.some((s) => s.evidence.includes('bare')), 'what is no film is no evidence of unexposed film');
  assert.ok(lit.assignment.has('bare'), 'it is corrected with its sitting like any frame without evidence');
}

// --- Two kinds of frames in one roll: each is measured on its own -----------
{
  const first = light(); const second = light({ fall: 0.2, cx: -0.3, cy: 0.2 });
  const raw = roll(11, 8, (_, rand) => ({ cells: cellsOf(first, picture(rand), rand) }));
  const other = roll(131, 8, (_, rand) => ({ cells: cellsOf(second, picture(rand), rand, { transfer: 'srgb' }) }))
    .map((frame, i) => ({ ...frame, id: `g${i}`, time: 500000 + i * 8000 }));
  const rawAlone = await estimateRollFlatFields(raw, options);
  const otherAlone = await estimateRollFlatFields(other, options);
  const both = await estimateRollFlatFields([...raw, ...other], options);
  assert.ok(rawAlone && otherAlone && both);
  assert.equal(both.assignment.size, 16, 'the frames of both kinds get fields');
  for (const frame of raw) {
    const map = both.maps[both.assignment.get(frame.id)];
    assert.equal(map.transfer, 'rec709');
    assert.deepEqual(Array.from(map.gains), Array.from(rawAlone.maps[rawAlone.assignment.get(frame.id)].gains), 'as measured without the others');
  }
  for (const frame of other) {
    const map = both.maps[both.assignment.get(frame.id)];
    assert.equal(map.transfer, 'srgb', 'a map names the curve of its own frames');
    assert.deepEqual(Array.from(map.gains), Array.from(otherAlone.maps[otherAlone.assignment.get(frame.id)].gains));
    assert.ok(mapError(map, second).max < 0.06, 'and undoes their light');
  }
  assert.equal(new Set(both.maps.map((map) => map.id)).size, both.maps.length, 'every map has its own name');
  assert.equal(both.summary.measured, rawAlone.summary.measured + otherAlone.summary.measured);
  assert.equal(both.summary.frames, 16);
}

// --- Cells from a decoded frame ---------------------------------------------
{
  assert.deepEqual(fieldGridFor(6000, 4000), { width: 48, height: 32 });
  assert.deepEqual(fieldGridFor(4000, 6000), { width: 32, height: 48 });

  // A 16-bit frame encoded with LibRaw's curve: the cells are linear light.
  const W = 480; const H = 320;
  const curve = transferCurve('rec709');
  const rand = random(83);
  const linearAt = (x, y) => 0.05 + 0.4 * (x / W) + 0.1 * (y / H);
  const plane = new Uint16Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = linearAt(x, y) * (1 + (rand() - 0.5) * 0.08);
      const o = (y * W + x) * 4;
      plane[o] = Math.round(curve.fromLinear(v * 1.5) * 65535);
      plane[o + 1] = Math.round(curve.fromLinear(v) * 65535);
      plane[o + 2] = Math.round(curve.fromLinear(v * 0.5) * 65535);
      plane[o + 3] = 65535;
    }
  }
  const image = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4), __image16: { width: W, height: H, data: plane } };
  const cells = sampleFieldCells(image, { transfer: 'rec709' });
  assert.equal(cells.width, 48); assert.equal(cells.height, 32); assert.equal(cells.transfer, 'rec709');
  assert.equal(cells.data.length, 48 * 32 * 4);
  for (const [cx, cy] of [[0, 0], [24, 16], [47, 31], [5, 30]]) {
    const o = (cy * 48 + cx) * 4;
    const want = linearAt((cx + 0.5) * 10, (cy + 0.5) * 10);
    assert.ok(Math.abs(cells.data[o + 1] / want - 1) < 0.02, `green of cell ${cx},${cy}`);
    assert.ok(Math.abs(cells.data[o] / (want * 1.5) - 1) < 0.02, `red of cell ${cx},${cy}`);
    assert.ok(Math.abs(cells.data[o + 2] / (want * 0.5) - 1) < 0.02, `blue of cell ${cx},${cy}`);
  }
  // Texture is the grain of the cell, relative: +-4 % of uniform noise is about 2 %.
  const centre = (16 * 48 + 24) * 4;
  assert.ok(cells.data[centre + 3] > 0.012 && cells.data[centre + 3] < 0.04, `texture of a noisy cell (${cells.data[centre + 3].toFixed(4)})`);
  const calm = new Uint16Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = Math.round(curve.fromLinear(linearAt(x, y)) * 65535); const q = (y * W + x) * 4;
    calm[q] = v; calm[q + 1] = v; calm[q + 2] = v; calm[q + 3] = 65535;
  }
  const calmCells = sampleFieldCells({ width: W, height: H, data: null, __image16: { width: W, height: H, data: calm } }, { transfer: 'rec709' });
  assert.ok(calmCells.data[centre + 3] < 0.012, `texture of a calm cell (${calmCells.data[centre + 3].toFixed(4)})`);
  // Read as a 2.2 power, the same frame is not linear: the mask's channels drift apart.
  const wrong = sampleFieldCells(image, { transfer: 'gamma22' });
  const o = (16 * 48 + 2) * 4;
  assert.ok(Math.abs(wrong.data[o] / wrong.data[o + 2] / 3 - 1) > 0.03, 'the curve matters');

  // Eight bits through sRGB, without a 16-bit plane.
  const srgb = transferCurve('srgb');
  const data8 = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o8 = (y * W + x) * 4; const v = Math.round(srgb.fromLinear(linearAt(x, y)) * 255);
    data8[o8] = v; data8[o8 + 1] = v; data8[o8 + 2] = v; data8[o8 + 3] = 255;
  }
  const cells8 = sampleFieldCells({ width: W, height: H, data: data8 });
  assert.equal(cells8.transfer, 'srgb');
  assert.ok(Math.abs(cells8.data[(16 * 48 + 24) * 4 + 1] / linearAt(245, 165) - 1) < 0.02);

  // Portrait frames are read on the turned grid.
  const tall = sampleFieldCells({ width: 320, height: 480, data: new Uint8ClampedArray(320 * 480 * 4).fill(128) });
  assert.equal(tall.width, 32); assert.equal(tall.height, 48);

  assert.equal(sampleFieldCells({ width: 64, height: 64, data: new Uint8ClampedArray(64 * 64 * 4) }), null, 'too small to read');
  assert.equal(sampleFieldCells(null), null);

  // Cells handed back by a store or a worker.
  assert.deepEqual(sanitizeFieldCells(cells), { width: 48, height: 32, transfer: 'rec709', data: cells.data });
  assert.equal(sanitizeFieldCells({ ...cells, transfer: 'nonsense' }).transfer, 'gamma22');
  assert.equal(sanitizeFieldCells({ ...cells, width: 40 }), null);
  assert.equal(sanitizeFieldCells({ ...cells, data: Array.from(cells.data) }), null);
  assert.equal(sanitizeFieldCells({ ...cells, data: new Float32Array(10) }), null);
  assert.equal(sanitizeFieldCells(null), null);
}

console.log('rollFlatField.test.mjs passed');
