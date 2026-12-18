// Standalone Node test: the automatic colour correction is the user's choice.
// Runs the real main.js functions - run with:
// node negative2positive/src/app/colorCorrectionChoice.test.mjs
//
// - A photo starts without the correction, unless the roll has it (the
//   user's "whole roll"), the expired-roll session is on, or the smokes'
//   ?rescueDefault=on.
// - The correction and the automatic gray point exclude each other: switched
//   on, the automatic gains go; switched off, they are estimated again, as
//   a photo that was never corrected has them (the first conversion's
//   estimate, then the semantic one where the photo has a map). The user's
//   own white balance stays in both directions.
// - A queued photo takes the choice in its recipe (marked for the gray point
//   its next conversion estimates), or with its Studio colours when it has
//   no recipe yet; "whole roll" is offered while another photo differs from
//   the open one, and sets every photo and the roll's own choice in one
//   undo step.

import assert from 'node:assert/strict';
import { functionSource } from '../../test-fixtures/mainSettingsHarness.mjs';
import { estimateAutoWhiteBalance } from './autoWhiteBalance.js';
import { resolveAnalysisRegion, analysisPixelBounds } from '../analysis/analysisRegion.js';
import { downsampleImageDataForMaxDim } from '../runtime/imageDataOps.js';

const NAMES = [
  'handleCoreColorModelChange', 'startsColorCorrected', 'setItemColorCorrection', 'itemColorCorrected', 'rollColorCorrectionDiffers',
  'applyColorCorrectionToRoll', 'toggleColorCorrection', 'frameWantsAutoWhiteBalance',
  'dropAutomaticGrayPoint', 'estimateGrayPointWithoutCorrection', 'automaticWhiteBalanceResult',
  'analysisRegionSample', 'autoWbSampleFor', 'autoWbSampleKey'
];

// The functions over a state of the test's, with main.js's neighbours as
// stand-ins that record what they were asked.
function harness({ rescueDefault = false, state: initial = {} } = {}) {
  const state = {
    fileQueue: [], expiredSession: false, colorCorrectRoll: false, expiredEnabled: false, expiredAnalysis: null,
    filmType: 'color', positiveMode: 'correct', wbR: 1, wbG: 1, wbB: 1, wbAutoConfidence: null,
    wbUserOverride: false, grayPointSampled: false, wbSemanticApplied: false, semanticMap: null,
    autoFrame: { lastDiagnostics: null }, originalImageData: null, processedImageData: null,
    conversionSourceImageData: null, displayLevelImageData: null, sourcePending: false, autoWbSample: null,
    previewSourceImageData: null, currentStep: 3, cropping: false,
    ...initial
  };
  const calls = { undo: [], switched: [], toasts: [], persisted: 0, sliders: 0, listed: 0, recovery: 0 };
  let current = null;
  const deps = {
    RESCUE_DEFAULT_ON: rescueDefault, state, scheduleSilverSourceRefresh: () => {},
    getCurrentQueueItem: () => current,
    cloneSettings: settings => structuredClone(settings),
    usesSilverCoreConversion: () => true, sanitizePresetType: value => value,
    estimateAutoWhiteBalance, resolveAnalysisRegion, analysisPixelBounds, downsampleImageDataForMaxDim,
    sanitizeCropRegionForImage: region => region,
    baseSizeSource: () => state.originalImageData,
    updateWBSliders: () => { calls.sliders++; }, updateGrayPointGuideUI: () => {},
    setExpiredEnabled: (enabled, options) => { calls.switched.push({ enabled, ...options }); },
    singleExportActive: false, isDesktopBatchExportLocked: () => false,
    document: { body: { dataset: {} } },
    hasPendingCropDetection: () => false, settlePendingCropDetection: async () => {}, loadGeneration: 1, isCurrentLoad: () => true,
    currentPhotoExact: () => true, ensureFullDecodeWithNotice: async () => true,
    persistCurrentFileSettings: () => { calls.persisted++; },
    pushUndo: (label, options) => { calls.undo.push({ label, ...options }); },
    updateFileListUI: () => { calls.listed++; }, scheduleProjectRecovery: () => { calls.recovery++; },
    studioWorkspace: { sync() {}, text: key => `${key} {count}` },
    showToast: message => { calls.toasts.push(message); }
  };
  const functions = new Function(...Object.keys(deps), `${NAMES.map(functionSource).join('\n')}\nreturn { ${NAMES.join(', ')} };`)(...Object.values(deps));
  return { state, calls, deps, ...functions, open(item) { current = item; } };
}

