// The pictures on a scan (scanCells.js) and their cut planes
// (scanCellPlanes.js), on synthetic scans of a film strip under a holder.
import assert from 'node:assert/strict';
import { scanPlane, findScanCells, scanPictureArea } from './scanCells.js';
import { cutScanCell, cropPlane, insetCell, pictureWithin, cellIsEmpty, levelsInCut, rebateBase, scanCellName, scanCellRecord } from './scanCellPlanes.js';

const W = 1200; const H = 800;
const toSrgb = v => Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 65535);
const BASE = [0.30, 0.15, 0.06];

// A scan: black holder, bare light through two rows of perforations, film
// between them holding `rows` x `columns` pictures of different densities
// butted together, with a strip of rebate above and below.
function scan(seed, { rows = 2, columns = 4 } = {}) {
  const data = new Uint16Array(W * H * 4);
  let state = seed * 9301 + 49297;
  const random = () => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state / 0x7fffffff; };
  const film = { x0: 100, x1: 1100, y0: 120, y1: 680 };
  const picture = { y0: 190, y1: 610 };
  const density = Array.from({ length: rows * columns }, () => 0.15 + 0.5 * random());
  const put = (x, y, rgb) => { const o = (y * W + x) * 4; data[o] = toSrgb(rgb[0]); data[o + 1] = toSrgb(rgb[1]); data[o + 2] = toSrgb(rgb[2]); data[o + 3] = 65535; };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let rgb = [0.0002, 0.0002, 0.0002];
      const perforation = (y >= 58 && y < 120 || y >= 680 && y < 742) && x >= film.x0 && x < film.x1 && (x - film.x0) % 105 < 44; // as on 35 mm film, 25.37 mm between the rows
      if (perforation) rgb = [0.9, 0.9, 0.9];
      else if (x >= film.x0 && x < film.x1 && y >= 40 && y < 760) {
        rgb = BASE;
        if (y >= picture.y0 && y < picture.y1) {
          const row = Math.min(rows - 1, Math.floor((y - picture.y0) / ((picture.y1 - picture.y0) / rows)));
          const column = Math.min(columns - 1, Math.floor((x - film.x0) / ((film.x1 - film.x0) / columns)));
          const texture = 0.85 + 0.3 * random();
          rgb = BASE.map(v => v * density[row * columns + column] * texture);
        }
      }
      put(x, y, rgb);
    }
  }
  return { width: W, height: H, data: new Uint8ClampedArray(0), __image16: { width: W, height: H, data } };
}

{
  const scans = [1, 2, 3, 4, 5, 6].map(seed => scan(seed));
  const found = findScanCells(scans.map(image => scanPlane(image, { transfer: 'srgb' })));
  assert.ok(found, 'a grid is found');
  assert.equal(found.rows, 2);
  assert.deepEqual(found.columns, [4, 4]);
  for (const layout of found.scans) {
    assert.equal(layout.cells.length, 8);
    for (const cell of layout.cells) {
      const left = 100 + cell.column * 250; const top = 190 + cell.row * 210;
      assert.ok(Math.abs(cell.left - left) <= 12, `left ${cell.left} near ${left}`);
      assert.ok(Math.abs(cell.top - top) <= 12, `top ${cell.top} near ${top}`);
      assert.ok(Math.abs(cell.width - 250) <= 16, `width ${cell.width}`);
      assert.ok(Math.abs(cell.height - 210) <= 16, `height ${cell.height}`);
    }
    assert.ok(layout.rebates.length >= 1, 'a strip of rebate is named');
  }
  // The film's base is read off the rebate, and a cut holds its picture.
  const source = scans[0].__image16; const layout = found.scans[0];
  const base = rebateBase(source, layout.rebates, { transfer: 'srgb' });
  assert.ok(Math.abs(base.g16 - toSrgb(BASE[1])) < 400, `base green ${base.g16}`);
  const cut = cutScanCell(source, layout.cells[0], { transfer: 'srgb' });
  assert.equal(cut.width, layout.cells[0].width);
  const plane = cropPlane(cut, insetCell(pictureWithin(cut, base)));
  assert.ok(plane.width <= cut.width && plane.height <= cut.height);
  assert.equal(cellIsEmpty(plane, base), false);
}

// A cut that took rebate with it loses it; a box of unexposed film is empty.
{
  const source = scan(7).__image16;
  const base = { r16: toSrgb(BASE[0]), g16: toSrgb(BASE[1]), b16: toSrgb(BASE[2]) };
  const cut = cutScanCell(source, { left: 100, top: 170, width: 250, height: 240 }, { transfer: 'srgb' });
  const inner = pictureWithin(cut, base);
  assert.ok(Math.abs(inner.top - 20) <= 2, `rebate above taken off: ${inner.top}`);
  assert.equal(inner.left, 0);
  const blank = cutScanCell(source, { left: 300, top: 125, width: 300, height: 60 }, { transfer: 'srgb' });
  assert.equal(cellIsEmpty(blank, base), true);
}

