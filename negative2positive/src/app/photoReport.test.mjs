import assert from 'node:assert/strict';
import { CommandError } from './commands.js';
import { describePhoto, describePrint, photoNumbers, resolvePhotos } from './photoReport.js';
import { AMOUNTS, FILMS, STYLES } from './editWords.js';
import { measureTile } from './conversionReview.js';
import { PRINT_LOOKS } from '../silvercore/print/printLooks.js';
import { FILM_KINDS } from '../analysis/filmTypeEvidence.js';

const file = (name, more = {}) => ({ file: { name }, status: 'done', ...more });
const state = { picking: true, fileQueue: [file('b2.dng'), file('b10.dng', { selected: true }), file('b1.dng', { leftOut: true }), file('B1.jpg', { selected: true })] };
// The list on screen is in another order than the files came in.
const order = [2, 3, 0, 1];
const [b2, b10, left, jpg] = state.fileQueue;
const about = { state, order, current: jpg, taken: [jpg, b10] };

// ---- which photos ----
{
  assert.deepEqual([left, jpg, b2, b10].map(item => photoNumbers(order, state.fileQueue).get(item)), [1, 2, 3, 4]);
  assert.deepEqual(resolvePhotos(undefined, about), [jpg, b10], 'left out: the open photo and those selected with it');
  assert.deepEqual(resolvePhotos('open', about), [jpg]);
  assert.deepEqual(resolvePhotos('all', about), [jpg, b2, b10], 'without what was left out of the roll');
  assert.deepEqual(resolvePhotos([4, 'b2', 'B10.DNG', 'b2.dng'], about), [b10, b2], 'numbers, names, names without their ending, each photo once');
  const wrong = (photos, message) => assert.throws(() => resolvePhotos(photos, about), error => error instanceof CommandError && error.code === 'input' && message.test(error.message));
  wrong([9], /no photo 9; they are numbered 1 to 4/);
  wrong(['b1'], /2 photos are called b1; use their numbers/);
  wrong(['c'], /No photo is called c/);
  assert.deepEqual(resolvePhotos(['b1.dng'], about), [left], 'the whole name is exact');
}

// ---- one photo in words ----
{
  const settings = { size: { width: 6000, height: 4000 }, filmType: 'positive', positiveMonochrome: true, coreColorModel: 'print-warm',
    coreExposure: 14, coreContrast: 0, coreTemperature: -3.25, coreTint: 0, coreCyan: 0, coreSaturation: 100,
    rotationAngle: -1.254, mirrored: true, cropRegion: { left: 600, top: 400, width: 4800, height: 3200 }, dustRemoval: { enabled: true }, dustSpots: 41, expiredEnabled: false };
  const told = describePhoto(jpg, { state, order, current: jpg, review: () => ['reviewFrame', 'somethingNew'], settingsOf: () => settings });
  assert.deepEqual(told, {
    number: 2, name: 'B1.jpg', open: true, selected: true, film: 'black_and_white_positive', style: 'warm',
    amounts: { brightness: 14, contrast: 0, warmth: -3.3, green_magenta: 0, red_cyan: 0, saturation: 100 },
    framing: { turned: -1.25, mirrored: true, crop: { left: .1, top: .1, width: .8, height: .8 } },
    dust_removed: true, dust_spots: 41, fading_corrected: false, to_check: ['the edges of the picture are uncertain', 'somethingNew'],
  });
  const plain = (item, own = null) => describePhoto(item, { state, order, current: jpg, review: () => [], settingsOf: () => own });
  assert.deepEqual(plain(left), { number: 1, name: 'b1.dng', left_out_of_exports: true, waiting: 'It has not been measured yet.', to_check: [] });
  assert.equal(plain(file('x.dng', { status: 'error', error: 'Not a photo.' })).failed, 'Not a photo.');
  assert.equal(plain(b2, { ...settings, cropRegion: null, coreColorModel: 'frontier' }).framing.crop, 'none');
  assert.equal(plain(b2, { ...settings, coreColorModel: 'frontier' }).style, 'frontier', 'an old recipe\'s model by its own name');
  assert.ok(!/data:|blob:|base64/.test(JSON.stringify(told)), 'no picture, not even a small one');
}

// ---- the words stand for what the app has ----
{
  assert.deepEqual(Object.values(FILMS).sort(), [...FILM_KINDS].sort());
  for (const model of Object.values(STYLES)) assert.ok(PRINT_LOOKS.includes(model), model);
  for (const [name, { least, most, usual }] of Object.entries(AMOUNTS)) assert.ok(least <= usual && usual <= most, name);
}

// ---- a print in numbers ----
{
  const tile = paint => {
    const width = 60, height = 40, data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set([...paint((i % width) / width), 255], i * 4);
    return describePrint(measureTile({ width, height, data }));
  };
  const even = tile(at => [255 * at, 255 * at, 255 * at]);
  assert.equal(even.cast, 'none');
  assert.ok(Math.abs(even.average_light - .5) < .02 && even.darkest < .1 && even.brightest > .9);
  assert.deepEqual(even.remarks, []);
  const flat = tile(at => [70 + 80 * at, 62 + 80 * at, 50 + 80 * at]);
  assert.equal(flat.cast, 'red and yellow');
  assert.ok(flat.remarks.includes('no real black') && flat.remarks.includes('no real white'));
  const night = tile(at => [40 * at, 40 * at, 40 * at]);
  assert.ok(night.remarks.includes('dark all over'));
  assert.equal(describePrint(null), null);
}
console.log('photoReport: photos by number and name, settings, framing and prints in words and numbers');
