import assert from 'node:assert/strict';
import test from 'node:test';
import { arrangeStudio, printWidth, rollFrames, sheetFrames, CARD, ROLL, SHEET } from './studioLayout.js';

const BAR = 48;
const at = (width, height, more = {}) => arrangeStudio({ width, height: height - BAR, photos: 36, ...more });
// How wide the print is in an arrangement.
const print = (width, height, layout) => layout.place === 'below'
  ? printWidth(width - layout.card, height - BAR - layout.roll)
  : printWidth(width - layout.card - layout.roll, height - BAR);

test('the roll stands where the print comes out larger', () => {
  for (const [width, height, place] of [
    [1440, 900, 'below'], [1512, 982, 'below'], [1728, 1117, 'below'], [1280, 800, 'below'],  // 16:10
    [1440, 760, 'beside'], [1920, 940, 'beside'], [1920, 1080, 'beside'], [2560, 1300, 'beside'], // 16:9 and browser windows
    [1100, 1000, 'below'], [1000, 1400, 'below'],
  ]) {
    const layout = at(width, height);
    assert.equal(layout.place, place, `${width}x${height}`);
    const other = arrangeStudio({ width, height: height - BAR, photos: 36, place: place === 'below' ? 'beside' : 'below' });
    if (other.place !== place) assert.ok(print(width, height, layout) >= print(width, height, other) * .96, `${width}x${height}`);
  }
});

test('on a wide window the print keeps its height and the spare width goes to the card and the roll', () => {
  const ultrawide = at(3440, 1440);
  assert.equal(ultrawide.card, CARD.columns);
  assert.ok(ultrawide.roll > ROLL.beside.size);
  assert.equal(print(3440, 1440, ultrawide), (1440 - BAR - 36) * 1.5);
  assert.equal(at(1440, 900).card, CARD.width);
});

test('one photo has no roll beside it', () => {
  assert.equal(at(1440, 900, { photos: 1 }).place, 'none');
  assert.equal(at(1440, 900, { photos: 1 }).roll, 0);
  assert.equal(at(3440, 1440, { photos: 1 }).card, CARD.columns);
  assert.equal(at(390, 800, { photos: 1 }).place, 'stacked');
});

test('a small window stacks, and the tools leave the bar before they crowd it', () => {
  assert.equal(at(390, 800).place, 'stacked');
  assert.equal(at(860, 1100).place, 'stacked');
  assert.equal(at(900, 700).tools, 'print');
  assert.equal(at(1180, 800).tools, 'bar');
});

test('a phone on its side gives the print its height', () => {
  // The last two are what an iPhone 15 leaves between its safe areas, and an iPhone SE.
  for (const [width, height] of [[844, 390], [932, 430], [812, 375], [726, 369], [667, 375]]) {
    const layout = at(width, height);
    assert.deepEqual([layout.place, layout.tools, layout.low], ['beside', 'bar', true], `${width}x${height}`);
    assert.ok(layout.card >= 260 && layout.card < width / 2);
    // Under the print the tools and one line of the roll would cost more of it than the column does.
    assert.ok(print(width, height, layout) >= Math.min(printWidth(width - layout.card, height - BAR - 38 - 78), 250), `${width}x${height}`);
  }
  assert.equal(at(844, 390, { photos: 1 }).place, 'none');
  // Too narrow for a column of frames as well: the print and its card have the room.
  assert.deepEqual([at(600, 340).place, at(600, 340).tools, at(600, 340).low], ['none', 'bar', true]);
  assert.equal(at(1440, 480).place, 'beside', 'a low window on a desktop is no phone');
});

test('with only the print wanted it has the whole window', () => {
  const bare = at(1440, 900, { bare: true });
  assert.deepEqual([bare.place, bare.card, bare.roll], ['none', 0, 0]);
  assert.ok(print(1440, 900, bare) > print(1440, 900, at(1440, 900)));
});

test('what a person dragged is kept, within the window', () => {
  assert.equal(at(1920, 1080, { saved: { card: 420, beside: 300 } }).card, 420);
  assert.equal(at(1920, 1080, { saved: { card: 420, beside: 300 } }).roll, 300);
  assert.equal(at(1920, 1080, { saved: { card: 5000 } }).card, CARD.most);
  assert.equal(at(1000, 800, { saved: { card: 700 } }).card, 450);
  assert.equal(at(1440, 900, { saved: { below: 10 } }).roll, ROLL.below.least);
});

test('resizing past the turning point does not make the roll jump back and forth', () => {
  let place = null, moves = 0;
  for (let i = 0; i < 40; i++) {
    const next = at(1564 + (i % 2 ? 6 : -6), 900, { place }).place;
    if (place && next !== place) moves++;
    place = next;
  }
  assert.equal(moves, 0);
});

test('the frames beside the print fill the room the roll has', () => {
  assert.deepEqual(rollFrames({ place: 'beside', roll: 158 }), { columns: 1, frame: 122 });
  const wide = rollFrames({ place: 'beside', roll: 306 });
  assert.equal(wide.columns, 2);
  assert.ok(wide.frame >= 110 && wide.columns * wide.frame < 306);
  assert.equal(rollFrames({ place: 'below', roll: 124 }).frame, 96);
});

test('the sheet shows the whole roll at once where it can, as large as it can', () => {
  const fits = ({ columns, frame }, { width, height, photos }) => 2 * SHEET.inset + Math.ceil(photos / columns) * (frame / 1.5 + SHEET.name + SHEET.rows) <= height + 1
    && 2 * SHEET.inset + columns * frame + (columns - 1) * SHEET.gap <= width + 1;
  for (const [width, height, photos] of [[1112, 852, 36], [1112, 852, 12], [1112, 714, 12], [2784, 1392, 36], [1592, 892, 72], [1112, 852, 3], [780, 1000, 24]]) {
    const room = { width, height, photos }, sheet = sheetFrames(room);
    assert.ok(fits(sheet, room), `${photos} in ${width}x${height}: ${JSON.stringify(sheet)}`);
    for (let columns = 1; columns <= photos && sheet.frame < SHEET.most; columns++) {
      assert.ok(!fits({ columns, frame: sheet.frame + 3 }, room), `${photos} in ${width}x${height} could be larger in ${columns} columns`);
    }
  }
  assert.equal(sheetFrames({ width: 1112, height: 714, photos: 12 }).columns, 4);
  // More than fit: frames worth looking at, and the sheet scrolls.
  assert.ok(sheetFrames({ width: 700, height: 500, photos: 200 }).frame >= 150);
  // On a phone there are at least two to a row.
  assert.ok(sheetFrames({ width: 390, height: 500, photos: 36 }).columns >= 2);
});

test('a size a person set for the sheet holds', () => {
  const small = sheetFrames({ width: 1112, height: 852, photos: 36, wanted: 120 });
  const large = sheetFrames({ width: 1112, height: 852, photos: 36, wanted: 400 });
  assert.ok(small.frame >= 118 && small.frame < 150);
  assert.ok(large.frame >= 390);
  assert.ok(small.columns > large.columns);
});