// One picture per scan is not a grid to divide.
{
  const scans = [1, 2, 3, 4].map(seed => scan(seed, { rows: 1, columns: 1 }));
  const found = findScanCells(scans.map(image => scanPlane(image, { transfer: 'srgb' })));
  assert.ok(!found || found.rows * Math.max(...found.columns) === 1, 'no grid on single pictures');
}

// Names and the project record.
assert.equal(scanCellName('L1003228.DNG', 3, 8), 'L1003228-3.png');
assert.equal(scanCellName('roll.tif', 3, 12), 'roll-03.png');
{
  const record = scanCellRecord({ parent: { name: 'a.dng', size: 10 }, rect: { left: 1, top: 2, width: 30, height: 40 }, index: 2, count: 8,
    transfer: 'rec709', field: { coefficients: new Float64Array(6), across: 'y', rms: 0.1 }, grid: { width: 48, height: 32 },
    filmBase: { r16: 1, g16: 2, b16: 3 }, flare: [0.001, 0.002, 0.003], develop: { curves: 'cc1-abc', monochrome: false, inset: [12, 7] } });
  assert.deepEqual(record.develop, { curves: 'cc1-abc', monochrome: false, inset: [12, 7] });
  assert.deepEqual(record.flare, [0.001, 0.002, 0.003]);
  assert.deepEqual(JSON.parse(JSON.stringify(record)), record, 'the record is plain JSON');
  assert.deepEqual(record.field, { coefficients: [0, 0, 0, 0, 0, 0], across: 'y' });
  assert.equal(scanCellRecord({ parent: { name: 'a' }, rect: { left: 0, top: 0, width: 0, height: 4 } }), null);
  // A picture of a strip keeps where it lies in its box, and its trim of nothing.
  const corners = [[.1, .1], [.9, .1], [.9, .9], [.1, .9]].map(([x, y]) => ({ x, y })), rect = { left: 1, top: 2, width: 30, height: 40 };
  const cut = scanCellRecord({ parent: { name: 'a.dng', size: 10 }, rect, trim: 0, virtual: true, picture: { corners, clear: [215, 150, 95], more: 1 } });
  assert.deepEqual([cut.picture, cut.trim, cut.develop], [{ corners, clear: [215, 150, 95] }, 0, null]);
  assert.deepEqual(scanCellRecord(JSON.parse(JSON.stringify(cut))), cut, 'the same after a project');
  assert.ok(!('picture' in scanCellRecord({ parent: { name: 'a.dng' }, rect, picture: { corners: [1, 2] } })), 'a record that makes no sense is dropped');
  assert.equal(scanCellRecord(null), null);
}
// One scan alone: the exposed area between the rebate strips, the frame of
// an import (autoFrameAnalyzer.js) when no window and no format fits.
{
  const area = scanPictureArea(scan(7));
  assert.ok(area, 'the exposed area of a single scan is found');
  assert.ok(Math.abs(area.left - 100) <= 8 && Math.abs(area.top - 190) <= 8 && Math.abs(area.width - 1000) <= 14 && Math.abs(area.height - 420) <= 14, `the area: ${JSON.stringify(area)}`);
  assert.equal(area.gapless, true, 'pictures that meet have no frame line between them');
  // Two rows of bright windows in a house are not perforations: neither their distance nor their
  // shape is that of 35 mm film. The scan is all picture, and nothing may be cut off it.
  const house = (rows, wide, tall, step) => {
    const image = { width: 900, height: 600, data: new Uint8ClampedArray(900 * 600 * 4).fill(255) };
    for (let y = 0; y < 600; y++) for (let x = 0; x < 900; x++) {
      const window = rows.some(at => y >= at && y < at + tall) && x % step < wide;
      image.data.set(window ? [240, 190, 130] : y < 90 || y >= 480 ? [120, 70, 35] : [60 + (x * 7 + y * 3) % 40, 20 + (x * 5 + y) % 30, 12], (y * 900 + x) * 4);
    }
    return image;
  };
  assert.equal(scanPictureArea(house([120, 420], 44, 62, 105)), null, 'the rows lie too close together');
  assert.equal(scanPictureArea(house([20, 516], 85, 24, 88)), null, 'the holes have another shape');
  assert.ok(scanPictureArea(house([10, 510], 35, 50, 84)), 'as on film they are holes');
  // No perforations: nothing says this is film in a holder.
  const plain = { width: 400, height: 300, data: new Uint8ClampedArray(400 * 300 * 4).fill(128) };
  assert.equal(scanPictureArea(plain), null);
}
// A colour read on the scan is what the cut plane holds there.
{
  const level = 150, source = { width: 40, height: 40, data: new Uint16Array(40 * 40 * 4).fill(level * 257) };
  for (const transfer of ['srgb', 'rec709']) {
    const cut = cutScanCell(source, { left: 4, top: 4, width: 20, height: 20 }, { transfer });
    assert.ok(Math.abs(levelsInCut([level], transfer)[0] - cut.data[0] / 257) < .15, transfer);
  }
}
console.log('scanCells.test.mjs: ok');
