import { createFilmPresetSelection } from './filmPresetSelection.js';
import { studioSource } from './controllerTestSource.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { createHarness, samePixels } from './geometryTestHarness.mjs';
const filmType = await import(process.env.NC229_FILM_TYPE_SOURCE
  ? pathToFileURL(process.env.NC229_FILM_TYPE_SOURCE).href : './filmTypeOverride.js');
import { encodeRecipe, decodeRecipe, RECIPE_KEYS } from './recipes.js';
import { sanitizeSemanticMap } from './semanticAnchors.js';
const { hasWindowEdits, overlayWindowEdits, analysisAreaEdited, confirmedImageArea } = await import(process.env.NC229_PROVISIONAL_SOURCE
  ? pathToFileURL(process.env.NC229_PROVISIONAL_SOURCE).href : './provisionalPhoto.js');
import { mergeStudioColors } from './studioSettings.js';
import { buildRollProject, serializeRollProject, parseRollProject } from './rollProject.js';
const { deepCopySanitizedSettings } = await import(process.env.NC229_SNAPSHOT_SOURCE
  ? pathToFileURL(process.env.NC229_SNAPSHOT_SOURCE).href : './settingsSnapshot.js');
import { convertFrameWithRouter, resolveConversionMode } from '../pipeline/conversionRouter.js';
import { analyzeSilverCoreFrame } from '../pipeline/silverAdapter.js';
import { aggregateRollAnalysis, measureNegativeMean, sanitizeRollFrameForSettings, rollFrameExposureUnits, rollFrameFor, rollFrameLayers, rollFrameLevels } from './rollAnalysis.js';
import { ROLL_REASON } from './rollFilmType.js';
import { createEditScope } from './editScope.js';
import { createSharedEdits, givePatch } from './sharedEdits.js';
import { balancesItself } from './colorModel.js';
import { applyPreparedAdjustmentsToBuffer, applyPreparedAdjustmentsToBuffer16 } from '../pipeline/adjustmentPipeline.js';
import { resolveAnalysisRegion, analysisPixelBounds } from '../analysis/analysisRegion.js';
import { picturesSampled, sampledArea } from '../analysis/colourArea.js';
import { clearFilmBase, onClearFilm, CLEAR_FILM } from './clearFilmBase.js';
import { planeBuffersOf, sharesPlaneBuffers, markOwnedPlanes } from '../runtime/planeRelease.js';
import { downsampleImageDataForMaxPixels, downsampleImageDataForMaxDim } from '../runtime/imageDataOps.js';
import { analyzeExpiredFilm, defaultExpiredRescueParams, sanitizeExpiredAnalysis, sanitizeExpiredRescueParams,
  EXPIRED_RESCUE_DEFAULTS, EXPIRED_RESCUE_KEYS } from '../pipeline/expiredRescue.js';

// Real production writers, recipe codec, batch processor, conversion, rescue
// and 8/16 adjustment kernels. UI and spatial-worker availability are leaves.
// The identical assertions run against an immutable main.js at the pinned base.
const source = process.env.NC229_CALLER_SOURCE ? readFileSync(process.env.NC229_CALLER_SOURCE, 'utf8') : studioSource('filmEdgeControls', 'recipeControls', 'learningControls', 'recipeValues', 'settingsValidation', 'importDefaults', 'frameDevelopment', 'importFilmTypes', 'whiteBalanceSession', 'lensProcessing');
const fn = name => {
  const start = new RegExp(`^    (?:async )?function ${name}\\(`, 'm').exec(source)?.index;
  assert.notEqual(start, undefined, name);
  return source.slice(start, source.indexOf('\n    }', start) + 6);
};
const map = sanitizeSemanticMap({ width: 2, height: 1, labels: [0, 4], confidence: .95 });
const width = 64, height = 48, data16 = new Uint16Array(width * height * 4);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const at = (y * width + x) * 4, value = 9000 + ((x * 71 + y * 157) % 35000);
  for (let c = 0; c < 3; c++) data16[at + c] = Math.min(65535, Math.round(value * (x < width / 2 ? [1.25, 1, .8] : [.7, 1.15, .85])[c]));
  data16[at + 3] = 65535;
}
const base = new ImageData(Uint8ClampedArray.from(data16, v => v >>> 8), width, height);
base.__image16 = { width, height, data: data16 };
const canon = value => JSON.parse(JSON.stringify(value));
const selection = process.env.NC229_ROUTE_CASE || 'all';
const functions = ['recipePatch', 'saidByRecipe', 'applyRecipeSettings', 'recipeForOthers', 'applyRecipeToCurrent', 'applyDetectedFilmToCurrent', 'chooseFilmType', 'mergeImportFilmEdge', 'mirrorCropForRotatedFrame',
  'remeasureExpiredAfterRetype', 'expiredInterpretation', 'expiredSourceKey', 'expiredAnalysisSample',
  'applyExpiredAnalysisDefaults', 'runExpiredAnalysis', 'maybeAnalyzeExpiredRescue', 'measureExpiredAnalysisForExport',
  'applyFrameExpiredAnalysis', 'processFileWithSettings', 'frameWantsAutoWhiteBalance',
  'resolveLensCorrection', 'lensCorrectionActive', 'perPhotoSettingsFallback', 'withPendingEdits',
  'sanitizeSettings', 'sanitizeNumeric', 'clampBetween', 'sanitizeCurveLut', 'sanitizeCurvePointChannel', 'buildCurveLutFromPoints',
  'makeLinearCurvePoints', 'makeLinearCurveLut', 'extractCurrentSettings', 'cloneSettings',
  'sanitizeDustRemoval', 'addFilesToQueue', 'captureRollTransaction', 'restoreRollTransaction', 'reachedBy', 'flatFieldFor',
  'createQueueItemId', 'persistCurrentFileSettings', 'buildCurrentProject', 'sanitizeProjectSettings', 'sanitizeProjectEdits',
  'getEffectiveFilmType', 'usesSilverCoreConversion', 'buildCoreConversionSettings', 'buildRouterSettings', 'localExposureGeometryFor',
  'getCurrentQueueItem', 'markCurrentFileDirty', 'retypeImportItem', 'withPendingEditsOf', 'photoSettingsKey', 'dustRemovalOfItem', 'sanitizeDustRemoval',
  'resolvePendingFrameEdits', 'frameMetaWithWindowIntent', 'windowFrameIntent'];
