// The B&W positive film type in recipes: `filmType: 'positive'` plus
// `positiveMonochrome`. It survives overrides, snapshots, recipes and studio
// colour sync; a recipe without it stays a colour positive; it has its own
// learned-defaults key; and a film-edge read of B&W film with clear marks on
// a dense rebate (its edge print after reversal processing) types it.
import assert from 'node:assert/strict';
import {
  applyFilmTypeOverride, applyInterpretationPatch, filmEdgeChoice, filmInterpretationChanged, filmTypeChoiceOf,
  filmTypeFieldsOfChoice, isMonochromeFilm, isMonochromePositive, sanitizeFilmTypeOverride
} from './filmTypeOverride.js';
import { deepCopySanitizedSettings } from './settingsSnapshot.js';
import { decodeRecipe, encodeRecipe, RECIPE_KEYS } from './recipes.js';
import { mergeStudioColors } from './studioSettings.js';
import { learnedDefaultsKey } from './learnedDefaults.js';
import { detectFilmType, detectedImportSettings } from '../analysis/filmTypeDetection.js';
import { frameNeedsReview } from './reviewQueue.js';

// The four choices of the film-type buttons.
for (const choice of ['color', 'bw', 'positive', 'bwPositive']) {
  assert.equal(filmTypeChoiceOf(filmTypeFieldsOfChoice(choice)), choice, `${choice} round-trips through the button fields`);
}
assert.deepEqual(filmTypeFieldsOfChoice('bwPositive'), { filmType: 'positive', positiveMonochrome: true });
assert.equal(isMonochromePositive({ filmType: 'positive' }), false, 'a recipe saved before the type is a colour positive');
assert.equal(isMonochromePositive({ filmType: 'bw', positiveMonochrome: true }), false, 'the flag means nothing on a negative');
assert.equal(isMonochromeFilm({ filmType: 'bw' }), true);
assert.equal(isMonochromeFilm({ filmType: 'positive', positiveMonochrome: true }), true);
assert.equal(isMonochromeFilm({ filmType: 'positive' }), false);

// Overrides carry the kind of positive; other types carry no flag.
assert.deepEqual(sanitizeFilmTypeOverride({ filmType: 'positive', positiveMonochrome: true }), { filmType: 'positive', positiveMode: 'correct', positiveMonochrome: true });
assert.deepEqual(sanitizeFilmTypeOverride({ filmType: 'bw', positiveMonochrome: true }), { filmType: 'bw', positiveMode: 'correct' });

// A change between colour and B&W positive is a reinterpretation: the
// measurements of the other kind are dropped.
const colourSlide = { filmType: 'positive', positiveMode: 'correct', expiredAnalysis: { version: 3 }, rollFrame: { locked: true }, coreExposure: 12 };
assert.equal(filmInterpretationChanged(colourSlide, { ...colourSlide, positiveMonochrome: true }), true);
const bwSlide = applyFilmTypeOverride(colourSlide, { filmType: 'positive', positiveMonochrome: true });
assert.equal(isMonochromePositive(bwSlide), true);
assert.equal(bwSlide.expiredAnalysis, null, 'the colour positive measurement is dropped');
assert.equal(bwSlide.coreExposure, 12, 'the edits stay');
assert.equal(bwSlide.filmTypeSource, 'manual');
// Back to a colour positive by the Positive choice: the flag is cleared.
assert.equal(isMonochromePositive(applyFilmTypeOverride(bwSlide, sanitizeFilmTypeOverride({ filmType: 'positive' }))), false);
// To a negative: no stale flag that would come back with a later positive.
const negative = applyInterpretationPatch(bwSlide, { filmType: 'bw' });
assert.equal(negative.positiveMonochrome, false);
assert.equal(isMonochromePositive(applyInterpretationPatch(negative, { filmType: 'positive' })), false);
// A positive-mode switch keeps the kind.
assert.equal(isMonochromePositive(applyInterpretationPatch(bwSlide, { positiveMode: 'edit' })), true);