// A scene of coloured blocks and a real gray area under a warm cast: the
// estimator is confident about it (autoWhiteBalance.test.mjs's scene).
function castScene({ castR = 1.25, castB = 0.8, size = 128 } = {}) {
  const data = new Uint8ClampedArray(size * size * 4);
  let seed = 7;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff; };
  const palette = [[190, 70, 60], [60, 170, 80], [70, 90, 200], [200, 160, 60]];
  const clamp = value => Math.max(0, Math.min(255, Math.round(value)));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let rgb;
    if (y < size * 0.3) { const v = 90 + Math.floor(random() * 70); rgb = [v, v, v]; }
    else { const c = palette[(Math.floor(x / 16) + Math.floor(y / 16)) % palette.length]; rgb = c.map(v => v + Math.floor(random() * 20) - 10); }
    data.set([clamp(rgb[0] * castR), clamp(rgb[1]), clamp(rgb[2] * castB), 255], (y * size + x) * 4);
  }
  return { data, width: size, height: size };
}
const gains = state => ({ wbR: state.wbR, wbG: state.wbG, wbB: state.wbB, wbAutoConfidence: state.wbAutoConfidence, wbSemanticApplied: state.wbSemanticApplied });
const NEUTRAL = { wbR: 1, wbG: 1, wbB: 1, wbAutoConfidence: null, wbSemanticApplied: false };

// ---- What a photo starts with ----
{
  assert.equal(harness().startsColorCorrected(), false, 'a new photo has no correction');
  assert.equal(harness({ state: { colorCorrectRoll: true } }).startsColorCorrected(), true, 'the roll\'s choice');
  assert.equal(harness({ state: { expiredSession: true } }).startsColorCorrected(), true, 'the expired-roll session');
  assert.equal(harness({ rescueDefault: true }).startsColorCorrected(), true, '?rescueDefault=on');
}

// ---- The open photo's switch ----
{
  // The button toggles through setExpiredEnabled, with its own undo label,
  // and does nothing without a converted photo or while the Studio is busy.
  const h = harness({ state: { processedImageData: castScene() } });
  h.toggleColorCorrection();
  h.state.expiredEnabled = true;
  h.toggleColorCorrection();
  assert.deepEqual(h.calls.switched, [{ enabled: true, undoLabel: 'colorCorrect' }, { enabled: false, undoLabel: 'colorCorrect' }]);
  for (const blocked of [{ processedImageData: null }, { cropping: true }]) {
    const idle = harness({ state: { processedImageData: castScene(), ...blocked } });
    idle.toggleColorCorrection();
    assert.deepEqual(idle.calls.switched, [], `no switch with ${JSON.stringify(Object.keys(blocked))}`);
  }
  const busy = harness({ state: { processedImageData: castScene() } });
  busy.deps.document.body.dataset.studioBusy = 'true';
  busy.toggleColorCorrection();
  assert.deepEqual(busy.calls.switched, [], 'no switch while the Studio is busy');
}

