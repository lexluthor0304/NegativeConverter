import assert from 'node:assert/strict';
import test from 'node:test';
import { filmEvidence, FILM_KINDS } from '../analysis/filmTypeEvidence.js';
import { decideRollFilmType, framesInDoubt, mergeRollDecision, ownFilmTypeVerdict, rollDecisionFrame, rollFilmTypeTarget, ROLL_REASON } from './rollFilmType.js';

// A frame's own reading. `odds`: natural logarithms of the network's four probabilities, in
// the order of FILM_KINDS.
const read = (choice, confidence, reason, odds = null) => {
  const fields = { filmType: choice === 'bwPositive' ? 'positive' : choice, positiveMonochrome: choice === 'bwPositive' };
  return { choice, confidence, reason, evidence: filmEvidence({ ...fields, confidence, reason, odds }), manual: false };
};
const looksLike = (kind, sure = 3) => FILM_KINDS.map(name => (name === kind ? 0 : -sure));
const grey = read('bw', 'low', 'monochrome', looksLike('bw', 1.5));
const greySlide = read('bw', 'low', 'monochrome', looksLike('bwPositive', 1));
const unmasked = read('positive', 'medium', 'noMask', looksLike('positive', .7));
const blank = read('positive', 'low', 'empty');
const slide = read('positive', 'medium', 'noMask', looksLike('positive', 5));
const negative = read('color', 'medium', 'orangeMask', looksLike('color'));
const dxColour = read('color', 'high', 'dx');
const frames = (...verdicts) => verdicts.map((verdict, i) => ({ id: `f${i}`, verdict, locked: false }));
const kindsOf = (decision, count) => Array.from({ length: count }, (_, i) => decision.get(`f${i}`)?.choice ?? null);
const retyped = decision => [...decision].filter(([, target]) => target.retype).map(([id]) => id);

test('one roll, one film: what is sure of most frames settles the doubtful ones', () => {
  // A black-and-white roll whose leader shows the dark holder and reads as a positive.
  const roll = decideRollFilmType(frames(unmasked, ...Array(11).fill(grey)));
  assert.deepEqual(retyped(roll), ['f0'], 'only the leader changes');
  assert.deepEqual(roll.get('f0'), { choice: 'bw', confidence: roll.get('f0').confidence, reason: ROLL_REASON, retype: true });
  assert.ok(['medium', 'high'].includes(roll.get('f1').confidence), 'the others were a guess and are now known');
  // A blank frame takes the film of the frames around it.
  assert.deepEqual(retyped(decideRollFilmType(frames(negative, negative, blank, negative, negative))), ['f2']);
  // An orange mask on a few frames tells what the greyish ones are.
  assert.deepEqual(retyped(decideRollFilmType(frames(negative, negative, unmasked, negative, negative, unmasked, negative))), ['f2', 'f5']);
});

test('two frames are not a roll', () => {
  assert.equal(decideRollFilmType(frames(grey, unmasked)).size, 0);
  assert.equal(decideRollFilmType(null).size, 0);
});

test('one import can hold two films', () => {
  const two = decideRollFilmType(frames(...Array(8).fill(grey), ...Array(8).fill(slide)));
  assert.deepEqual(retyped(two), [], 'neither takes over the other');
  const after = decideRollFilmType(frames(dxColour, dxColour, dxColour, dxColour, dxColour, dxColour, slide, slide, slide, slide, slide, slide));
  assert.deepEqual(retyped(after), []);
});

test('a folder of single frames is not made one film', () => {
  // A length of black-and-white film among colour negatives, all from different days.
  const mixed = frames(negative, negative, read('bw', 'low', 'monochrome', looksLike('bw', 2.5)), negative, slide, negative);
  const day = 24 * 60 * 60 * 1000;
  assert.deepEqual(retyped(decideRollFilmType(mixed.map((frame, i) => ({ ...frame, made: i * 40 * day })))), []);
  // Scanned one after the other they are a roll, and the frame in question is one of it.
  const doubtful = i => ({ id: `f${i}`, verdict: i === 3 ? unmasked : negative, locked: false });
  const sitting = Array.from({ length: 8 }, (_, i) => ({ ...doubtful(i), made: i * 30000 }));
  assert.deepEqual(retyped(decideRollFilmType(sitting)), ['f3']);
  // Two evenings at the scanner: the same roll goes on.
  assert.deepEqual(retyped(decideRollFilmType(sitting.map((frame, i) => ({ ...frame, made: frame.made + (i > 4 ? 2 * day : 0) })))), ['f3']);
});

test('a black-and-white slide roll is told by its frames together', () => {
  const roll = decideRollFilmType(frames(...Array(12).fill(greySlide)));
  assert.deepEqual([...new Set(kindsOf(roll, 12))], ['bwPositive']);
});

test('a roll in doubt is asked about whole', () => {
  // Two frames were sure of themselves, the roll with all of them is not.
  const sure = read('bw', 'medium', 'monochrome', looksLike('bw', 1.2)), slideLike = read('bwPositive', 'low', 'picture', looksLike('bwPositive', 2));
  const roll = frames(sure, slideLike, sure);
  assert.deepEqual([...framesInDoubt(roll)], ['f0', 'f2'], 'the frames the roll agrees with, not surely');
  roll[2].locked = true;
  assert.deepEqual([...framesInDoubt(roll)], ['f0'], 'what a person said is not asked about');
  assert.deepEqual([...framesInDoubt(frames(...Array(12).fill(sure)))], [], 'a roll that is sure is not asked about');
  assert.deepEqual([...framesInDoubt(frames(dxColour, dxColour, slide))], [], 'nor is what its film says of itself');
  assert.equal(framesInDoubt(null).size, 0);
});