// Snapshots (the per-photo recipe, project files) keep it; a colour photo's
// snapshot does not grow the key.
const minimalSafe = (settings) => ({
  ...settings, filmBase: {}, dustRemoval: {}, lensCorrection: { params: {}, modes: {} }, curvePoints: { r: [], g: [], b: [] },
  curves: { r: [], g: [], b: [] }, repairStrokes: []
});
assert.equal(deepCopySanitizedSettings(minimalSafe({ filmType: 'positive', positiveMonochrome: true })).positiveMonochrome, true);
assert.equal(deepCopySanitizedSettings(minimalSafe({ filmType: 'positive' })).positiveMonochrome, false);
assert.equal(Object.hasOwn(deepCopySanitizedSettings(minimalSafe({ filmType: 'color' })), 'positiveMonochrome'), false);

// Shared recipes: the key is appended (the packed schema only grows).
assert.equal(RECIPE_KEYS.at(-1), 'positiveMonochrome');
const decoded = decodeRecipe(encodeRecipe({ filmType: 'positive', positiveMode: 'correct', positiveMonochrome: true, coreExposure: 5 }));
assert.equal(decoded.settings.positiveMonochrome, true);
assert.equal(decoded.settings.filmType, 'positive');

// Unopened photos synced with a recipe that names the type.
const synced = mergeStudioColors({ filmType: 'color', positiveMode: 'correct' }, { recipe: { filmType: 'positive', positiveMonochrome: true } });
assert.equal(isMonochromePositive(synced), true);

// Learned defaults: B&W slides learn apart from colour slides and B&W negatives.
const keys = ['color', 'bw', 'positive', 'bwPositive'].map((choice) => learnedDefaultsKey({ ...filmTypeFieldsOfChoice(choice), coreFilmPreset: 'none' }));
assert.equal(new Set(keys).size, 4);
assert.equal(keys[2], JSON.stringify(['NONE', '', 'positive']), 'existing keys are unchanged');

// Film-edge reads: clear marks on B&W film are a reversal edge print.
assert.equal(filmEdgeChoice({ filmKind: 'bw', polarity: 'light' }), 'bwPositive');
assert.equal(filmEdgeChoice({ filmKind: 'bw', polarity: 'dark' }), 'bw');
assert.equal(filmEdgeChoice({ filmKind: 'color', polarity: 'light' }), 'color', 'a colour negative read light stays contradictory, not retyped');
assert.equal(filmEdgeChoice({ filmKind: 'positive', polarity: 'light' }), 'positive');
assert.deepEqual(detectFilmType(null, { filmEdge: { found: true, filmKind: 'bw', polarity: 'light' } }),
  { filmType: 'positive', monochrome: true, confidence: 'high', reason: 'dx', evidence: [-20, -20, -20, 0] });
assert.deepEqual(detectFilmType(null, { filmEdge: { found: true, filmKind: 'bw', polarity: 'dark' } }),
  { filmType: 'bw', confidence: 'high', reason: 'dx', evidence: [-20, -20, 0, -20] });
const imported = detectedImportSettings(null, { detect: () => ({ filmType: 'positive', monochrome: true, confidence: 'high', reason: 'dx' }) });
assert.equal(isMonochromePositive(imported), true);
assert.equal(imported.filmTypeSource, 'auto');
const manual = detectedImportSettings(null, { automatic: false, filmType: 'positive', positiveMonochrome: true });
assert.equal(isMonochromePositive(manual), true, 'a manual import type keeps the kind');
const plainPositive = detectedImportSettings(null, { detect: () => ({ filmType: 'positive', confidence: 'medium', reason: 'noMask' }) });
assert.equal(plainPositive.positiveMonochrome, false, 'an unmasked colour frame stays a colour positive');

// The review queue does not flag a reversal edge read as contradictory.
const dxSettings = { filmTypeSource: 'auto', filmTypeConfidence: 'high', filmTypeReason: 'dx', filmEdge: { found: true, polarity: 'light', filmKind: 'bw' } };
assert.equal(frameNeedsReview({ settings: { ...dxSettings, filmType: 'positive', positiveMonochrome: true } }).reasons.includes('reviewDx'), false);
assert.equal(frameNeedsReview({ settings: { ...dxSettings, filmType: 'bw' } }).reasons.includes('reviewDx'), true);

console.log('bwPositiveType: choices, overrides, snapshots, recipes, sync, learned keys, edge reads and review');