// ---- On drops the automatic gray point; off estimates it again ----
{
  const frame = castScene();
  const expected = estimateAutoWhiteBalance(frame);
  assert.notEqual(expected.confidence, 'low', 'the scene has a confident gray point');
  assert.ok(expected.wbR < 0.95 && expected.wbB > 1.05, `...against its warm cast: ${JSON.stringify(expected)}`);
  const automatic = { wbR: expected.wbR, wbG: expected.wbG, wbB: expected.wbB, wbAutoConfidence: expected.confidence, wbSemanticApplied: false };

  // Off: the gains of a photo that was never corrected.
  const h = harness({ state: { processedImageData: frame, originalImageData: frame } });
  h.estimateGrayPointWithoutCorrection();
  assert.deepEqual(gains(h.state), automatic, 'off gives the frame\'s automatic gray point');
  assert.equal(h.calls.sliders, 1, 'and the sliders show it');
  // On: they go.
  h.dropAutomaticGrayPoint();
  assert.deepEqual(gains(h.state), NEUTRAL, 'on drops the automatic gray point');
  // Off again: the same gains.
  h.estimateGrayPointWithoutCorrection();
  assert.deepEqual(gains(h.state), automatic, 'off and on again changes nothing');

  // The first conversion's sample of this source, where there is one, is
  // what the estimate reads: the frame on screen follows the viewport.
  const sample = castScene({ castR: 0.8, castB: 1.25 });
  const source = { width: 4000, height: 3000 };
  const sampled = harness({ state: { processedImageData: frame, originalImageData: frame, conversionSourceImageData: source, autoWbSample: { source, image: sample } } });
  sampled.estimateGrayPointWithoutCorrection();
  const ofSample = estimateAutoWhiteBalance(sample);
  assert.deepEqual([sampled.state.wbR, sampled.state.wbB], [ofSample.wbR, ofSample.wbB], 'the first conversion\'s sample is read');
  assert.notDeepEqual([sampled.state.wbR, sampled.state.wbB], [expected.wbR, expected.wbB]);
  // A sample of another source (an earlier geometry) is not.
  const stale = harness({ state: { processedImageData: frame, originalImageData: frame, conversionSourceImageData: source, autoWbSample: { source: {}, image: sample } } });
  stale.estimateGrayPointWithoutCorrection();
  assert.deepEqual([stale.state.wbR, stale.state.wbB], [expected.wbR, expected.wbB], 'a sample of another source is not');

  // With the photo's semantic map: the anchored estimate on top, as the
  // semantic pass left it on a photo that was never corrected.
  const labels = [];
  for (let i = 0; i < 64 * 64; i++) labels.push(Math.floor(i / 64) < 64 * 0.3 ? 11 : 4);
  const map = { width: 64, height: 64, labels, confidence: 0.9 };
  const anchored = estimateAutoWhiteBalance(downsampleImageDataForMaxDim(frame, 512), { anchors: map });
  assert.equal(anchored.anchored, true, 'the map anchors the estimate');
  assert.notEqual(anchored.confidence, 'low');
  const mapped = harness({ state: { processedImageData: frame, originalImageData: frame, semanticMap: map } });
  mapped.estimateGrayPointWithoutCorrection();
  assert.deepEqual(gains(mapped.state), { wbR: anchored.wbR, wbG: anchored.wbG, wbB: anchored.wbB, wbAutoConfidence: anchored.confidence, wbSemanticApplied: true },
    'a photo with a semantic map gets the anchored gray point');
  // ...which on drops as well.
  mapped.dropAutomaticGrayPoint();
  assert.deepEqual(gains(mapped.state), NEUTRAL);

  // The user's own white balance stays, in both directions.
  for (const owned of [{ grayPointSampled: true }, { wbUserOverride: true }]) {
    const user = harness({ state: { processedImageData: frame, originalImageData: frame, wbR: 1.3, wbB: 0.7, ...owned } });
    user.dropAutomaticGrayPoint();
    assert.deepEqual([user.state.wbR, user.state.wbB], [1.3, 0.7], `on keeps ${Object.keys(owned)}`);
    user.estimateGrayPointWithoutCorrection();
    assert.deepEqual([user.state.wbR, user.state.wbB], [1.3, 0.7], `off keeps ${Object.keys(owned)}`);
    assert.equal(user.calls.sliders, 0);
  }
  // B&W film and a frame whose crop needs review have no automatic gains.
  const bw = harness({ state: { processedImageData: frame, originalImageData: frame, filmType: 'bw' } });
  bw.estimateGrayPointWithoutCorrection();
  assert.deepEqual(gains(bw.state), NEUTRAL, 'B&W film gets no gains');
  const review = harness({ state: { processedImageData: frame, originalImageData: frame, autoFrame: { lastDiagnostics: { analysisNeedsReview: true } } } });
  review.estimateGrayPointWithoutCorrection();
  assert.deepEqual(gains(review.state), NEUTRAL, 'a frame that needs review gets no gains');
  // No converted photo: nothing to estimate.
  const empty = harness();
  empty.estimateGrayPointWithoutCorrection();
  assert.deepEqual(gains(empty.state), NEUTRAL);

  // A frame without a gray point (one flat colour): low confidence, no gains.
  const flat = { data: new Uint8ClampedArray(64 * 64 * 4).fill(255), width: 64, height: 64 };
  for (let i = 0; i < flat.data.length; i += 4) flat.data.set([200, 40, 40, 255], i);
  assert.equal(estimateAutoWhiteBalance(flat).confidence, 'low');
  const none = harness({ state: { processedImageData: flat, originalImageData: flat } });
  none.estimateGrayPointWithoutCorrection();
  assert.deepEqual(gains(none.state), { ...NEUTRAL, wbAutoConfidence: 'low' }, 'a low estimate applies nothing');
  // ...and on has nothing to drop there.
  none.dropAutomaticGrayPoint();
  assert.equal(none.state.wbAutoConfidence, 'low');
}

