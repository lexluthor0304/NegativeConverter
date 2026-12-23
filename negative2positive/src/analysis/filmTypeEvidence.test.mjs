import assert from 'node:assert/strict';
import { FILM_KINDS, filmEvidence, judgeFrame, judgeRoll, sanitizeFilmEvidence, SURE_FRAME, SURE_ROLL } from './filmTypeEvidence.js';

const odds = (...shares) => shares.map(share => Math.log(share));
const looks = (...shares) => ({ odds: odds(...shares) });
const kinds = verdicts => verdicts.map(verdict => FILM_KINDS[verdict.kind]);

// ---- one frame ----
{
  const colour = judgeFrame(looks(.96, .02, .01, .01));
  assert.deepEqual([colour.filmType, colour.monochrome, colour.confidence], ['color', false, 'medium']);
  assert.ok(colour.probability > SURE_FRAME);
  assert.equal(judgeFrame(looks(.005, .985, .005, .005)).filmType, 'positive');
  const slide = judgeFrame(looks(.35, .63, .01, .01));
  assert.deepEqual([slide.filmType, slide.confidence], ['color', 'low'], 'a slide has to be clearer than a negative: they are rare');
  const print = judgeFrame(looks(.001, .005, .004, .99));
  assert.deepEqual([print.filmType, print.monochrome], ['positive', true], 'a black-and-white positive is a positive without colour');
  assert.equal(judgeFrame(looks(.45, .1, .45, .0)).confidence, 'low');

  // What is read off the film itself outweighs what the picture looks like.
  const slideLike = looks(.01, .97, .01, .01);
  assert.equal(judgeFrame({ ...slideLike, filmType: 'color', reason: 'orangeRebate', confidence: 'high' }).filmType, 'color');
  assert.equal(judgeFrame({ ...slideLike, filmType: 'bw', reason: 'dx', confidence: 'high' }).filmType, 'bw');
  assert.equal(judgeFrame({ ...slideLike, filmType: 'color', reason: 'orangeMask', confidence: 'low' }).confidence, 'low', 'a weak reading against the picture is no certainty');
  // No colour anywhere: grey film, negative or positive as the picture says.
  assert.equal(judgeFrame({ ...looks(.6, .2, .15, .05), reason: 'monochrome', filmType: 'bw' }).filmType, 'bw');
  assert.deepEqual([judgeFrame({ ...looks(.05, .6, .01, .34), reason: 'monochrome', filmType: 'bw' })].map(v => [v.filmType, v.monochrome]), [['positive', true]]);
  assert.equal(judgeFrame(null).filmType, 'color', 'nothing known: what is brought here most');
}

// ---- a roll ----
{
  const frame = (...shares) => filmEvidence(looks(...shares));
  // Nine negatives and one that looks like a slide.
  const roll = Array.from({ length: 10 }, (_, i) => (i === 4 ? frame(.05, .93, .01, .01) : frame(.9, .06, .02, .02)));
  assert.deepEqual(kinds(judgeRoll(roll)), Array(10).fill('color'));
  assert.ok(judgeRoll(roll).every(verdict => verdict.confidence === 'medium' && verdict.probability >= SURE_ROLL));
  assert.equal(judgeFrame(looks(.05, .93, .01, .01)).filmType, 'positive', 'alone it would be one');

  // Two rolls in one import: each is judged as itself.
  const two = [...Array(6).fill(frame(.95, .03, .01, .01)), ...Array(6).fill(frame(.01, .01, .9, .08))];
  assert.deepEqual(kinds(judgeRoll(two)), [...Array(6).fill('color'), ...Array(6).fill('bw')]);
  // A single slide among negatives needs more than its looks.
  const said = [...roll.slice(0, 4), filmEvidence({ ...looks(.05, .93, .01, .01), filmType: 'positive', reason: 'dx' }), ...roll.slice(5)];
  assert.equal(kinds(judgeRoll(said))[4], 'positive', 'a person or the film edge can say so');
  // Frames that are all alike are not that many independent witnesses.
  const doubtful = Array(3).fill(frame(.3, .45, .15, .1));
  assert.ok(judgeRoll(doubtful).every(verdict => verdict.confidence === 'low'));
  assert.deepEqual(judgeRoll([]), []);

  // Single frames from anywhere, dropped together: each speaks for itself, though the files
  // do not say that they are no roll.
  const grey = (...shares) => filmEvidence({ ...looks(...shares), filmType: 'bw', reason: 'monochrome' });
  const folder = [frame(.95, .03, .01, .01), grey(.01, .02, .95, .02), frame(.94, .04, .01, .01), frame(.01, .97, .01, .01), grey(.02, .02, .94, .02), frame(.96, .02, .01, .01)];
  assert.deepEqual(kinds(judgeRoll(folder)), ['color', 'bw', 'color', 'positive', 'bw', 'color']);
  // Files of two batches may be of two films; a frame that is a batch of its own is judged
  // much as it is alone.
  const strip = [frame(.95, .03, .01, .01), frame(.02, .03, .94, .01), ...Array(6).fill(frame(.95, .03, .01, .01))];
  assert.equal(kinds(judgeRoll(strip))[1], 'color', 'among the frames of one batch');
  assert.equal(kinds(judgeRoll(strip, [false, true, true]))[1], 'bw', 'from another day');

  // A photo in colour keeps its colours between black and white ones: called grey it would
  // lose them, and a grey one called a slide loses nothing.
  const evening = frame(.04, .945, .005, .01), prints = [grey(.01, .01, .03, .95), grey(.01, .01, .05, .93)];
  const among = judgeRoll([evening, ...prints, ...Array(6).fill(frame(.01, .97, .01, .01))]);
  assert.deepEqual(kinds(among), ['positive', 'bwPositive', 'bwPositive', ...Array(6).fill('positive')]);
  assert.equal(among[0].confidence, 'low', 'and is one to check');
  // Several colours at one density are no single layer's, whatever the picture looks like.
  assert.equal(judgeFrame({ ...looks(.02, .1, .3, .58), coloured: true }).kind, 1);
  assert.ok(judgeFrame(looks(.02, .1, .3, .58)).kind > 1);

  // The order counts: forward and backward give the same answer.
  assert.deepEqual(kinds(judgeRoll([...two].reverse())), kinds(judgeRoll(two)).reverse());
  assert.deepEqual(kinds(judgeRoll([...strip].reverse(), [false, false, false, false, false, false, true, true])), kinds(judgeRoll(strip, [false, true, true])).reverse());
}

// ---- what a recipe keeps of it ----
{
  const kept = filmEvidence({ ...looks(.7, .2, .06, .04), filmType: 'color', reason: 'orangeMask', confidence: 'high' });
  assert.equal(kept.length, 4);
  assert.ok(kept.every(value => value <= 0 && !Object.is(value, -0)));
  assert.deepEqual(sanitizeFilmEvidence(JSON.parse(JSON.stringify(kept))), kept);
  assert.deepEqual(sanitizeFilmEvidence([0, 5, -99, -1]), [0, 0, -40, -1]);
  for (const bad of [null, 'x', [0, 1, 2], [0, 1, 2, NaN], [0, 1, 2, '3']]) assert.equal(sanitizeFilmEvidence(bad), null);
}
console.log('filmTypeEvidence: single frames, rolls, two rolls and mixed folders in one import, readings of the film against its looks');