const modeStart = source.indexOf("    document.getElementById('positiveModeSelect').addEventListener('change', event => {");
const modeEnd = source.indexOf('\n    });', modeStart) + 8;
assert.ok(modeStart > 0 && modeEnd > modeStart);

async function fixture({ type = 'positive', mode = 'correct', manual = false, roll = null } = {}) {
  const h = createHarness(base), { context: c, target, state } = h;
  target.selectFilmPreset = createFilmPresetSelection({
    frameGeneration: () => target.loadGeneration, editRevision: () => target.manualEditRevision,
    restoreSelection() {}, onFailure: () => assert.fail('missing preset')
  });
  Object.assign(state, EXPIRED_RESCUE_DEFAULTS, { filmType: type, positiveMode: mode, currentStep: 3,
    filmTypeSource: 'auto', expiredEnabled: true, expiredSession: true, semanticMap: structuredClone(map),
    filmBase: { r: 228, g: 194, b: 144, method: 'manual' }, filmBaseSet: true, coreBorderBuffer: 0,
    coreExposure: 19, expiredBrightness: 17, expiredContrast: 23, expiredNeutralize: 61,
    wbR: 1.17, wbG: 1, wbB: .86, wbAutoConfidence: 'high', wbUserOverride: manual,
    wbSemanticApplied: true, grayPointSampled: false,
    curves: Object.fromEntries(['r', 'g', 'b'].map(ch => [ch, Uint8Array.from({ length: 256 }, (_, i) => i)])),
    expiredBrightnessUserOverride: false, expiredContrastUserOverride: false });
  const file = { name: 'routes.png', size: 1 }, timers = [], measurements = [], listeners = {};
  state.loadedFile = file;
  state.currentFileIndex = 0;
  state.fileQueue = [{ id: 'active', file, selected: true, settings: null }];
  const editScope = createEditScope({ state, current: () => c.getCurrentQueueItem() });
  const adjusted = (image, settings, depth) => {
    const output = new ImageData(new Uint8ClampedArray(image.data.length), image.width, image.height);
    (depth === 16 ? applyPreparedAdjustmentsToBuffer16 : applyPreparedAdjustmentsToBuffer)(image, settings, output);
    return output;
  };
  Object.assign(target, filmType, { mobileRecovery: null, RECIPE_KEYS, EXPIRED_RESCUE_DEFAULTS, EXPIRED_RESCUE_KEYS,
    sanitizeSemanticMap, sanitizeExpiredAnalysis, sanitizeExpiredRescueParams, analyzeExpiredFilm, defaultExpiredRescueParams,
    resolveAnalysisRegion, analysisPixelBounds, picturesSampled, sampledArea, downsampleImageDataForMaxPixels, downsampleImageDataForMaxDim,
    hasWindowEdits, overlayWindowEdits, analysisAreaEdited, confirmedImageArea, mergeStudioColors, planeBuffersOf, sharesPlaneBuffers, markOwnedPlanes,
    deepCopySanitizedSettings, buildRollProject,
    decodedRecipe: null, expiredAnalysisKey: null, expiredTabPending: false,
    coreReprocessToken: 4, displayedFrameToken: 4, processNegativeInFlight: null,
    document: { body: { dataset: {} }, querySelectorAll: () => [],
      getElementById: () => ({ value: '', classList: { toggle() {} }, addEventListener: (_event, callback) => { listeners.mode = callback; } }) },
    sanitizePresetType: v => ['positive', 'color', 'bw'].includes(v) ? v : 'color',
    inferFilmTypeFromLegacyPreset: (_v, fallback) => fallback,
    sanitizeCoreColorModel: (v, fallback) => v || fallback, sanitizeCoreEnhancedProfile: (v, fallback) => v || fallback,
    sanitizeFilmBase: (v, fallback) => structuredClone(v || fallback),
    sanitizeFilmEdgeForSettings: v => v ? { checked: true, ...structuredClone(v) } : null,
    sanitizeRollFrameForSettings, rollFrameExposureUnits, rollFrameFor, rollFrameLayers, rollFrameLevels, balancesItself,
    sanitizeLensCorrection: v => ({ enabled: false, params: {}, modes: {}, ...v }),
    normalizePaperId: v => v || 'none', normalizeToningId: v => v || 'none',
    sanitizeRepairStrokes: v => v || [], sanitizeFrameMetadata: v => v || {},
    sanitizeLookForSettings: v => v || null, sanitizeLocalExposureForSettings: () => null,
    requiresFilmBase: () => false,
    baseSizeSource: () => base, pendingGeometryEdits: () => null,
    createPerfTrace: () => ({ mark() {}, end() {} }),
    getColorAnalysisSample: () => null,
    convertFrameOffMainThread: convertFrameWithRouter,
    renderGeometryChain: async image => image,
    applyLensCorrectionWithSettings: async image => image,
    applyAdjustmentsWithSettings: async (image, s, options) => adjusted(image, s, options.bitDepth),
    dirtyFileListTimer: 0, automaticRollRevision: 0, editScope, studioBackgroundReady: () => true,
    hasPendingCropDetection: () => false, currentPhotoExact: () => true,
    automaticRollItemKey: item => JSON.stringify(item.settings), withoutLearnedDefaults: settings => settings,
    relearnImportSettings: settings => settings,
    savedProjectThumbnail: () => ({}), ensureFullDecodeWithNotice: async () => true,
    appConfirm: async () => true, i18n: { en: {} }, currentLang: 'en',
    studioWorkspace: { sync() {}, text: () => 'Apply settings' },
    runImportDetections: async image => ({ image, read: { result: null } }),
    measureExpiredAnalysisWithSpatial: async () => null,
    runExpiredSpatialAnalysis: () => Promise.resolve(false),
    createDefaultSettings: (_image, item) => ({ ...c.sanitizeSettings(state), expiredAnalysis: null, semanticMap: null,
      ...item?.filmTypeOverride, filmEdge: { checked: true } }),
    clearFilmBase, onClearFilm, CLEAR_FILM,
    loadDxFilmTable: async () => ({}), describeDxFilm: () => ({ filmKind: 'bw', primaryName: 'B&W' }),
    settleImportFilmType: (_item, settings) => settings, learnedImportSettings: async settings => settings,
    shortFilmName: v => v, getInterpolatedText: (_key, _values, fallback) => fallback,
    getLocalizedText: (_key, fallback) => fallback, loadGeneration: 1,
    setTimeout: callback => { timers.push(callback); },
    scheduleSilverSourceRefresh: () => { target.coreReprocessToken++; },
    flushScheduledCoreReprocess: async () => {
      // As the core reprocess converts: with the colour-analysis sample of
      // the frame's area, whose preview the rescue measures.
      // The context's getColorAnalysisSample: the real one where a test
      // installed it (interpretationHistory), else this harness's stub.
      const analysisImageData = vm.runInContext('getColorAnalysisSample', c)(state);
      state.processedImageData = await convertFrameWithRouter({ imageData: base, settings: target.buildRouterSettings(state),
        options: { forceFullProcess: true, analysisImageData } });
      target.displayedFrameToken = target.coreReprocessToken;
    },
    settleMeasurementInputs: async (measure, current) => { if (current()) measure(); }
  });
  vm.runInContext(functions.map(fn).join('\n'), c);
  if (/^    function copiedFrameAnalysisMatches\(/m.test(source)) vm.runInContext(fn('copiedFrameAnalysisMatches'), c);
  if (/^    function adoptFrameExpiredAnalysis\(/m.test(source)) vm.runInContext(fn('adoptFrameExpiredAnalysis'), c);
  vm.runInContext(source.slice(modeStart, modeEnd), c);
  // An edit shared with a selection, wired as main.js wires it.
  target.sharedEdits = createSharedEdits({
    scope: editScope, current: () => c.getCurrentQueueItem(),
    read: (settings = state) => deepCopySanitizedSettings(c.sanitizeSettings(settings, { fallbackSettings: state }), {
      autoFrameMeta: settings === state ? state.autoFrame.lastDiagnostics : settings.autoFrameMeta }),
    frameOf: size => size, turnCrop: crop => crop, correct: () => {},
    adapt: (item, patch) => { if (Object.hasOwn(patch, 'flatFieldId')) patch.flatFieldId = c.flatFieldFor(item, patch.flatFieldId); },
    capture: c.captureRollTransaction, restore: c.restoreRollTransaction,
    keep: (entry, kept) => { entry.settings.rollTransaction = kept; }
  });
  c.shareWithOthers = changes => target.sharedEdits.include(changes);
  for (const type of ['color', 'bw', 'positive']) listeners[type] = () => c.chooseFilmType(type);
  const realAnalyze = target.analyzeExpiredFilm;
  target.analyzeExpiredFilm = (...args) => { measurements.push(args); return realAnalyze(...args); };
  if (roll) {
    // Levels and exposure offsets for the roll are what the earlier models share.
    state.coreColorModel = 'standard';
    const channelData = await analyzeSilverCoreFrame(base, target.buildCoreConversionSettings(state), resolveConversionMode(state));
    const darker = new ImageData(Uint8ClampedArray.from(base.data, (v, i) => i % 4 === 3 ? v : Math.round(v * Math.pow(.5, 1 / 2.2))), width, height);
    const measured = aggregateRollAnalysis([base, darker, darker].map((image, i) => ({ id: i,
      filmBase: state.filmBase, channelData, negativeMean: measureNegativeMean(image, 0) })));
    state.rollFrame = sanitizeRollFrameForSettings({ rollId: 'recipient-roll', channelData: measured.channelData,
      ...measured.frames[0], locked: true, equalize: true, ...roll });
    assert.ok(state.rollFrame.channelData && state.rollFrame.offsetStops > .9, 'real histogram/density aggregation produces a meaningful recipient offset');
  }
  await target.flushScheduledCoreReprocess();
  c.runExpiredAnalysis();
  measurements.length = 0;
  const old = target.extractCurrentSettings();
  state.fileQueue[0].settings = structuredClone(old);
  return { ...h, file, timers, measurements, old, adjusted, listeners };
}
let cases = 0;
// Locked records from real histogram/density aggregation must disappear
// before either live or saved conversion sees a different interpretation.
const interpretations = [
  ['color', 'correct'], ['bw', 'correct'], ['positive', 'correct'], ['positive', 'edit']
];
for (const route of ['live-controls', 'live-recipe', 'live-detected', 'automatic', 'shared', 'pending-overlay']) {
  if (selection !== 'all' && selection !== route) continue;
  const crossings = route === 'live-controls' ? interpretations.flatMap(before => interpretations.filter(after => before !== after).map(after => [before, after]))
    : route === 'pending-overlay' ? [[interpretations[0], interpretations[1]], [interpretations[2], interpretations[3]]]
    : [[interpretations[0], interpretations[1]], [interpretations[2], interpretations[1]]];
  for (const [before, after] of crossings) {
    const name = `${route} ${before.join('/')} -> ${after.join('/')}`;
    if (process.env.NC229_LIVE_CROSSING && process.env.NC229_LIVE_CROSSING !== `${before.join('-')}-${after.join('-')}`) continue;
    const f = await fixture({ type: before[0], mode: before[1], manual: true, roll: {} });
    const { context: c, state, target, old } = f;
    const item = c.getCurrentQueueItem(), unrelated = { id: 'other', file: { name: 'other.png' }, settings: c.cloneSettings(old) };
    const initialHistory = target.undoStack.length;
    if (route.startsWith('live-')) {
      item.pendingFrameEdit = { intent: c.windowFrameIntent(old, old), baseline: c.cloneSettings(old) };
      item.pendingEdits = { filmType: old.filmType, positiveMode: old.positiveMode, coreExposure: 19 };
    }
    const originalKey = c.photoSettingsKey(item);
    state.rollAnalysis = { equalize: true };
    state.fileQueue.push(unrelated);
    const untouched = canon(unrelated.settings);
    const patch = { filmType: after[0], positiveMode: after[1] };
    let recipe;
    if (route === 'live-controls') {
      if (before[0] !== after[0]) f.listeners[after[0]]();
      if (state.positiveMode !== after[1]) f.listeners.mode({ target: { value: after[1] } });
    } else if (route === 'live-recipe') {
      target.decodedRecipe = decodeRecipe(encodeRecipe(patch)); c.applyRecipeToCurrent();
    } else if (route === 'live-detected') {
      state.filmEdge = { found: true, filmKind: after[0] }; await c.applyDetectedFilmToCurrent();
    } else if (route === 'automatic') {
      item.automaticDefaults = c.cloneSettings(old);
      c.retypeImportItem({ rekeys: new Set() }, item, { choice: after[0], confidence: 'medium', reason: ROLL_REASON });
      recipe = c.cloneSettings(item.settings);
      assert.equal(item.automaticDefaults.rollFrame, null, 'automatic defaults cannot retain old roll analysis');
    } else if (route === 'shared') {
      // What a person says of the open photo is said of the photos chosen with it.
      c.editScope.all();
      f.listeners[after[0]]();
      assert.equal(target.sharedEdits.share(), 1);
      c.editScope.clear();
      recipe = c.cloneSettings(unrelated.settings);
      assert.equal(recipe.filmTypeSource, 'manual', 'a choice, not a guess');
      assert.equal(unrelated.filmTypeOverride.filmType, after[0], 'the accepted manual choice remains');
    } else {
      recipe = c.withPendingEditsOf(patch, c.cloneSettings(old));
      item.settings = c.cloneSettings(recipe);
    }
    recipe ||= c.extractCurrentSettings();
    const backingBefore = canon(item.settings);
    const deferredBefore = route.startsWith('live-') ? canon({ baseline: item.pendingFrameEdit.baseline, edits: item.pendingEdits }) : null;
    const fresh = { ...recipe, rollFrame: null, semanticMap: null, expiredAnalysis: null };
    const router = c.buildRouterSettings(recipe), comparisons = [];
    f.measurements.length = 0;
    for (const depth of [8, 16]) {
      const count = f.measurements.length;
      const actual = await c.processFileWithSettings(f.file, c.cloneSettings(recipe), { sourceImageData: base, bitDepth: depth });
      const measured = f.measurements.length - count;
      const reference = await c.processFileWithSettings(f.file, c.cloneSettings(fresh), { sourceImageData: base, bitDepth: depth });
      const samples = depth === 16 ? actual.__image16.data : actual.data;
      const expected = depth === 16 ? reference.__image16.data : reference.data;
      const differences = samples.reduce((n, v, i) => n + Number(v !== expected[i]), 0);
      console.log(`${name} ${depth}-bit: measurements=${measured}, exposure=${router.exposure}, differing samples=${differences}`);
      comparisons.push({ samples, expected, measured, differences, depth });
    }
    for (const { samples, expected, measured, differences, depth } of comparisons) {
      assert.equal(differences, 0, `${name}: exact fresh ${depth}-bit locked-roll samples`);
      assert.deepEqual(Array.from(samples), Array.from(expected));
      assert.equal(measured, 1, `${name}: exactly one recipient measurement`);
    }
    assert.equal(recipe.rollFrame, null, `${name}: old roll record invalidated`);
    assert.equal(router.analysisOverride, null, `${name}: old histogram excluded`);
    assert.equal(router.exposure, recipe.coreExposure, `${name}: old density offset excluded`);
    assert.equal(recipe.semanticMap, null, `${name}: old anchors invalidated`);
    assert.equal(recipe.expiredAnalysis, null, `${name}: old rescue invalidated`);
    if (route.startsWith('live-')) {
      assert.equal(backingBefore.rollFrame, null, `${name}: active backing roll invalidated before save`);
      assert.equal(backingBefore.semanticMap, null, `${name}: active backing anchors invalidated before save`);
      assert.equal(backingBefore.expiredAnalysis, null, `${name}: active backing rescue invalidated before save`);
      assert.deepEqual([backingBefore.filmType, backingBefore.positiveMode], [state.filmType, state.positiveMode], 'backing interpretation follows live choice');
      assert.equal(deferredBefore.baseline.rollFrame, null, 'deferred baseline cannot reinstall old roll metadata');
      assert.deepEqual([deferredBefore.edits.filmType, deferredBefore.edits.positiveMode], [state.filmType, state.positiveMode], 'deferred choice cannot override the latest live interpretation');
      assert.notEqual(c.photoSettingsKey(item), originalKey, 'old session recipe key cannot restore stale analysis');
      for (const timer of f.timers.splice(0)) await timer();
      if (!state.expiredAnalysis) { await target.flushScheduledCoreReprocess(); c.runExpiredAnalysis(); }
      const settled = c.extractCurrentSettings();
      for (const { expected, depth } of comparisons) {
        const live = f.adjusted(state.processedImageData, settled, depth);
        assert.deepEqual(Array.from(depth === 16 ? live.__image16.data : live.data), Array.from(expected), `${name}: actual live/batch ${depth}-bit parity`);
      }
      c.persistCurrentFileSettings({ silent: true, force: true });
      const project = parseRollProject(serializeRollProject(c.buildCurrentProject({ persist: true })));
      const reopened = c.sanitizeProjectSettings(project.files[0].settings);
      c.restoreSettings(reopened, { refreshDisplay: false });
      assert.equal(state.rollFrame, null, 'save/reopen does not reinstall old roll record');
      assert.deepEqual(canon(state.expiredAnalysis), canon(settled.expiredAnalysis), 'save/reopen adopts valid new rescue');
      if (['live-controls', 'live-recipe', 'live-detected'].includes(route)) {
        const historySteps = target.undoStack.length - initialHistory;
        for (let i = 0; i < historySteps; i++) await c.performUndo();
        assert.deepEqual(canon(state.rollFrame), canon(old.rollFrame), 'Undo retains the matching old roll record');
        for (let i = 0; i < historySteps; i++) await c.performRedo();
        assert.equal(state.rollFrame, null, 'Redo retains interpretation invalidation');
        assert.deepEqual(canon(state.expiredAnalysis), canon(settled.expiredAnalysis), 'Redo retains matching new measurement');
      }
    }
    if (route !== 'shared') assert.deepEqual(canon(unrelated.settings), untouched, 'other photos retain valid analysis');
    assert.deepEqual(canon(state.filmBase), canon(old.filmBase), 'manual film base preserved');
    assert.deepEqual([recipe.wbR, recipe.wbG, recipe.wbB], [old.wbR, old.wbG, old.wbB], 'manual WB preserved');
    f.pool.dispose(); cases++;
  }
}
if (selection === 'all' || selection === 'live-unchanged') {
  for (const [type, mode] of interpretations) for (const manual of [false, true]) {
    const f = await fixture({ type, mode, manual, roll: {} }), { context: c, state, old } = f;
    const item = c.getCurrentQueueItem(), count = f.measurements.length;
    const keys = ['rollFrame', 'semanticMap', 'expiredAnalysis', 'wbR', 'wbG', 'wbB', 'wbAutoConfidence'];
    const liveBefore = Object.fromEntries(keys.map(key => [key, canon(state[key])]));
    f.listeners[type]();
    if (type === 'positive') f.listeners.mode({ target: { value: mode } });
    for (const timer of f.timers.splice(0)) await timer();
    for (const key of keys) {
      assert.deepEqual(canon(state[key]), liveBefore[key], 'same live interpretation retains genuine analysis/WB');
      assert.deepEqual(canon(item.settings[key]), canon(old[key]), 'same backing interpretation retains genuine analysis/WB');
    }
    assert.equal(item.settings.filmTypeSource, 'manual', 'matching manual choice is retained in the backing recipe');
    const confirmed = c.applyFilmTypeOverride(c.cloneSettings(old), { filmType: type, positiveMode: mode });
    assert.deepEqual(canon(confirmed.rollFrame), canon(old.rollFrame), 'matching manual override keeps valid roll locks');
    for (const depth of [8, 16]) {
      const actual = await c.processFileWithSettings(f.file, confirmed, { sourceImageData: base, bitDepth: depth });
      const reference = await c.processFileWithSettings(f.file, c.cloneSettings(old), { sourceImageData: base, bitDepth: depth });
      assert.deepEqual(Array.from(actual.data), Array.from(reference.data), 'unchanged interpretation retains exact pixels');
      if (depth === 16) samePixels(actual, reference, 'unchanged interpretation retains exact low bits');
    }
    assert.equal(f.measurements.length, count, 'unchanged inputs require no new measurement');
    f.pool.dispose(); cases++;
  }
}
if (selection === 'all' || selection === 'locked-preservation') {
  for (const roll of [{}, { equalize: false }, { locked: false }, { locked: false, outlier: true, reasons: ['base-density'] }]) {
    {
      const route = 'shared';
      const f = await fixture({ type: 'color', manual: true, roll }), { context: c, target, state, old } = f;
      const recipient = { id: 'valid-roll', file: { name: 'valid-roll.png' }, selected: true, settings: c.cloneSettings(old) };
      state.fileQueue.push(recipient);
      // The open photo has a roll record of its own; a grey point is taken on it for both.
      c.restoreSettings({ ...old, rollFrame: { ...old.rollFrame, rollId: 'donor-roll', offsetStops: -.5 } }, { refreshDisplay: false });
      c.editScope.all();
      target.sharedEdits.begin(c.pushUndo('whiteBalance'));
      Object.assign(state, { wbR: 1.23, wbUserOverride: true, grayPointSampled: true, expiredContrast: 0, expiredContrastUserOverride: true });
      assert.equal(target.sharedEdits.share(), 1);
      c.editScope.clear();
      assert.deepEqual([recipient.settings.wbR, recipient.settings.expiredContrast], [1.23, 0], 'the edit reached the other photo');
      assert.deepEqual(canon(recipient.settings.rollFrame), canon(old.rollFrame), `${route}: matching recipient retains its own lock/density/outlier semantics`);
      assert.notEqual(recipient.settings.rollFrame, old.rollFrame, 'roll record is cloned');
      assert.deepEqual(canon(recipient.settings.semanticMap), canon(old.semanticMap), 'matching recipient anchors retained');
      assert.deepEqual(canon(recipient.settings.expiredAnalysis), canon(old.expiredAnalysis), 'matching recipient rescue retained');
      const router = c.buildRouterSettings(recipient.settings);
      assert.deepEqual(canon(router.analysisOverride), old.rollFrame.locked ? canon(old.rollFrame.channelData) : null, 'only a locked record supplies histogram levels');
      assert.equal(router.exposure, old.coreExposure + rollFrameExposureUnits(old.rollFrame), 'equalization and outlier policy preserved');
      const count = f.measurements.length;
      for (const depth of [8, 16]) {
        const actual = await c.processFileWithSettings(recipient.file, recipient.settings, { sourceImageData: base, bitDepth: depth });
        const reference = await c.processFileWithSettings(recipient.file, { ...old, wbR: 1.23, wbUserOverride: true, grayPointSampled: true,
          expiredContrast: 0, expiredContrastUserOverride: true }, { sourceImageData: base, bitDepth: depth });
        assert.deepEqual(Array.from(actual.data), Array.from(reference.data), 'valid locked-roll conversion reused exactly');
        if (depth === 16) samePixels(actual, reference, 'valid locked-roll 16-bit precision');
      }
      assert.equal(f.measurements.length, count, 'valid matching recipient needs no rescue remeasurement');
      c.restoreSettings(recipient.settings, { refreshDisplay: false });
      const before = c.captureSnapshot('valid roll');
      c.pushUndo('retype roll');
      Object.assign(state, c.applyInterpretationPatch(state, { filmType: 'bw' }));
      const after = c.captureSnapshot('retyped roll');
      assert.equal(after.settings.rollFrame, null, 'history stores invalidated roll after retype');
      await c.performUndo();
      assert.deepEqual(canon(state.rollFrame), canon(old.rollFrame), 'Undo retains matching old roll analysis');
      assert.deepEqual(canon(state.expiredAnalysis), canon(before.settings.expiredAnalysis), 'Undo retains matching old rescue');
      await c.performRedo();
      assert.equal(state.rollFrame, null, 'Redo restores invalidated new roll recipe');
      f.pool.dispose(); cases++;
    }
  }
}

for (const route of ['current', 'shared', 'detected', 'edge-text', 'edge-dx']) {
  if (selection !== 'all' && selection !== route) continue;
  for (const modeOnly of route === 'current' || route === 'shared' ? [false, true] : [false]) {
    for (const manual of [false, true]) {
      const f = await fixture({ manual }), { context: c, state, target, old } = f;
      const patch = modeOnly ? { positiveMode: 'edit' } : { filmType: 'bw' };
      Object.assign(patch, { wbR: 1.23, wbG: 1, wbB: .91, wbUserOverride: true,
        expiredBrightness: old.expiredBrightness, expiredContrast: 0, coreExposure: 19 });
      target.decodedRecipe = decodeRecipe(encodeRecipe(patch));
      let saved;
      if (route === 'current') c.applyRecipeToCurrent();
      if (route === 'shared') {
        // A recipe read for the open photo while others are chosen with it is theirs too.
        const selected = { id: 'selected', file: { name: 'selected.png', size: 1 }, selected: true, settings: structuredClone(old) };
        const unopened = { id: 'unopened', file: { name: 'unopened.png', size: 1 }, selected: true, settings: null };
        state.fileQueue.push(selected, unopened);
        c.editScope.all();
        const steps = target.undoStack.length;
        c.applyRecipeToCurrent();
        assert.equal(target.undoStack.length, steps + 1, 'one step for all of them');
        assert.equal(target.sharedEdits.share(), 2);
        c.editScope.clear();
        saved = selected.settings;
        f.timers.length = 0;
        if (!process.env.NC229_CHECK_BATCH_FIRST) {
          assert.equal(saved.semanticMap, null, 'selected: completed old anchors invalidated');
          assert.equal(saved.expiredAnalysis, null, 'selected: completed old rescue invalidated');
        }
        if (!process.env.NC229_CHECK_BATCH_FIRST) {
          const saves = parseRollProject(serializeRollProject(c.buildCurrentProject())).files.find(entry => entry.name === unopened.file.name);
          assert.equal(saves.settings, null);
          const waiting = c.sanitizeProjectEdits(saves.waiting);
          assert.deepEqual(Object.keys(waiting).sort(), Object.keys(unopened.pendingEdits).sort(), 'only what was edited comes back');
          const restored = c.withPendingEditsOf(waiting, mergeStudioColors({ filmType: 'color', positiveMode: 'correct', wbR: 1, wbB: 1 }, saves.studioColors || {}));
          assert.deepEqual([restored.filmType, restored.positiveMode, restored.wbR, restored.wbB, restored.expiredContrast], [modeOnly ? 'positive' : 'bw', modeOnly ? 'edit' : 'correct', 1.23, .91, 0], 'a project keeps what waits for a recipe: mode, WB and strengths');
          const prepared = await c.processFileWithSettings(unopened.file, null, { sourceImageData: base, stage: 'processed' });
          assert.deepEqual([prepared.settings.filmType, prepared.settings.positiveMode], [modeOnly ? 'positive' : 'bw', modeOnly ? 'edit' : 'correct'], 'unopened selected recipe interpretation reaches the actual processor');
          assert.deepEqual([prepared.settings.wbR, prepared.settings.wbB, prepared.settings.expiredContrast], [1.23, .91, 0], 'unopened recipe gains and explicit default strength survive measurement');
          const synced = mergeStudioColors({ filmType: 'color', positiveMode: 'correct' }, { ...unopened.studioColors, coreExposure: 4,
            expiredContrast: 12, expiredContrastUserOverride: false });
          assert.deepEqual([synced.coreExposure, synced.expiredContrast, synced.expiredContrastUserOverride], [4, 12, false], 'later color sync wins over stored recipe colors and strengths');
          f.measurements.length = 0;
        }
      }
      if (route === 'detected') {
        state.filmEdge = { found: true, filmKind: 'bw' }; await c.applyDetectedFilmToCurrent();
      }
      if (route.startsWith('edge-')) {
        const result = route === 'edge-text' ? { text: { filmKind: 'bw', text: 'B&W' } }
          : { found: true, dx: { dx1: 1, dx2: 2 }, polarity: 'dark' };
        saved = (await c.mergeImportFilmEdge(base, { ...old, filmEdge: null }, { result })).settings;
      }
      saved ||= target.extractCurrentSettings();
      if (process.env.NC229_CHECK_BATCH_FIRST) {
        await c.processFileWithSettings(f.file, saved, { sourceImageData: base, stage: 'processed' });
        assert.ok(f.measurements.length > 0, `${route}: real batch processor must remeasure the retyped recipe`);
      }
      assert.equal(saved.semanticMap, null, `${route}: completed old anchors invalidated`);
      assert.equal(saved.expiredAnalysis, null, `${route}: completed old rescue invalidated`);
      if (!['shared', 'edge-text', 'edge-dx'].includes(route)) {
        assert.equal(f.timers.length, 1, `${route}: measurement armed before the new conversion token`);
        await f.timers.shift()();
        assert.ok(state.expiredAnalysis, `${route}: live frame measured after conversion`);
      }
      if (route === 'current' || route === 'shared') {
        assert.deepEqual([saved.wbR, saved.wbG, saved.wbB, saved.expiredBrightness, saved.expiredContrast], [1.23, 1, .91, old.expiredBrightness, 0], 'explicit recipe gains and strengths win after invalidation');
        if (route === 'current') assert.deepEqual([state.expiredBrightness, state.expiredContrast], [old.expiredBrightness, 0], 'measurement retains explicit recipe strengths, including defaults');
      } else if (manual) assert.deepEqual([saved.wbR, saved.wbG, saved.wbB], [old.wbR, old.wbG, old.wbB], 'manual WB survives the detected retype');
      f.measurements.length = 0;
      let first;
      const fresh = { ...saved, expiredAnalysis: null, semanticMap: null };
      for (const depth of [8, 16]) {
        const actual = await c.processFileWithSettings(f.file, saved, { sourceImageData: base, bitDepth: depth,
          onPreparedSettings: s => { first ||= structuredClone(s); } });
        const reference = await c.processFileWithSettings(f.file, fresh, { sourceImageData: base, bitDepth: depth });
        assert.deepEqual(Array.from(actual.data), Array.from(reference.data), `${route}: fresh ${depth}-bit adjustment samples`);
        if (depth === 16) samePixels(actual, reference, `${route}: fresh 16-bit plane`);
      }
      assert.ok(f.measurements.length >= 4, `${route}: actual batch remeasures each invalidated saved recipe`);
      assert.notDeepEqual(first.expiredAnalysis, old.expiredAnalysis, `${route}: this fixture distinguishes the interpretations`);
      assert.equal(first.semanticMap, null);
      const count = f.measurements.length;
      const repeated = await c.processFileWithSettings(f.file, first, { sourceImageData: base, bitDepth: 16 });
      const expected = await c.processFileWithSettings(f.file, first, { sourceImageData: base, bitDepth: 16 });
      samePixels(repeated, expected, `${route}: consecutive settled exports exact`);
      assert.equal(f.measurements.length, count, 'valid saved measurement adopted on later exports');
      f.pool.dispose(); cases++;
    }
  }
}
if (selection === 'all' || selection === 'preservation') {
  const f = await fixture({ manual: true }), { context: c, target, state, old } = f;
  target.decodedRecipe = decodeRecipe(encodeRecipe({ filmType: old.filmType, positiveMode: old.positiveMode, coreExposure: 27 }));
  c.applyRecipeToCurrent();
  assert.deepEqual(canon(state.semanticMap), canon(old.semanticMap), 'same-interpretation recipe keeps valid anchors');
  assert.deepEqual(canon(state.expiredAnalysis), canon(old.expiredAnalysis), 'same-interpretation recipe keeps valid rescue');
  assert.equal(f.timers.length, 0);
  target.decodedRecipe = decodeRecipe(encodeRecipe({ filmType: 'bw' })); c.applyRecipeToCurrent();
  await f.timers.shift()();
  const retyped = target.extractCurrentSettings();
  await c.performUndo();
  assert.deepEqual(canon(state.semanticMap), canon(old.semanticMap), 'undo restores matching old anchors');
  assert.deepEqual(canon(state.expiredAnalysis), canon(old.expiredAnalysis), 'undo restores matching old rescue');
  await c.performRedo();
  assert.deepEqual(canon(state.expiredAnalysis), canon(retyped.expiredAnalysis), 'redo restores matching new rescue');
  assert.equal(state.semanticMap, null, 'redo keeps new interpretation anchors invalidated');
  c.restoreSettings(old, { refreshDisplay: false });
  assert.deepEqual(canon(state.semanticMap), canon(old.semanticMap), 'saved source/interpretation restoration keeps matching anchors');
  assert.deepEqual(canon(state.expiredAnalysis), canon(old.expiredAnalysis), 'saved restoration adopts valid measurement');
  assert.deepEqual(canon(state.filmBase), canon(old.filmBase), 'manual base preserved');
  state.filmEdge = { found: true, filmKind: old.filmType };
  await c.applyDetectedFilmToCurrent();
  assert.deepEqual(canon(state.semanticMap), canon(old.semanticMap), 'same detected type keeps anchors');
  assert.deepEqual(canon(state.expiredAnalysis), canon(old.expiredAnalysis), 'same detected type keeps rescue');
  for (const result of [{ text: { filmKind: old.filmType, text: 'slide' } }, { found: true, dx: { dx1: 1, dx2: 2 }, polarity: 'dark' }]) {
    target.describeDxFilm = () => ({ filmKind: old.filmType, primaryName: 'slide' });
    const merged = (await c.mergeImportFilmEdge(base, { ...old, filmEdge: null }, { result })).settings;
    assert.deepEqual(canon(merged.semanticMap), canon(old.semanticMap), 'same-type edge merge keeps anchors');
    assert.deepEqual(canon(merged.expiredAnalysis), canon(old.expiredAnalysis), 'same-type edge merge keeps rescue');
  }
  // A mode-only patch on an unopened photo must leave its independently
  // chosen film type intact when the pending recipe overlays its defaults.
  const blank = { file: { name: 'blank.png' }, selected: true, settings: null, filmTypeOverride: { filmType: 'bw', positiveMode: 'correct' } };
  state.fileQueue = [state.fileQueue[0], blank];
  givePatch(blank, { positiveMode: 'edit' });
  assert.ok(!Object.hasOwn(blank.pendingEdits, 'filmType'), 'mode-only pending patch never injects an undefined film type');
  const pending = { file: { name: 'pending.png' }, selected: true, settings: structuredClone(old),
    pendingFrameEdit: { baseline: structuredClone(old) }, pendingEdits: { coreExposure: 22 } };
  state.fileQueue.push(pending);
  target.decodedRecipe = decodeRecipe(encodeRecipe({ filmType: 'bw', wbR: 1.31, expiredBrightness: 0 }));
  c.editScope.all();
  c.applyRecipeToCurrent();
  target.sharedEdits.settle();
  c.editScope.clear();
  assert.equal(pending.pendingFrameEdit.baseline.expiredAnalysis, null, 'provisional selected baseline drops old analysis');
  assert.equal(pending.pendingEdits.wbR, 1.31, 'provisional selected recipe survives the full-source overlay');
  assert.equal(pending.pendingEdits.expiredBrightnessUserOverride, true);
  assert.equal(pending.pendingEdits.coreExposure, 22, 'existing provisional edits preserved');
  f.pool.dispose(); cases++;
}
// A flat field measured from the roll belongs to the frames of its sitting: switching it on or
// off for several photos switches each one's own. A blank frame's map is taken as it is given.
if (selection === 'all' || selection === 'flat-field') {
  const f = await fixture({ manual: true }), { context: c, target, state, old } = f;
  target.declinedFlatFieldOf = id => (typeof id === 'string' && id.startsWith('off:') ? state.flatFields[id.slice(4)] : null);
  target.FLAT_FIELD_DECLINED = 'off:';
  state.flatFields = { blank: { id: 'blank', stats: {} }, a: { id: 'a', stats: { roll: true } }, b: { id: 'b', stats: { roll: true } } };
  const recipient = { id: 'flat', file: { name: 'flat.png' }, settings: null };
  for (const [given, own, kept] of [['a', 'b', 'b'], ['a', 'off:b', 'b'], ['off:a', 'b', 'off:b'], ['a', null, 'a'],
    ['a', 'blank', 'a'], ['blank', 'b', 'blank'], ['blank', 'off:b', 'blank'], ['blank', null, 'blank'], [null, 'blank', null], [null, null, null]]) {
    recipient.settings = { ...c.cloneSettings(old), flatFieldId: own };
    assert.equal(c.flatFieldFor(recipient, given), kept, `flat field ${given} over ${own}`);
  }
  f.pool.dispose(); cases++;
}
if (selection === 'all' || selection === 'saved-ownership') {
  for (const modeOnly of [false, true]) for (const explicitDefaults of [false, true]) {
    const caseName = `${modeOnly ? 'mode' : 'type'}-${explicitDefaults ? 'defaults' : 'equal'}`;
    if (process.env.NC229_OWNERSHIP_CASE && process.env.NC229_OWNERSHIP_CASE !== caseName) continue;
    const f = await fixture({ manual: true }), { context: c, target, state, old } = f;
    const values = explicitDefaults ? EXPIRED_RESCUE_DEFAULTS : defaultExpiredRescueParams(old.expiredAnalysis);
    const strengths = ['expiredBrightness', 'expiredContrast'].map(key => values[key]);
    Object.assign(state, c.applyRecipeSettings(state, { expiredBrightness: strengths[0], expiredContrast: strengths[1] }));
    const extracted = c.extractCurrentSettings(), cloned = c.cloneSettings(extracted);
    const project = parseRollProject(serializeRollProject(c.buildCurrentProject({ persist: true })));
    const restored = c.sanitizeProjectSettings(project.files[0].settings);
    c.restoreSettings(restored, { refreshDisplay: false });
    assert.deepEqual(canon(state.expiredAnalysis), canon(old.expiredAnalysis), 'project restoration retains corresponding valid rescue');
    const count = f.measurements.length;
    await c.processFileWithSettings(f.file, restored, { sourceImageData: base, bitDepth: 16 });
    assert.equal(f.measurements.length, count, 'saved matching analysis is adopted');
    target.decodedRecipe = decodeRecipe(encodeRecipe(modeOnly ? { positiveMode: 'edit' } : { filmType: 'bw' }));
    c.applyRecipeToCurrent();
    await f.timers.shift()();
    console.log(`saved-ownership ${modeOnly ? 'mode' : 'type'} ${explicitDefaults ? 'defaults' : 'measured-equal'}: expected=${strengths}, restored/retyped=${[state.expiredBrightness, state.expiredContrast]}`);
    for (const depth of [8, 16]) {
      const retyped = c.extractCurrentSettings();
      const actual = await c.processFileWithSettings(f.file, retyped, { sourceImageData: base, bitDepth: depth });
      const reference = await c.processFileWithSettings(f.file, { ...retyped, expiredBrightness: strengths[0], expiredContrast: strengths[1],
        expiredBrightnessUserOverride: true, expiredContrastUserOverride: true }, { sourceImageData: base, bitDepth: depth });
      const samples = depth === 16 ? actual.__image16.data : actual.data;
      const expected = depth === 16 ? reference.__image16.data : reference.data;
      console.log(`saved-ownership ${caseName} ${depth}-bit: differing samples=${samples.reduce((n, v, i) => n + Number(v !== expected[i]), 0)}`);
    }
    assert.deepEqual([state.expiredBrightness, state.expiredContrast], strengths, 'saved explicit strength intent survives retype and remeasurement');
    for (const snapshot of [extracted, cloned, project.files[0].settings, restored, c.extractCurrentSettings()]) {
      assert.equal(snapshot.expiredBrightnessUserOverride, true, 'production extraction/clone/project/restore retains brightness ownership');
      assert.equal(snapshot.expiredContrastUserOverride, true, 'production extraction/clone/project/restore retains contrast ownership');
    }
    const retyped = c.extractCurrentSettings();
    await c.performUndo();
    assert.deepEqual([state.expiredBrightness, state.expiredContrast], strengths, 'undo restores explicit saved strengths');
    assert.deepEqual(canon(state.expiredAnalysis), canon(old.expiredAnalysis), 'undo restores matching old rescue');
    await c.performRedo();
    assert.deepEqual([state.expiredBrightness, state.expiredContrast], strengths, 'redo retains explicit strengths');
    assert.deepEqual(canon(state.expiredAnalysis), canon(retyped.expiredAnalysis), 'redo adopts matching new rescue');
    for (const depth of [8, 16]) {
      const actual = await c.processFileWithSettings(f.file, c.cloneSettings(retyped), { sourceImageData: base, bitDepth: depth });
      const reference = await c.processFileWithSettings(f.file, { ...retyped, expiredAnalysis: null,
        expiredBrightness: strengths[0], expiredContrast: strengths[1], expiredBrightnessUserOverride: true, expiredContrastUserOverride: true },
      { sourceImageData: base, bitDepth: depth });
      assert.deepEqual(Array.from(actual.data), Array.from(reference.data), 'saved retyped recipe exact 8-bit samples');
      if (depth === 16) samePixels(actual, reference, 'saved retyped recipe strict 16-bit samples');
    }
    f.pool.dispose(); cases++;
  }
}
if (selection === 'all' || selection === 'copy-adoption') {
  for (const change of ['type', 'region', 'strength']) {
    const f = await fixture(), { context: c, target, state, old } = f;
    const item = state.fileQueue[0];
    item.settings = c.cloneSettings({ ...old, semanticMap: null, expiredAnalysis: null });
    let enter, release;
    const entered = new Promise(resolve => { enter = resolve; }), held = new Promise(resolve => { release = resolve; });
    target.measureExpiredAnalysisWithSpatial = async () => { enter(); await held; return null; };
    const processing = c.processFileWithSettings(f.file, c.cloneSettings(item.settings), { sourceImageData: base, bitDepth: 16 });
    await entered;
    const edit = change === 'type' ? { filmType: 'bw' } : change === 'region' ? { coreBorderBuffer: 14 }
      : { expiredBrightness: 0, expiredContrast: 25, expiredBrightnessUserOverride: true, expiredContrastUserOverride: true, wbR: 1.31 };
    item.settings = c.cloneSettings({ ...item.settings, ...edit });
    release(); await processing;
    if (change === 'strength') {
      assert.ok(item.settings.expiredAnalysis, 'same measurement inputs adopt corresponding analysis despite later tone edits');
      assert.deepEqual([item.settings.expiredBrightness, item.settings.expiredContrast, item.settings.wbR], [0, 25, 1.31], 'adopting measurement preserves newer explicit strengths/WB');
    } else assert.equal(item.settings.expiredAnalysis, null, 'new interpretation/region rejects stale measurement adoption');
    assert.deepEqual(canon(state.expiredAnalysis), canon(old.expiredAnalysis), 'batch adoption never mutates live history measurement');
    f.pool.dispose(); cases++;
  }
  const f = await fixture(), { context: c, state, old } = f;
  const item = state.fileQueue[0];
  item.settings = c.cloneSettings({ ...old, semanticMap: null, expiredAnalysis: null });
  const reduced = await c.processFileWithSettings(f.file, c.cloneSettings(item.settings), {
    sourceImageData: base, tileMaxDimension: 32, bitDepth: 16 });
  assert.equal(reduced.width, 32, 'actual contact-sheet route measures a reduced source');
  assert.equal(item.settings.expiredAnalysis, null, 'reduced contact-sheet measurement cannot enter full-resolution saved recipe');
  const count = f.measurements.length;
  const full = await c.processFileWithSettings(f.file, item.settings, { sourceImageData: base, bitDepth: 16 });
  assert.equal(full.width, width);
  assert.equal(f.measurements.length, count + 1, 'subsequent full export must measure its full source');
  assert.ok(item.settings.expiredAnalysis, 'full-source result adopted by saved recipient');
  f.pool.dispose(); cases++;
}
console.log(`interpretationRoutes: ${cases} tiny real-caller/conversion/rescue/batch cases; explicit WB/strengths, saved same-type analysis and history preserved; exact 8/16 samples`);
export { fixture, fn, base };