test('what a person said counts, and is never changed', () => {
  const list = frames(unmasked, unmasked, grey, grey, grey);
  list[1].locked = true;
  const decision = decideRollFilmType(list);
  assert.equal(decision.has('f1'), false);
  const said = frames(unmasked, unmasked, unmasked);
  said[1] = rollDecisionFrame('f1', { ...unmasked, manual: true }, { live: { filmType: 'color' } });
  assert.equal(said[1].locked, true);
  assert.equal(said[1].verdict.choice, 'color');
  assert.deepEqual(retyped(decideRollFilmType(said)), ['f0', 'f2'], 'its neighbours follow it');
});

test('while frames are still being read only what is certain is told', () => {
  const early = frames(unmasked, unmasked, unmasked, null, null);
  assert.equal(decideRollFilmType(early, { settled: false }).size, 0);
});

test('a recipe\'s own verdict is what its film showed, never what the roll said', () => {
  const settings = { filmType: 'positive', filmTypeSource: 'auto', filmTypeConfidence: 'medium', filmTypeReason: 'noMask', filmTypeEvidence: [0, -1, -2, -3] };
  assert.deepEqual(ownFilmTypeVerdict(settings), { choice: 'positive', confidence: 'medium', reason: 'noMask', evidence: [0, -1, -2, -3], manual: false });
  for (const reason of ['roll', 'rollMonochrome']) assert.equal(ownFilmTypeVerdict({ ...settings, filmTypeReason: reason }), null);
  assert.equal(ownFilmTypeVerdict({ filmType: 'bw', filmTypeSource: 'manual' }).manual, true);
  assert.equal(ownFilmTypeVerdict({ filmType: 'positive', positiveMonochrome: true, filmTypeSource: 'manual' }).choice, 'bwPositive');
  assert.equal(ownFilmTypeVerdict(null), null);
  // A DX code read later speaks louder than the picture did.
  const dx = ownFilmTypeVerdict({ ...settings, filmType: 'color', filmTypeConfidence: 'high', filmTypeReason: 'dx' });
  assert.deepEqual(dx.evidence, filmEvidence({ filmType: 'color', confidence: 'high', reason: 'dx', manual: false }));
});

test('an edited frame counts with the type it has now', () => {
  assert.deepEqual(rollDecisionFrame('a', unmasked), { id: 'a', verdict: unmasked, locked: false });
  const edited = rollDecisionFrame('a', unmasked, { locked: true, live: { filmType: 'bw', filmTypeReason: 'roll' } });
  assert.equal(edited.locked, true);
  assert.equal(edited.verdict.choice, 'bw');
  assert.equal(rollDecisionFrame('a', null, { locked: true, live: { filmType: 'bw' } }).verdict, null, 'unknown until the frame has been read');
});

test('decisions only add until the last frame is read', () => {
  const target = { choice: 'bw', confidence: 'medium', reason: ROLL_REASON };
  const early = new Map([['leader', target]]);
  assert.deepEqual([...mergeRollDecision(early, new Map()).keys()], ['leader']);
  assert.deepEqual([...mergeRollDecision(early, new Map(), { final: true }).keys()], []);
  assert.deepEqual([...mergeRollDecision(early, new Map([['b', target]])).keys()].sort(), ['b', 'leader']);
});

test('which recipes a decision may change', () => {
  const live = (filmType, filmTypeConfidence, filmTypeReason) => ({ filmType, filmTypeConfidence, filmTypeReason });
  const typed = { choice: 'bw', confidence: 'medium', reason: ROLL_REASON };
  assert.equal(rollFilmTypeTarget({ own: unmasked, live: live('positive', 'medium', 'noMask'), typed }), typed);
  assert.equal(rollFilmTypeTarget({ own: unmasked, live: live('bw', 'medium', ROLL_REASON), typed }), null, 'already so');
  assert.equal(rollFilmTypeTarget({ own: unmasked, live: live('bw', 'medium', ROLL_REASON) }), null, 'an early decision never goes back');
  assert.deepEqual(rollFilmTypeTarget({ own: unmasked, live: live('bw', 'medium', ROLL_REASON), final: true }),
    { choice: 'positive', confidence: 'medium', reason: 'noMask' }, 'the last one gives the frame its own type again');
  assert.equal(rollFilmTypeTarget({ own: unmasked, live: live('color', 'high', 'dx'), typed }), null, 'its DX code was read since');
  assert.equal(rollFilmTypeTarget({ own: { ...unmasked, manual: true }, live: live('positive', null, null), typed }), null);
  assert.equal(rollFilmTypeTarget({ own: null, live: live('positive', 'medium', 'noMask'), typed }), null);
  assert.equal(rollFilmTypeTarget({ own: grey, live: live('bw', 'low', 'monochrome'), typed }), typed, 'a guess the roll confirms');
});
