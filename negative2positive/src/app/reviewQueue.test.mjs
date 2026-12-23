import assert from 'node:assert/strict';
import { frameAsks, frameNeedsReview, frameNotice } from './reviewQueue.js';
for (const [settings, reason] of [
  [{ autoFrameMeta: { confidenceLevel: 'low', appliedMode: 'none', surround: true } }, 'reviewFrame'],
  [{ autoFrameMeta: { confidenceLevel: 'low', appliedMode: 'crop', lowConfidenceApplied: true }, cropRegion: { width: 10 } }, 'reviewFrame'],
  [{ autoFrameMeta: { analysisNeedsReview: true } }, 'reviewFrame'],
  [{ autoFrameMeta: { frameIncomplete: true } }, 'reviewFrame'],
  [{ filmTypeConfidence: 'low', filmTypeSource: 'auto' }, 'reviewFilmType'],
  [{ wbAutoConfidence: 'low' }, 'reviewWhiteBalance'],
  [{ filmEdge: { found: true, polarity: 'light', filmKind: 'color' } }, 'reviewDx'],
]) {
  assert.deepEqual(frameNeedsReview({ settings }).reasons, [reason]);
  assert.equal(frameNeedsReview({ settings: { ...settings, reviewed: true } }).needs, false);
}
assert.equal(frameNeedsReview({ status: 'error', settings: { reviewed: true } }).needs, true, 'acknowledging never hides a load error');
assert.equal(frameNeedsReview({ settings: { wbAutoConfidence: 'low', grayPointSampled: true } }).needs, false);
assert.equal(frameNeedsReview({ settings: { filmTypeConfidence: 'low', filmTypeSource: 'manual' } }).needs, false);
// Nothing was found because there was nothing to find: the scan is all picture.
assert.equal(frameNeedsReview({ settings: { autoFrameMeta: { confidenceLevel: 'low', appliedMode: 'none', surround: false, importAuto: true } } }).needs, false);
assert.equal(frameNeedsReview({ settings: { autoFrameMeta: { confidenceLevel: 'low', appliedMode: 'manual', surround: true, frameIncomplete: true }, cropRegion: { width: 10 } } }).needs, false, 'a crop made by hand');
assert.equal(frameAsks({ appliedMode: 'crop', surround: true }), false, 'cropped since');
assert.equal(frameAsks(null), false);

// The bar on top: what runs comes first (#249, R1-148), then the offer to split, then a doubt.
{
  const doubt = { appliedMode: 'none', surround: true, analysisNeedsReview: true };
  assert.deepEqual(frameNotice(doubt, { preparing: true, detecting: true, pictures: [1, 2] }), { key: 'preparingOriginal', status: 'preparing' });
  assert.deepEqual(frameNotice(doubt, { detecting: true, pictures: [1, 2] }), { key: 'detectingFrame', status: 'detecting' });
  assert.deepEqual(frameNotice({ appliedMode: 'crop' }, { pictures: [1, 2], reviewed: true }), { key: 'splitPictures', status: 'pictures' });
  assert.deepEqual(frameNotice(doubt), { key: 'analysisReview', status: 'none' });
  assert.deepEqual(frameNotice({ appliedMode: 'crop', lowConfidenceApplied: true }), { key: 'frameApplied', status: 'crop' });
  assert.deepEqual(frameNotice({ appliedMode: 'none', frameIncomplete: true }), { key: 'frameIncomplete', status: 'none' });
  assert.deepEqual(frameNotice({ appliedMode: 'none', surround: true }), { key: 'frameReview', status: 'none' });
  // Nothing to say of it, but what was done stays to be read (an agent, the smokes).
  assert.deepEqual(frameNotice(doubt, { reviewed: true }), { key: null, status: 'none' }, 'looked at');
  assert.deepEqual(frameNotice({ ...doubt, appliedMode: 'manual' }), { key: null, status: 'manual' }, 'cut by hand');
  assert.deepEqual(frameNotice({ appliedMode: 'crop' }), { key: null, status: 'crop' }, 'found');
  assert.deepEqual(frameNotice(null), { key: null, status: '' });
}
assert.equal(frameNeedsReview({}).needs, false);
// An edited photo was looked at: how it prints needs no second look, its crop and type still may.
assert.deepEqual(frameNeedsReview({ userEdited: true, qualityWarnings: ['reviewDeviation'],
  settings: { wbAutoConfidence: 'low', rollFrame: { outlier: true }, filmTypeConfidence: 'low' } }).reasons, ['reviewFilmType']);
// While Apply Crop's crop-area detection decides the live photo's image area,
// its provisional miss outcome is no reason to look at the frame (R1-148);
// the other reasons stay.
const provisional = { cropRegion: { width: 10 }, wbAutoConfidence: 'low', autoFrame: { lastDiagnostics: { importAuto: true, method: 'manual-image-window', analysisNeedsReview: true } } };
assert.deepEqual(frameNeedsReview({}, provisional).reasons, ['reviewFrame', 'reviewWhiteBalance']);
assert.deepEqual(frameNeedsReview({}, provisional, { areaPending: true }).reasons, ['reviewWhiteBalance']);
assert.deepEqual(frameNeedsReview({ status: 'error' }, provisional, { areaPending: true }).reasons, ['reviewLoadError', 'reviewWhiteBalance']);
console.log('review queue: all reasons and manual resolution passed');
