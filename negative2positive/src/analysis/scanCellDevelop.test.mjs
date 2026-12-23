// A cut picture developed into its positive (scanCellDevelop.js).
import assert from 'node:assert/strict';
import { scanPlane, findScanCells } from './scanCells.js';
import { scanDensities, buildCellCurves, cellCurvesRecord, developCell, cellTone, encodedBase, CURVE_PICTURES } from './scanCellDevelop.js';

const toSrgb = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const u16 = v => Math.round(toSrgb(Math.min(1, Math.max(0, v))) * 65535);
const BASE = [0.30, 0.15, 0.06];
let seed = 5;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

// An aged roll: red builds 0.8 of green's density less 0.03, blue 1.25 of it.
const aged = d => [0.8 * d - 0.03, d, 1.25 * d];
// A plane of film: `density(x, y)` is green's density over the base.
function film(width, height, density, layers = aged) {
  const data = new Uint16Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const d = layers(density(x, y)); const o = (y * width + x) * 4;
    for (let c = 0; c < 3; c++) data[o + c] = u16(BASE[c] * 10 ** -d[c]);
    data[o + 3] = 65535;
  }
  return { width, height, data };
}
const base = encodedBase(BASE);
assert.deepEqual(base, { r16: u16(BASE[0]), g16: u16(BASE[1]), b16: u16(BASE[2]) });

// The roll's curves from densities spread over the film's range.
const samples = [];
for (let i = 0; i < 60000; i++) { const d = aged(0.05 + 1.0 * random() ** 1.3); samples.push(d[0] + 0.004 * (random() - 0.5), d[1], d[2] + 0.004 * (random() - 0.5)); }
const curves = buildCellCurves([Float32Array.from(samples.slice(0, 90000)), Float32Array.from(samples.slice(90000))]);
assert.ok(curves && /^cc1-/.test(curves.id), 'curves are built');
assert.equal(buildCellCurves([Float32Array.from(samples.slice(0, 300))]), null, 'too little film gives no curves');
assert.deepEqual(cellCurvesRecord(JSON.parse(JSON.stringify(curves))), curves, 'the curves survive a project file');
assert.equal(cellCurvesRecord({ id: 'x', r: { x: [1], y: [1] }, b: { x: [1], y: [1] } }), null);
assert.ok(CURVE_PICTURES >= 8);

const median = (plane, c) => { const v = []; for (let o = c; o < plane.data.length; o += 4 * 7) v.push(plane.data[o]); return v.sort((a, b) => a - b)[v.length >> 1]; };

// A neutral scene on the aged roll: grey with the curves, a cast without.
{
  const scene = film(240, 200, (x, y) => 0.25 + 0.6 * (x / 240) + 0.05 * Math.sin(y / 9));
  const positive = developCell(scene, base, { curves });
  assert.equal(positive.width, 240); assert.equal(positive.data.length, scene.data.length);
  for (const x of [30, 120, 210]) {
    const o = (100 * 240 + x) * 4;
    const [r, g, b] = [positive.data[o], positive.data[o + 1], positive.data[o + 2]];
    assert.ok(Math.abs(r - g) < 0.03 * 65535 && Math.abs(b - g) < 0.03 * 65535, `neutral at x ${x}: ${r} ${g} ${b}`);
  }
  const plain = developCell(scene, base);
  const o = (100 * 240 + 210) * 4;
  assert.ok(plain.data[o + 2] - plain.data[o + 1] > 0.05 * 65535, 'without the curves the dense end is blue');
  // Denser film is brighter in the positive.
  assert.ok(positive.data[(100 * 240 + 200) * 4 + 1] > positive.data[(100 * 240 + 40) * 4 + 1] + 5000);
  // The picture's middle density prints near mid grey, wherever the film puts it.
  const thin = developCell(film(240, 200, (x) => 0.15 + 0.3 * (x / 240)), base, { curves });
  const dense = developCell(film(240, 200, (x) => 0.85 + 0.3 * (x / 240)), base, { curves });
  const grey = u16(0.18 * (1 + 0.18 / 64) / 1.18);
  for (const [name, plane] of [['thin', thin], ['dense', dense]]) {
    const g = median(plane, 1);
    assert.ok(Math.abs(g - grey) < 0.09 * 65535, `${name} picture's middle is near mid grey: ${g} for ${grey}`);
  }
  assert.ok(Math.abs(median(thin, 1) - median(dense, 1)) < 0.05 * 65535, 'the two pictures print alike');
}

// A colour is spread, not lost: a patch with more blue density is bluer.
{
  const scene = film(200, 200, () => 0.5, d => (d === 0.5 ? [0.5, 0.5, 0.5] : [d, d, d]));
  for (let y = 60; y < 140; y++) for (let x = 60; x < 140; x++) scene.data[(y * 200 + x) * 4 + 2] = u16(BASE[2] * 10 ** -0.56);
  const positive = developCell(scene, base);
  const inside = (100 * 200 + 100) * 4; const outside = (20 * 200 + 20) * 4;
  assert.ok(positive.data[inside + 2] > positive.data[inside + 1] * 1.3, 'the patch is blue');
  assert.ok(Math.abs(positive.data[outside + 2] - positive.data[outside + 1]) < 700, 'beside it the film is neutral');
}