// ---- A queued photo takes the choice ----
{
  const h = harness();
  const recipe = extra => ({ filmType: 'color', expiredEnabled: false, wbR: 1, wbG: 1, wbB: 1, wbAutoConfidence: null, wbUserOverride: false, grayPointSampled: false, wbSemanticApplied: false, ...extra });

  // A recipe with automatic gains: on drops them.
  const automatic = { settings: recipe({ wbR: 0.9, wbB: 1.1, wbAutoConfidence: 'high', wbSemanticApplied: true }), isDirty: true, status: 'completed' };
  const before = automatic.settings;
  h.setItemColorCorrection(automatic, true);
  assert.notEqual(automatic.settings, before, 'the recipe is replaced, not edited in place');
  assert.equal(before.expiredEnabled, false);
  assert.deepEqual([automatic.settings.expiredEnabled, automatic.settings.wbR, automatic.settings.wbB, automatic.settings.wbAutoConfidence, automatic.settings.wbSemanticApplied],
    [true, 1, 1, null, false], 'on drops a recipe\'s automatic gains');
  assert.equal(automatic.automaticSettings, undefined);
  assert.deepEqual([automatic.isDirty, automatic.status], [false, 'pending'], 'the photo is exported again');
  assert.equal(h.itemColorCorrected(automatic), true);
  // Off again: marked for the gray point its next conversion estimates.
  h.setItemColorCorrection(automatic, false);
  assert.equal(automatic.settings.expiredEnabled, false);
  assert.equal(automatic.automaticSettings, true, 'off marks the recipe for the automatic gray point');
  assert.equal(h.itemColorCorrected(automatic), false);

  // The user's own white balance: kept on, and not marked off.
  for (const owned of [{ grayPointSampled: true }, { wbUserOverride: true }]) {
    const user = { settings: recipe({ wbR: 1.3, wbB: 0.7, ...owned }) };
    h.setItemColorCorrection(user, true);
    assert.deepEqual([user.settings.expiredEnabled, user.settings.wbR, user.settings.wbB], [true, 1.3, 0.7], `on keeps ${Object.keys(owned)}`);
    h.setItemColorCorrection(user, false);
    assert.deepEqual([user.settings.expiredEnabled, user.settings.wbR, user.settings.wbB], [false, 1.3, 0.7]);
    assert.equal(user.automaticSettings, undefined, `off does not ask for an automatic gray point over ${Object.keys(owned)}`);
  }
  // A low estimate is not a gain to drop; B&W film has no gray point to ask for.
  const low = { settings: recipe({ wbAutoConfidence: 'low' }) };
  h.setItemColorCorrection(low, true);
  assert.equal(low.settings.wbAutoConfidence, 'low');
  const bw = { settings: recipe({ filmType: 'bw', expiredEnabled: true }) };
  h.setItemColorCorrection(bw, false);
  assert.equal(bw.settings.expiredEnabled, false);
  assert.equal(bw.automaticSettings, undefined, 'B&W film is not marked');

  // A photo without a recipe takes it with its Studio colours, beside what
  // a Sync left there.
  const fresh = { settings: null, studioColors: { exposure: 0.4 } };
  assert.equal(h.itemColorCorrected(fresh), false, 'a photo nobody opened starts as a new photo does');
  h.setItemColorCorrection(fresh, true);
  assert.deepEqual(fresh.studioColors, { exposure: 0.4, expiredEnabled: true });
  assert.equal(fresh.settings, null);
  assert.equal(h.itemColorCorrected(fresh), true);
  h.setItemColorCorrection(fresh, false);
  assert.deepEqual(fresh.studioColors, { exposure: 0.4, expiredEnabled: false });
  assert.equal(h.itemColorCorrected(fresh), false);
  const untouched = { settings: null };
  h.state.colorCorrectRoll = true;
  assert.equal(h.itemColorCorrected(untouched), true, 'without a choice of its own, a photo has the roll\'s');
  h.state.colorCorrectRoll = false;

  // Edits kept from a stand-in's window override the recipe when the photo
  // opens: the choice goes there too, with the gains that window estimated.
  const windowed = { settings: null, pendingEdits: { expiredEnabled: false, wbR: 0.9, wbG: 1, wbB: 1.1, wbAutoConfidence: 'medium', exposure: 0.2 } };
  const edits = windowed.pendingEdits;
  h.setItemColorCorrection(windowed, true);
  assert.notEqual(windowed.pendingEdits, edits);
  assert.deepEqual(windowed.pendingEdits, { expiredEnabled: true, wbR: 1, wbG: 1, wbB: 1, wbAutoConfidence: null, wbSemanticApplied: false, exposure: 0.2 });
  assert.equal(h.itemColorCorrected(windowed), true, 'the kept edits decide what the photo opens with');
  const other = { settings: null, pendingEdits: { exposure: 0.2 } };
  h.setItemColorCorrection(other, true);
  assert.deepEqual(other.pendingEdits, { exposure: 0.2 }, 'edits without the choice are left alone');

  // The open photo is what the Studio shows, not what its recipe says.
  const open = { settings: recipe({ expiredEnabled: false }) };
  h.open(open);
  h.state.originalImageData = castScene();
  h.state.expiredEnabled = true;
  assert.equal(h.itemColorCorrected(open), true, 'the open photo: the live switch');
  assert.equal(h.itemColorCorrected(open, null), false, 'asked as a queued photo: its recipe');
}

