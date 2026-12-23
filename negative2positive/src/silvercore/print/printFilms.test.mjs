// Standalone Node test: node negative2positive/src/silvercore/print/printFilms.test.mjs
// Which photos of an import are one film (docs/print-model.md, "A roll"): rolls and mixed
// bags whose films are known.
import assert from 'node:assert/strict';
import { layerStops } from './filmLayers.js';
import { filmReading, filmsOf } from './printFilms.js';
import { PRINT_GREYS } from './printBalance.js';

// A film as one scan light shows it: its base's red and blue over green, and its greys'.
const FILMS = {
  portra: { base: [3.4, 0.4], greys: [-4.2, -1.1] },
  ektar: { base: [3.1, -0.2], greys: [-1.8, 0.1] },
  cine: { base: [4.0, 0.1], greys: [-3.0, 0.9] },
  phoenix: { base: [0.6, 0.3], greys: [-0.6, -0.4] },
  clear: { base: [-0.2, 0.2], greys: [1.6, -1.5] },
  gold: { base: [2.2, -0.9], greys: [-3.6, 0.6] }
};
// What light, exposure and the reading's error do to the frames of a roll, the same in every run.
let seed = 7;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
function shoot(film, { measured = true, exposure = 0, light = 0.4, error = 0.25 } = {}) {
  const warm = normal() * light, scan = normal() * exposure;
  const moved = ([red, blue], more) => [red + 0.8 * scan + more[0], blue - 0.6 * scan + more[1]];
  return {
    base: measured ? moved(film.base, [normal() * 0.02, normal() * 0.02]) : null,
    greys: moved(film.greys, [-0.41 * warm + normal() * error, 0.91 * warm + normal() * error]),
    error: 0.35
  };
}
const roll = (film, count, how) => Array.from({ length: count }, () => shoot(film, how));
const largest = (readings) => filmsOf(readings, 3).map((film) => film.frames);
const all = (readings) => filmsOf(readings).map((film) => film.frames);

for (const measured of [true, false]) {
  const how = { measured }, name = measured ? 'with their base in view' : 'framed on the picture';
  assert.deepEqual(largest(roll(FILMS.portra, 24, how)).map((film) => film.length), [24], `one roll ${name}`);
  assert.deepEqual(largest(roll(FILMS.clear, 12, how)).map((film) => film.length), [12], `one roll without a mask ${name}`);
  const two = largest([...roll(FILMS.portra, 12, how), ...roll(FILMS.ektar, 9, how)]);
  assert.deepEqual(two, [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], [12, 13, 14, 15, 16, 17, 18, 19, 20]], `two rolls ${name} are two films`);
  // Mixed file by file they are no less two.
  const mixed = Array.from({ length: 16 }, (_, i) => shoot(i % 2 ? FILMS.cine : FILMS.phoenix, how));
  assert.deepEqual(largest(mixed).map((film) => new Set(film.map((i) => i % 2)).size), [1, 1], `and so ${name} in any order`);
  assert.deepEqual(largest(Object.values(FILMS).map((film) => shoot(film, how))), [], `a photo each of six films ${name} is no roll`);
  assert.deepEqual(all([...roll(FILMS.gold, 10, how), shoot(FILMS.clear, how)]).map((film) => film.length), [10, 1], `a stranger in a roll ${name} stays out`);
}
// A camera that exposes for itself shows one film at another level in every scan.
for (const measured of [true, false]) assert.deepEqual(largest(roll(FILMS.portra, 24, { measured, exposure: 0.4 })).map((film) => film.length >= 23), [true]);
// Base seen on some of the frames only, as when a few photos fill their frame.
{
  const some = Array.from({ length: 14 }, (_, i) => shoot(FILMS.cine, { measured: i % 3 !== 0 }));
  assert.deepEqual(largest(some).map((film) => film.length), [14]);
}
assert.deepEqual(filmsOf([]), []);
assert.deepEqual(filmsOf([shoot(FILMS.gold)]), [{ frames: [0], misread: [] }]);
// A crop that missed the picture's edge: the base was read off something else, the picture is the
// roll's all the same. What a person picked is no misreading, and another film is another film.
{
  const wrong = { ...shoot(FILMS.portra), base: [2.6, -0.7] };
  const [film, ...none] = filmsOf([...roll(FILMS.portra, 9), wrong], 3);
  assert.deepEqual([film.frames.length, film.misread, none], [10, [9], []], 'joins by its picture');
  assert.deepEqual(filmsOf([...roll(FILMS.portra, 9), { ...wrong, picked: true }], 3)[0], { frames: [0, 1, 2, 3, 4, 5, 6, 7, 8], misread: [] });
  assert.deepEqual(filmsOf([...roll(FILMS.portra, 9), { ...shoot(FILMS.clear), base: [2.6, -0.7] }], 3)[0].frames.length, 9);
  // Between two films it goes to the one its picture shows.
  const two = filmsOf([...roll(FILMS.ektar, 6), ...roll(FILMS.portra, 5), wrong], 3);
  assert.deepEqual(two.map((one) => [one.frames.length, one.misread]), [[6, []], [6, [11]]]);
}
// Longer than one block: the rolls are found again across the blocks.
{
  const rolls = ['portra', 'ektar', 'clear', 'gold', 'portra', 'ektar', 'clear'].flatMap((film) => roll(FILMS[film], 36, { error: 0.15, light: 0.2 }));
  assert.deepEqual(largest(rolls).map((film) => film.length), [72, 72, 72, 36]);
}

// ---- a frame's own reading ----
const channelsOf = ({ base, greys, bare, luma = 0 }) => [0, 1, 2].map((c) => {
  const at = [base[0], 0, base[1]][c];
  const stops = PRINT_GREYS.map((grey) => layerStops(9 + grey + luma + [greys[0], 0, greys[1]][c] + at, c, bare));
  return { print: { bare, at, luma: [0, 0, 0, 0], cast: stops, spread: 0.3 } };
});
for (const bare of [true, false]) {
  const { base, greys, error } = filmReading(channelsOf({ base: [3, -0.4], greys: [-2, 0.5], bare }), true);
  assert.deepEqual([...base, ...greys].map((value) => Number(value.toFixed(6))), [3, -0.4, -2, 0.5], 'over a measured base and over a guessed one, the colour in the scan');
  assert.equal(error, 0.3);
}
assert.equal(filmReading(channelsOf({ base: [3, 0], greys: [0, 0], bare: false }), false).base, null, 'a guessed base is not told as seen');
for (const nothing of [null, [], [{}, {}, {}], channelsOf({ base: [0, 0], greys: [0, 0] }).map(({ print }) => ({ print: { ...print, at: undefined } }))]) assert.equal(filmReading(nothing, true), null);
assert.equal(filmReading(channelsOf({ base: [0, 0], greys: [0, 0] }).map(({ print }) => ({ print: { ...print, grey: 0.4 } })), true), null, 'black and white film has no colour to be told by');
console.log('films of an import: rolls, mixed rolls, strangers and a frame\'s reading passed');