// Black-and-white film: one layer, one grey.
{
  const positive = developCell(film(120, 100, (x) => 0.3 + 0.5 * (x / 120)), base, { curves, monochrome: true });
  for (let o = 0; o < positive.data.length; o += 4 * 13) assert.ok(positive.data[o] === positive.data[o + 1] && positive.data[o + 2] === positive.data[o + 1]);
}

// What a reduced scan shows: the holder's stray light, the base on the
// rebate, the pictures' densities; a scan with bare light on it is left out.
{
  const W = 1200; const H = 800;
  const scan = (n, { leak = false } = {}) => {
    const data = new Uint16Array(W * H * 4);
    let state = n * 7919 + 13; const rand = () => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state / 0x7fffffff; };
    const density = Array.from({ length: 8 }, () => 0.2 + 0.6 * rand());
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let rgb = [0.0002, 0.0002, 0.0002];
      const onFilm = x >= 100 && x < 1100 && y >= 40 && y < 760;
      if ((y >= 58 && y < 120 || y >= 680 && y < 742) && onFilm && (x - 100) % 105 < 44) rgb = [0.9, 0.9, 0.9];
      else if (onFilm) {
        rgb = BASE;
        if (y >= 190 && y < 610) {
          const cell = Math.min(1, Math.floor((y - 190) / 210)) * 4 + Math.min(3, Math.floor((x - 100) / 250));
          const d = aged(density[cell] * (0.9 + 0.2 * rand()));
          rgb = leak && cell === 2 ? [0.9, 0.9, 0.9] : BASE.map((v, c) => v * 10 ** -d[c]);
        }
        rgb = rgb.map(v => v + 0.0002);
      }
      const o = (y * W + x) * 4; data[o] = u16(rgb[0]); data[o + 1] = u16(rgb[1]); data[o + 2] = u16(rgb[2]); data[o + 3] = 65535;
    }
    return { width: W, height: H, data: new Uint8ClampedArray(0), __image16: { width: W, height: H, data } };
  };
  const planes = [1, 2, 3, 4, 5].map(n => scanPlane(scan(n, { leak: n === 5 }), { transfer: 'srgb' }));
  const found = findScanCells(planes);
  assert.deepEqual(found.columns, [4, 4]);
  const read = planes.map((plane, i) => scanDensities(plane, found.scans[i]));
  for (const [i, entry] of read.entries()) {
    assert.ok(entry.flare.every(v => Math.abs(v - 0.0002) < 0.0001), `the holder's stray light is read: ${entry.flare}`);
    assert.ok(entry.base.every((v, c) => Math.abs(v / BASE[c] - 1) < 0.03), `the base is the rebate's: ${entry.base}`);
    assert.equal(entry.leaked, i === 4, `scan ${i + 1} leaked`);
  }
  assert.equal(read[4].densities.length, 0, 'a leaked scan gives no densities');
  const greens = []; for (let k = 1; k < read[0].densities.length; k += 3) greens.push(read[0].densities[k]);
  assert.ok(greens.length > 2000 && Math.min(...greens) > 0.1 && Math.max(...greens) < 1, `densities are the pictures': ${Math.min(...greens).toFixed(2)}..${Math.max(...greens).toFixed(2)}`);
  const rollCurves = buildCellCurves(read.map(entry => entry.densities));
  assert.ok(rollCurves, 'the scans give the roll its curves');
}
// The exposure can be read off another area than the picture: its box
// between the lines. Half sky, half ground: the box's tone prints the same
// picture alike however the picture itself was trimmed.
{
  const scene = (x, y) => (y < 60 ? 1.0 : 0.4) + 0.02 * (random() - 0.5);
  const box = film(160, 120, scene);
  const tone = cellTone(box, base, 0);
  assert.ok(tone.middle > 0.35 && tone.middle < 1.05 && tone.low > 0.3 && tone.low < 0.45, `the box's tone: ${tone.middle.toFixed(2)}, ${tone.low.toFixed(2)}`);
  const rows = (from, to) => ({ width: 160, height: to - from, data: box.data.slice(from * 160 * 4, to * 160 * 4) });
  const more = developCell(rows(0, 110), base, { curves: null, monochrome: true, tone });
  const less = developCell(rows(14, 120), base, { curves: null, monochrome: true, tone });
  const at = (plane, y) => plane.data[(y * 160 + 80) * 4 + 1];
  assert.ok(Math.abs(at(more, 30) - at(less, 16)) < 1500, `the sky prints alike: ${at(more, 30)} / ${at(less, 16)}`);
  const own = [developCell(rows(0, 110), base, { monochrome: true }), developCell(rows(14, 120), base, { monochrome: true })];
  assert.ok(Math.abs(at(own[0], 30) - at(own[1], 16)) > 3000, `read off each trim the sky differs: ${at(own[0], 30)} / ${at(own[1], 16)}`);
}
console.log('scanCellDevelop.test.mjs: ok');