// ---- "Whole roll" ----
{
  const h = harness({ state: { processedImageData: castScene(), originalImageData: castScene(), expiredEnabled: true } });
  const recipe = on => ({ filmType: 'color', expiredEnabled: on, wbR: 0.9, wbG: 1, wbB: 1.1, wbAutoConfidence: 'high', wbUserOverride: false, grayPointSampled: false, wbSemanticApplied: false });
  const open = { settings: recipe(false) };
  const opened = { settings: recipe(false) };
  const fresh = { settings: null };
  h.open(open);
  h.state.fileQueue = [open];
  assert.equal(h.rollColorCorrectionDiffers(), false, 'one photo is no roll');
  h.state.fileQueue = [open, opened, fresh];
  assert.equal(h.rollColorCorrectionDiffers(), true, 'offered while another photo differs from the open one');

  await h.applyColorCorrectionToRoll();
  assert.equal(h.state.colorCorrectRoll, true, 'the roll has the choice, for the photos added later');
  assert.deepEqual(h.calls.undo, [{ label: 'rollColorCorrect', manualEdit: false }], 'one undo step, not an edit of the open photo');
  assert.equal(h.calls.persisted, 1, 'the open photo\'s recipe is saved first');
  assert.deepEqual([opened.settings.expiredEnabled, opened.settings.wbR, opened.settings.wbAutoConfidence], [true, 1, null], 'a recipe is corrected and loses its automatic gains');
  assert.deepEqual(fresh.studioColors, { expiredEnabled: true }, 'a photo nobody opened takes it with its Studio colours');
  assert.equal(open.settings.expiredEnabled, false, 'the open photo\'s recipe is its own (persistCurrentFileSettings)');
  assert.deepEqual(h.calls.toasts, ['colorCorrectRollDone 3'], 'the toast counts the whole roll');
  assert.equal(h.rollColorCorrectionDiffers(), false, 'nothing differs afterwards');
  assert.equal(h.itemColorCorrected({ settings: null }), true, 'a photo added now starts corrected');

  // Off for the open photo, then for the roll.
  h.state.expiredEnabled = false;
  assert.equal(h.rollColorCorrectionDiffers(), true);
  await h.applyColorCorrectionToRoll();
  assert.equal(h.state.colorCorrectRoll, false);
  assert.deepEqual([opened.settings.expiredEnabled, opened.automaticSettings], [false, true], 'a recipe switched off is marked for the automatic gray point');
  assert.deepEqual(fresh.studioColors, { expiredEnabled: false });
  assert.deepEqual(h.calls.toasts.at(-1), 'colorCorrectRollCleared 3');
  assert.equal(h.calls.undo.length, 2);

  // Nothing while the Studio is busy, cropping, or before the photo is converted.
  for (const blocked of [{ cropping: true }, { processedImageData: null }, { currentStep: 2 }]) {
    const idle = harness({ state: { processedImageData: castScene(), expiredEnabled: true, ...blocked } });
    const other = { settings: null };
    idle.state.fileQueue = [{ settings: null }, other];
    await idle.applyColorCorrectionToRoll();
    assert.equal(other.studioColors, undefined, `nothing with ${JSON.stringify(Object.keys(blocked))}`);
    assert.equal(idle.state.colorCorrectRoll, false);
  }
}

console.log('colorCorrectionChoice tests passed');

// Switching from a model that estimated automatic WB should leave a neutral
// response alone. Explicit manual and sampled balances still take precedence.
for (const ownership of ['auto', 'wbUserOverride', 'grayPointSampled']) {
  const h = harness({ state: { coreColorModel: 'neutral-axis', wbR: 1.25, wbB: 0.8,
    wbAutoConfidence: 'high', wbSemanticApplied: true, [ownership]: true } });
  h.handleCoreColorModelChange();
  assert.deepEqual([h.state.wbR, h.state.wbB], ownership === 'auto' ? [1, 1] : [1.25, 0.8]);
  assert.equal(h.frameWantsAutoWhiteBalance(h.state), false);
  assert.equal(h.automaticWhiteBalanceResult(castScene(), h.state), null);
  if (ownership === 'auto') {
    assert.equal(h.state.wbSemanticApplied, false);
    h.state.coreColorModel = 'standard';
    assert.ok(h.frameWantsAutoWhiteBalance(h.state));
  }
}
