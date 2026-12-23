import assert from 'node:assert/strict';
import { CLEAR_FILM, clearFilmBase, isMeasuredBase, onClearFilm } from './clearFilmBase.js';
import { sanitizeFilmBaseForSettings } from '../analysis/filmBaseDetection.js';

// The colour of clear film, as the window search ([r, g, b]) and the edge reader ({ r, g, b }) give it.
const measured = clearFilmBase([202.4, 132.3, 83.6]);
assert.deepEqual([measured.r, measured.g, measured.b], [202, 132, 84]);
assert.deepEqual([measured.r16, measured.g16, measured.b16], [202.4, 132.3, 83.6].map(v => Math.round(v * 257)), 'the fraction of a level is kept');
assert.deepEqual([measured.method, measured.bare], [CLEAR_FILM, true], 'the print takes it as it is, not the clearest place of the picture');
assert.deepEqual(clearFilmBase({ r: 216, g: 148, b: 95 }).r16, 216 * 257);
assert.deepEqual(sanitizeFilmBaseForSettings(measured), measured, 'a saved recipe reads it back unchanged');
assert.equal(clearFilmBase([200, 130, 80], { primaries: 'camera' }).primaries, 'camera', 'a raw file keeps the note of its colours');

// What counts as measured: clear film, and what a person pointed at.
for (const method of [CLEAR_FILM, 'manual', 'picked']) assert.equal(isMeasuredBase({ method }), true, method);
for (const base of [null, undefined, {}, { method: 'auto', bare: true }, { method: 'roll' }]) assert.equal(isMeasuredBase(base), false);

const guessed = { r: 90, g: 48, b: 24, r16: 23130, g16: 12336, b16: 6168, method: 'auto', confidence: .4, primaries: 'camera' };
const print = { coreColorModel: 'print-warm', filmBase: guessed, coreExposure: 4 };
const over = onClearFilm(print, [202.4, 132.3, 83.6]);
assert.equal(over.filmBase.method, CLEAR_FILM);
assert.equal(over.filmBase.primaries, 'camera');
assert.equal(over.coreExposure, 4);
assert.equal(print.filmBase, guessed, 'the settings passed in are not written to');
assert.equal(onClearFilm(print, null), print, 'a scan without clear film');
const picked = { ...print, filmBase: { ...guessed, method: 'manual' } };
assert.equal(onClearFilm(picked, [202, 132, 84]), picked, 'a base a person picked stays');
assert.equal(onClearFilm(over, [180, 120, 70]), over, 'the first measurement stays: the holder\'s rim before the film\'s edge');
for (const coreColorModel of ['neutral-axis', 'standard', undefined]) {
  const older = { ...print, coreColorModel };
  assert.equal(onClearFilm(older, [202, 132, 84]), older, 'the older colour models keep the base they were tuned with');
}

console.log('clearFilmBase: ok');
