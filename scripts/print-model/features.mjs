// What the production code sees in the simulated scans, for fit_balance.py.
// usage: node scripts/print-model/features.mjs [--camera | --grey | --slides] <prefix...>
// Writes <prefix>.f64, two rows per scan (film base measured, then unknown): the grid's
// statistics, the base inputs, the four greys' stops per layer and whether the base was
// measured. --grey: the black and white scans of fit_tones.py, one value per pixel. --slides:
// the positives of fit_slides.py, the statistics alone.
import { fstatSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { cleanLevel, layerStops, sensorLight, unmixNegative } from '../../negative2positive/src/silvercore/print/filmLayers.js';
import { greyStops, toneStatistics } from '../../negative2positive/src/silvercore/print/greyNegative.js';
import { slideStatistics } from '../../negative2positive/src/silvercore/print/slideTones.js';
import { accumulateBalanceGrid, balanceStatistics, baseInputs, createBalanceGrid, gridStops } from '../../negative2positive/src/silvercore/print/printBalance.js';

const WIDTH = 96, HEIGHT = 72, PIXELS = WIDTH * HEIGHT, GREYS = 4;
const prefixes = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
const primaries = process.argv.includes('--camera') ? 'camera' : 'srgb';
const read = (file, Type) => { const bytes = readFileSync(file); return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)); };

for (const prefix of process.argv.includes('--grey') ? prefixes : []) {
  const scans = read(prefix + '.u16', Uint16Array), bases = read(prefix + '.i64', Float64Array), rows = [];
  bases.forEach((base, i) => {
    const scan = scans.subarray(i * (PIXELS + GREYS), (i + 1) * (PIXELS + GREYS));
    // Unknown: the brightest of the picture stands in for the base.
    for (const [code, bare] of [[base, 1], [scan.subarray(0, PIXELS).reduce((most, value) => Math.max(most, value), 0), 0]]) {
      const stops = Float64Array.from(scan, value => greyStops(value, code));
      const { values, film } = toneStatistics(stops.subarray(0, PIXELS), WIDTH, HEIGHT);
      rows.push(Float64Array.of(...values, ...film, ...stops.subarray(PIXELS), bare));
    }
  });
  const all = new Float64Array(rows.length * rows[0].length);
  rows.forEach((row, i) => all.set(row, i * row.length));
  writeFileSync(prefix + '.f64', new Uint8Array(all.buffer));
  console.log(prefix, bases.length, 'scans');
}
for (const prefix of process.argv.includes('--slides') ? prefixes : []) {
  const POINTS = 6144, file = openSync(prefix + '.u8'), count = fstatSync(file).size / (POINTS * 3);
  const points = new Uint8Array(POINTS * 3), sample = new Uint8Array(POINTS * 4), rows = [];
  for (let i = 0; i < count; i++) {
    readSync(file, points, 0, points.length, i * points.length);
    for (let p = 0; p < POINTS; p++) for (let c = 0; c < 3; c++) sample[p * 4 + c] = points[p * 3 + c];
    rows.push(...slideStatistics(sample));
  }
  writeFileSync(prefix + '.f64', new Uint8Array(Float64Array.from(rows).buffer));
  console.log(prefix, count, 'positives');
}
for (const prefix of process.argv.includes('--grey') || process.argv.includes('--slides') ? [] : prefixes) {
  const scans = read(prefix + '.u16', Uint16Array), greys = read(prefix + '.t64', Float64Array), bases = read(prefix + '.i64', Float64Array);
  const rows = [];
  for (let i = 0; i < scans.length / (PIXELS * 3); i++) {
    // The greys ride along as four extra pixels.
    const data = new Uint16Array((PIXELS + GREYS) * 4).fill(65535);
    for (let p = 0; p < PIXELS + GREYS; p++) for (let c = 0; c < 3; c++) {
      data[p * 4 + c] = p < PIXELS ? scans[(i * PIXELS + p) * 3 + c] : Math.round(greys[(i * GREYS + p - PIXELS) * 3 + c]);
    }
    const base = [...bases.subarray(i * 3, i * 3 + 3)];
    unmixNegative(data, base, primaries);
    const image = { width: WIDTH, height: HEIGHT, data: data.subarray(0, PIXELS * 4) };
    const grid = accumulateBalanceGrid(createBalanceGrid({ left: 0, top: 0, width: WIDTH, height: HEIGHT }), image);
    for (const bare of [true, false]) {
      const statistics = balanceStatistics(gridStops(grid, bare), grid.columns, grid.rows);
      rows.push(...statistics.values, ...baseInputs(statistics, sensorLight(base, primaries)));
      for (let g = 0; g < GREYS; g++) for (let c = 0; c < 3; c++) rows.push(layerStops(cleanLevel(data[(PIXELS + g) * 4 + c]), c, bare));
      rows.push(bare ? 1 : 0);
    }
  }
  writeFileSync(prefix + '.f64', new Uint8Array(Float64Array.from(rows).buffer));
  console.log(prefix, scans.length / (PIXELS * 3), 'scans');
}
