import { sanitizeLensCorrection, guessFocalFromLensProfile } from './recipeValues.js';
import { studioSource } from './controllerTestSource.mjs';
import { DEFAULT_COLOR_MODEL } from './colorModel.js';
import { scanFilmBase } from './scanFilmBase.js';
import { DEFAULT_ADJUSTMENTS } from './defaultAdjustments.js';
import { MEMORY_FUNCTIONS, memoryGlobals } from './memoryHarness.mjs';
import * as FILM_TYPE_HELPERS from './filmTypeOverride.js';
import assert from 'node:assert/strict';
import { cropAsItStands } from './cropTurn.js';
import vm from 'node:vm';
import { runBatchPipeline } from './batchExportScheduler.js';
import { createHiddenJobGate } from './hiddenJobGate.js';
import { createJobMarker, readJobMarker, JOB_MARKER_KEYS } from './jobMarker.js';
import { aggregateRollAnalysis, groupAutomaticRollFrames, sanitizeRollFrameForSettings, rollFrameLayers } from './rollAnalysis.js';
import { buildLayerCurves } from '../pipeline/layerCurves.js';
import { dropExpiredMeasurement } from './filmTypeOverride.js';
import { decideRollFilmType, framesInDoubt, mergeRollDecision, ownFilmTypeVerdict, rollDecisionFrame, rollFilmTypeTarget, ROLL_REASON, ROLL_REASONS } from './rollFilmType.js';
import { applyAutomaticFilmType, applyFilmTypeOverride, filmTypeChoiceOf, filmTypeFieldsOfChoice, sanitizeFilmTypeOverride, FILM_TYPE_ORIGIN } from './filmTypeOverride.js';
import { applyLearnedDefaults, learnedDefaultsKey, withoutLearnedDefaults, snapLearnedDefaults, LEARNED_NUMERIC_KEYS, LEARNED_CATEGORY_KEYS, LEARNING_VERSION } from './learnedDefaults.js';
import { importConversionKey } from './importDetection.js';
import { canPublishThumbnail } from './thumbnailRank.js';
import { createSharedDecodes } from './sharedDecodes.js';
import { pickBackgroundJob, travelDirection, displayDistance } from './backgroundPhotoScheduler.js';
import { createPhotoSessionCache } from './photoSessionCache.js';
import { SCHEDULER_FUNCTIONS } from './backgroundLanesHarness.mjs';
import { createRollSampleCache } from './rollSampleCache.js';
import { reducedTileGeometry, tileGeometryKey } from '../analysis/reducedGeometry.js';
import { sanitizeCropRect, rotatedDimensions } from '../pipeline/imageGeometry.js';
import { displaySessionStubs, DISPLAY_SESSION_HELPERS } from './displaySessionHarness.mjs';
import { createDecodeSlots, rollAnalysisFootprint, planBatchParallelism, planRollAnalysis, ROLL_ANALYSIS_MIN_RAM_BYTES } from './batchExportScheduler.js';
import { primeFilmStats } from '../analysis/filmStatsCache.js';
import { rollSampleSettings } from '../analysis/rollSample.js';
import { cachedAutoDetectFilmBase, cachedDetectFilmType } from '../analysis/filmStatsCache.js';
import { detectedImportSettings } from '../analysis/filmTypeDetection.js';
import { autoDetectFilmBase } from '../analysis/filmBaseDetection.js';
import { EXPIRED_RESCUE_DEFAULTS } from '../pipeline/expiredRescue.js';
import { sanitizeFrameMetadata } from './analogMetadata.js';
import { onClearFilm } from './clearFilmBase.js';
import { canAutoApplyImportFrame, clearFilmSeen } from '../analysis/autoFrameFormats.js';
import { colourAreaOf } from '../analysis/colourArea.js';
import { sanitizeFilmEdgeForSettings } from '../analysis/filmEdgeReader.js';
import { normalizeAngleDegrees } from '../pipeline/imageGeometry.js';
import { computeFilmStats } from '../codecs/rawPostDecode.js';
import { rollFrameFilmType } from '../workers/rollFrameTask.js';
import { applyFlatFieldToImage16, declinedFlatFieldId } from '../pipeline/flatField.js';

// Test the actual orchestration functions, not a second scheduler. Deferred
// decoders/analysis replies make navigation and recipe races deterministic.
const source = studioSource('filmEdgeControls', 'learningControls', 'recipeValues', 'settingsValidation', 'importDefaults', 'frameDevelopment', 'batchPlanning', 'importFilmTypes', 'shotMetadata');
function functionSource(name) {
  const match = new RegExp(`^    (?:async )?function ${name}\\(`, 'm').exec(source);
  assert.ok(match, `${name} exists`);
  // The closing brace alone on its line (a destructured parameter list also
  // starts a line with "    }").
  const end = source.indexOf('\n    }\n', match.index);
  return source.slice(match.index, end + 6);
}
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
// Pass 1 runs in the background lanes (#243), which yield a macrotask between jobs.
const flush = async () => { for (let i = 0; i < 80; i++) await new Promise(setImmediate); };
const recipe = id => ({ filmType: 'color', filmBase: { r: 210, g: 140, b: 90, method: 'auto' }, filmEdge: { checked: true }, id });
const channels = [0, 1, 2].map(() => ({ whitePointOrigin: 50000, blackPointOrigin: 500, meanPoint: 0.5 }));

// Film-type orchestration (#231) is evaluated with the roll import it feeds;
// importUserEdited is the userEdited a fresh recipe decides with (#255).
const FILM_TYPE_FUNCTIONS = ['importUserEdited', 'importFilmTypeRoll', 'importFilmTypeActive', 'createImportFilmTypeRoll', 'liveImportSettings',
  'importFilmTypeLocked', 'decisionFrames', 'refreshImportFilmTypeDecision', 'importFilmTypeTarget', 'settleImportFilmType',
  'scheduleImportFilmTypeUpdate', 'snapLearned', 'relearnImportSettings', 'retypeImportItem', 'applyImportFilmTypeDecision',
  'flipImportPhoto', 'finalizeImportFilmType', 'deferImportFilmTypeToast', 'stillGuessed', 'showImportFilmTypeToast', 'correctImportFilmType'];
// What each frame shows on its own. filmTypeEvidence: how much less likely a color negative,
// a color positive, a B&W negative and a B&W positive are, in natural logarithms.
const VERDICTS = {
  mono: { filmType: 'bw', filmTypeConfidence: 'low', filmTypeReason: 'monochrome', filmTypeEvidence: [-9, -8, 0, -2] },
  // Grey, and as likely a slide as a negative.
  grey: { filmType: 'bw', filmTypeConfidence: 'low', filmTypeReason: 'monochrome', filmTypeEvidence: [-9, -9, 0, -.1] },
  noMask: { filmType: 'positive', filmTypeConfidence: 'medium', filmTypeReason: 'noMask', filmTypeEvidence: [-.5, 0, -.5, -1.5] },
  slide: { filmType: 'positive', filmTypeConfidence: 'medium', filmTypeReason: 'noMask', filmTypeEvidence: [-3, 0, -5, -5] },
  warm: { filmType: 'positive', filmTypeConfidence: 'low', filmTypeReason: 'warmScene', filmTypeEvidence: [-1, 0, -4, -5] },
  orange: { filmType: 'color', filmTypeConfidence: 'medium', filmTypeReason: 'orangeMask', filmTypeEvidence: [0, -6, -8, -8] }
};

function fixture({ count = 4, prepared = false, realRoll = false, verdicts = null } = {}) {
  if (verdicts) count = verdicts.length;
  // With verdicts, every recipe carries an automatic detection as the app's do.
  const make = id => verdicts
    ? { ...recipe(id), ...VERDICTS[verdicts[id]], filmTypeSource: 'auto', positiveMode: 'correct', positiveMonochrome: false, filmEdge: { checked: true, found: false } }
    : recipe(id);
  const items = Array.from({ length: count }, (_, index) => ({
    id: index, file: { name: `${index}.png`, size: 100 }, selected: true,
    settings: prepared ? make(index) : null, isDirty: false, ...(verdicts ? { importId: 'import-1' } : {})
  }));
  const pixels = id => ({ width: 10, height: 10, id });
  const state = {
    fileQueue: items, currentFileIndex: 0, loadedFile: items[0].file,
    loadedBaseImageData: pixels(0), originalImageData: pixels(0),
    currentStep: 3, rollAnalysis: {},
    importFilmTypeAuto: true, cropping: false, positiveMode: 'correct', rollMetadata: {},
    autoFrame: { enabled: true }, flatFields: {}
  };
  const timers = new Map(), decoded = [], analyzed = [], groups = [], stores = [], restored = [], superseded = [], renders = [], undos = [], metaApplied = [];
  const markerMap = new Map();
  const markerStorage = { get: key => markerMap.get(key) ?? null, set: (key, value) => markerMap.set(key, value), remove: key => markerMap.delete(key) };
  const toasts = [], frameTypes = [], samplesBuilt = [], importRequests = [];
  const frameRenders = [], flushed = [];
  const tileSources = new Map(), laneStarts = [], tileRenders = [];
  let frameWorkersDisposed = 0;
  const analyzerPools = { created: 0, disposed: 0 }, rollPools = [], idleHolds = [];
  let timerId = 0;
  const noop = () => {};
  const context = vm.createContext({ DEFAULT_COLOR_MODEL, DEFAULT_ADJUSTMENTS,
    ...FILM_TYPE_HELPERS,
    ...memoryGlobals(), workerResidents: new Map(),
    // #249: no photo here takes a display form.
    ...displaySessionStubs(),
    state, console, Map, Set, AbortController, structuredClone,
    AUTO_ROLL_KEY: 'auto', automaticRollRevision: 0,
    getRollRevision: () => context.automaticRollRevision,
    getLoadGeneration: () => context.loadGeneration, getLanguage: () => context.currentLang,
    automaticRollPendingItems: new Set(),
    automaticRollImportRunning: false, automaticRollAnalysisRunning: false,
    studioAutoFrameRunning: false, processNegativeInFlight: null,
    loadGeneration: 1, manualEditRevision: 0, off: false,
    document: { body: { dataset: {} }, getElementById: () => null },
    studioWorkspace: { sync: noop },
    setTimeout(fn, ms) {
      if (ms === 0) { queueMicrotask(fn); return 0; }
      const id = ++timerId;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout: id => timers.delete(id),
    yieldTaskForJob: () => new Promise(resolve => context.setTimeout(resolve, 0)),
    hiddenJobs: createHiddenJobGate({ isHidden: () => false }), hiddenJobBytesFor: async () => 0,
    createJobMarker, jobMarkerStorage: markerStorage, recoveryWrites: 0,
    parkedPhoto: null,
    safeStorageGet: key => (key === 'flat' ? (context.flatOff ? 'off' : null) : context.off ? 'off' : null),
    // The roll's own flat field (rollFlatField.js): the real orchestration
    // around an estimator the cases set. The fixture's samples carry no
    // cells, so it measures nothing unless a case gives them some.
    AUTO_ROLL_FLAT_KEY: 'flat', flatOff: false, declinedFlatFieldId, applyFlatFieldToImage16,
    estimateRollFlatFields: async () => null, estimateBareLightFields: () => null, estimateFilmEdgeFields: () => null, updateFlatFieldUI: noop,
    localExposureGeometryFor: (settings, source) => ({
      baseWidth: source.width, baseHeight: source.height, rotationAngle: 0, mirrored: false,
      rotatedWidth: source.width, rotatedHeight: source.height, cropRegion: settings.cropRegion || null
    }),
    studioBackgroundReady: () => state.currentStep >= 3 && context.getCurrentQueueItem()?.file === state.loadedFile
      && !context.document.body.dataset.studioBusy && !context.processNegativeInFlight,
    getCurrentQueueItem: () => items[state.currentFileIndex],
    extractCurrentSettings: () => state.liveSettings || make(state.currentFileIndex),
    persistCurrentFileSettings: () => {
      const item = items[state.currentFileIndex];
      if (item.file !== state.loadedFile) return false;
      item.settings ||= make(item.id);
      if (item.isDirty && state.liveSettings) item.settings = structuredClone(state.liveSettings);
      item.isDirty = false;
      return true;
    },
    canReuseLoadedRollSource: item => item === items[state.currentFileIndex],
    createAnalysisSampleStore: () => {
      const values = new Map();
      const store = { cleared: false, values,
        async put(key, value) { values.set(key, value); },
        async get(key) { return values.get(key) || null; },
        async delete(key) { values.delete(key); },
        async clear() { store.cleared = true; values.clear(); }
      };
      stores.push(store);
      return store;
    },
    // Roll samples carry their tile context (#247 2b).
    buildRollSample: (image) => {
      samplesBuilt.push(image.id);
      return { ...image, __baseSize: { width: image.width, height: image.height }, __analysisReference: null };
    },
    planBatchLanes: async () => 1,
    createAutoFrameWorkerPool: () => { analyzerPools.created++; return { analyze: noop, analyzeImport: noop, dispose: () => { analyzerPools.disposed++; } }; },
    // #252: roll-analysis lanes, the roll's workers and the lane decode.
    planRollAnalysisLanes: async files => ({ ...(context.rollPlan || {}), decodeSlots: context.rollPlan?.decodeSlots || 1,
      framesInFlight: context.rollPlan?.framesInFlight || await context.planBatchLanes(files), slotBytes: Infinity }),
    createDecodeSlots, primeFilmStats, rollSampleSettings, TILE_SIDE: 288,
    createRollFramePool: config => { const pool = context.rollFramePoolFactory(config); rollPools.push(pool); return pool; },
    rollFramePoolFactory: () => ({ frame: () => null, warm: noop, resize: noop, dispose() { this.disposed = true; } }),
    analyzeFrameInWorker: { holdIdle: () => { idleHolds.push(true); return () => idleHolds.push(false); } },
    rollFrameWorkerUsable: () => false,
    rollFrameDecodable: file => /\.(dng|nef)$/i.test(file.name),
    autoFrameAnalyzerOptions: ({ filmType, rotatedOutput }) => ({ settings: { enabled: true, filmType, lastDiagnostics: null }, rotatedOutput }),
    defaultFilmBaseBuffer: () => 10,
    rememberImageDimensions: noop, rotatedDimensions,
    buildRollSampleOf: (image, settings, options) => ({ ...image, halfSample: true, fullSize: options.fullSize, __baseSize: options.fullSize, __analysisReference: null }),
    createPerfTrace: () => ({ end: noop }), runBatchPipeline,
    loadFileToImageData: async file => { const id = Number(file.name.split('.')[0]); decoded.push(id); return pixels(id); },
    createDefaultSettings: (_image, item) => make(item.id),
    analyzeStudioImportFrame: async (_image, settings, options = {}) => { frameTypes.push(options.filmType); return settings; },
    // Frame and film edge of a lane's own decode in one request (#251).
    runImportDetections: async (image, options) => { importRequests.push(options); return { image, detection: { result: null }, read: { result: null } }; },
    mergeImportFilmEdge: async (_image, settings) => ({ settings }),
    learnedImportSettings: async settings => settings,
    groupAutomaticRollFrames, aggregateRollAnalysis, sanitizeRollFrameForSettings,
    notifyImportReview: noop, offerSplit: noop, updateFileListUI: noop, scheduleProjectRecovery: () => { context.recoveryWrites++; },
    runRollAnalysis: async ({ items: group }) => {
      if (!context.studioBackgroundReady()) return { status: 'deferred' };
      groups.push(group.map(item => item.id));
      for (const item of group) item.settings.rollFrame = { rollId: 'complete' };
      return { status: 'committed' };
    },
    isDesktopBatchExportLocked: () => false,
    isCurrentLoad: generation => generation === context.loadGeneration,
    getLocalizedText: (_key, fallback) => fallback,
    getInterpolatedText: (_key, _args, fallback) => fallback,
    appAlert: noop, showBatchProgress: noop, updateBatchProgress: noop,
    assertRepairCurrent: isCurrent => { if (!isCurrent()) throw Object.assign(new Error('stale'), { name: 'AbortError' }); },
    cloneSettings: value => structuredClone(value),
    measureNegativeMean: () => 0.4,
    requiresFilmBase: () => true, isPrintModel: () => false,
    analyzeSilverCoreFrame: async image => { analyzed.push(image.id); return channels; },
    // No frame of these rolls gives layer tables: the roll has no layer curves.
    measureSilverCoreLayers: async () => null, buildLayerCurves, rollFrameLayers, dropExpiredMeasurement,
    buildCoreConversionSettings: settings => settings,
    resolveConversionMode: () => 'color', usesSilverCoreConversion: () => true,
    downsampleImageDataForMaxDim: image => image,
    convertFrameWithRouter: async ({ imageData }) => imageData,
    createAdjustedPhotoPreview: image => image,
    buildAdjustmentSettings: settings => settings,
    thumbnailDataUrl: image => `thumbnail:${image.id}`,
    photoSettingsKey: item => JSON.stringify(item.settings),
    // The real pushUndo and noteManualEdit (#229 review R1-014): which photo
    // a step counts as edited.
    captureSnapshot: label => ({ label, file: state.loadedFile }),
    commitUndoSnapshot: entry => { undos.push(entry); return entry; }, undoStack: undos,
    cancelCropDetection: noop, LEARNED_NUMERIC_KEYS, LEARNED_CATEGORY_KEYS,
    // What converts (importDetection.js: the detection descriptions are left
    // out), and the meta-only settle of the open photo (R1-015).
    conversionKey: settings => importConversionKey({ router: settings, adjustment: settings, meta: settings.autoFrameMeta || null }),
    applyImportMetaToState: settings => {
      metaApplied.push(settings.id);
      for (const key of FILM_TYPE_ORIGIN) state[key] = settings[key];
    },
    updateStudioThumbnail: noop,
    invalidateSilverCoreCache: noop,
    supersedeExactRenders: () => { superseded.push(state.currentFileIndex); },
    restoreSettings: settings => {
      restored.push(settings.id);
      for (const key of ['filmType', 'positiveMonochrome', ...FILM_TYPE_ORIGIN]) state[key] = settings[key];
    },
    updateRollAnalysisUI: noop,
    showToast: (text, duration, options) => toasts.push({ text, duration, action: options?.action || null }),
    processNegative: async options => renders.push({ id: state.currentFileIndex, options }),
    importFilmTypeRolls: new Map(), learnedRecords: new Map(), i18n: { en: {} }, currentLang: 'en',
    decideRollFilmType, framesInDoubt, mergeRollDecision, ownFilmTypeVerdict, rollDecisionFrame, rollFilmTypeTarget, ROLL_REASONS,
    applyAutomaticFilmType, applyFilmTypeOverride, filmTypeChoiceOf, filmTypeFieldsOfChoice, sanitizeFilmTypeOverride, applyLearnedDefaults, learnedDefaultsKey, withoutLearnedDefaults,
    // No slider here: learned values stay as applied.
    snapLearnedDefaults, sliderBindingMap: new Map(),
    scheduleSilverSourceRefresh: noop, schedulePreviewUpdate: noop,
    // Per-frame analysis tiles: a deferred worker conversion per frame.
    canPublishThumbnail, frameThumbnailWorkers: null, frameThumbnailJobs: new Set(),
    createConversionWorkerPool: () => Object.assign(request => {
      const gate = deferred();
      frameRenders.push({ request, ...gate });
      return gate.promise;
    }, { dispose: () => { frameWorkersDisposed++; } }),
    scheduleTileFlush: item => flushed.push(item.id),
    // The background lanes (#243): an always idle gate, no photo caches or
    // prefetch, the display order is the queue order, no lane tiles.
    DOMException, backgroundGate: { idle: async () => true, isIdle: () => true, bump: noop, noteInput: noop },
    photoSessions: createPhotoSessionCache({ maxBytes: 0 }), photoPreviews: createPhotoSessionCache({ maxBytes: 0 }),
    photoPrefetch: createPhotoSessionCache({ maxBytes: 0 }), lowMemoryPhotoDevice: () => true,
    backgroundLanes: { running: 0, active: new Map() }, rollPassRequests: new Set(), backgroundVisibleItems: new Set(),
    backgroundDirection: 1, prefetchedItem: null, backgroundWorkers: null, prefetchPreviewAttempts: new WeakMap(), prefetchRefused: new WeakSet(),
    BACKGROUND_LANE_REST_MS: 30, BACKGROUND_LANE_POLL_MS: 250, ACTIVATION_DWELL_MS: 120, BACKGROUND_STEP_WAIT_CAP_MS: 2000,
    pickBackgroundJob, travelDirection, displayDistance,
    getFileListOrder: () => state.fileQueue.map((_, index) => index), reviewFilter: false, reviewForItem: () => ({ needs: false }),
    // Canonical tiles from roll samples (#247): the real render/publish
    // orchestration around a recording renderer on the tile converter.
    thumbnailSources: { put: (item, source) => tileSources.set(item, source) },
    watchRollSamples: createRollSampleCache(1024 * 1024),
    updateFileThumbnail: noop, TILE_SIDE: 288, reducedTileGeometry, tileGeometryKey,
    sanitizeCropRegionForImage: sanitizeCropRect, sanitizeSettings: settings => structuredClone(settings),
    perPhotoSettingsFallback: () => ({}), lensCorrectionActive: settings => Boolean(settings.lensActive),
    createTileConverter: () => Object.assign(request => context.convertFrameWithRouter(request), { dispose: noop }),
    renderPreviewFromWorkingImage: async (working, settings, ctx) => {
      tileRenders.push({ id: working.id, settings, ctx });
      const converted = await ctx.convert({ imageData: working, settings, options: {} });
      if (!ctx.isCurrent()) throw Object.assign(new Error('stale'), { name: 'AbortError' });
      return converted;
    },
  });
  context.sharedDecodes = createSharedDecodes({ decode: (file, { signal }) => context.decodeForBackground(file, signal) });
  vm.runInContext([...DISPLAY_SESSION_HELPERS, 'getCurrentQueueItem', 'noteManualEdit', 'pushUndo', 'automaticRollItemKey', 'scheduleAutomaticRollImport', 'createRollAnalysisWorkers', 'decodeRollFrame', 'decodeRollFrameOnPage',
    'rollAnalysisHalfSize', 'scaleHalfSizeCrop', ...FILM_TYPE_FUNCTIONS,
    'renderFrameAnalysisThumbnail', 'releaseFrameThumbnailWorkers', 'renderSampleTile', 'publishSampleTile', 'renderRollSampleTiles',
    ...(realRoll ? ['runRollAnalysis', 'measureRollFlatFields', 'rollFlatFieldEligible', 'sampleFlatField', 'flatFieldedSample'] : []),
    ...SCHEDULER_FUNCTIONS.filter(name => name !== 'backgroundRest'), ...MEMORY_FUNCTIONS]
    .map(functionSource).join('\n'), context);
  // Lanes rest a macrotask, not a timer; tiles are not part of these tests.
  context.backgroundRest = () => new Promise(resolve => setImmediate(resolve));
  context.laneTileWanted = () => false;
  // Lane starts, with the frames the import still owns at each (#247 2e).
  const kick = context.kickBackgroundPhotoWork;
  context.kickBackgroundPhotoWork = () => { laneStarts.push(context.automaticRollPendingItems.size); kick(); };
  const fire = async (ms) => {
    const entry = [...timers].find(([, timer]) => ms === undefined || timer.ms === ms);
    assert.ok(entry, `scheduled timer ${ms ?? 'any'} exists`);
    timers.delete(entry[0]); entry[1].fn(); await flush();
  };
  const navigate = (index, { busy = false } = {}) => {
    context.loadGeneration++;
    state.currentFileIndex = index;
    if (busy) context.document.body.dataset.studioBusy = 'true';
    else {
      state.loadedFile = items[index].file;
      state.loadedBaseImageData = state.originalImageData = pixels(index);
      delete context.document.body.dataset.studioBusy;
    }
  };
  const marker = () => readJobMarker(markerStorage, { key: JOB_MARKER_KEYS.roll });
  // The foreground photo as prepareStudioPhoto leaves it: its own verdict is
  // recorded and the import's decision applied.
  const prepareForeground = (index = state.currentFileIndex) => {
    const settings = context.settleImportFilmType(items[index], make(index));
    items[index].settings = settings;
    for (const key of ['filmType', 'positiveMonochrome', ...FILM_TYPE_ORIGIN]) state[key] = settings[key];
  };
  return { context, state, items, timers, decoded, analyzed, groups, stores, restored, superseded, renders, undos, metaApplied, toasts, frameTypes, samplesBuilt, importRequests, fire, navigate, make, prepareForeground, marker,
    frameRenders, flushed, frameWorkersDisposed: () => frameWorkersDisposed, tileSources, laneStarts, tileRenders, analyzerPools, rollPools, idleHolds };
}

// Exactly two imported photos must leave the thumbnail queue independent.
{
  const f = fixture({ count: 2 });
  f.context.scheduleAutomaticRollImport(f.items);
  assert.equal(f.timers.size, 0);
  assert.equal(f.context.automaticRollImportRunning, false);
  assert.equal(f.context.automaticRollPendingItems.size, 0, 'a two-photo import keeps its semantic pass');
}

// A scheduled roll marks its frames (the first photo's semantic pass skips
// them) until it finishes, then releases them.
{
  const f = fixture();
  f.context.scheduleAutomaticRollImport(f.items);
  assert.deepEqual([...f.context.automaticRollPendingItems], f.items);
  await f.fire(1200);
  assert.equal(f.groups.length, 1);
  assert.equal(f.context.automaticRollPendingItems.size, 0, 'finish releases the frames');
}

// Navigation during decode no longer throws away other detached measurements.
// The newly foreground photo owns its own recipe (it adopts the lane's decode,
// #243); unvisited neighbours wait while the foreground is busy, then finish.
{
  const f = fixture();
  const held = deferred();
  const decode = f.context.loadFileToImageData;
  f.context.loadFileToImageData = async file => file === f.items[1].file ? held.promise : decode(file);
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  f.navigate(1, { busy: true });
  assert.equal(f.context.getCurrentQueueItem(), null, 'requested photo is not loaded yet');
  held.resolve({ id: 1, width: 10, height: 10 });
  await flush();
  assert.equal(f.items[1].settings, null, 'background never overwrites a foreground preparation');
  assert.ok(!f.items[2].settings && !f.items[3].settings, 'no background decode starts while the foreground is busy');
  assert.deepEqual(f.decoded, [], 'nothing else was decoded meanwhile');
  assert.equal(f.context.automaticRollImportRunning, true, 'pass 1 waits for the foreground instead of retrying');
  // The job marker (#241) is written when the analysis starts.
  const running = f.marker();
  assert.equal(running?.kind, 'roll-analysis');
  assert.equal(running.files.length, 4);
  // The foreground settles with its own recipe; the lanes finish the rest.
  f.navigate(1);
  f.items[1].settings = recipe(1);
  await flush();
  assert.ok(f.items[2].settings && f.items[3].settings, 'unrelated frames are prepared after the switch');
  assert.ok(f.context.recoveryWrites >= 2, 'each analysed frame schedules the recovery copy');
  assert.equal(f.groups.length, 1);
  assert.equal(f.groups[0].length, 4);
  assert.deepEqual(f.decoded, [2, 3], 'one decode per background frame; the opened frame\'s went to the foreground');
  assert.equal(f.timers.size, 0, 'no resume timer');
  assert.ok(f.stores.every(store => store.cleared), 'sample storage is disposed after completion');
  assert.equal(f.marker(), null, 'the marker is deleted when the analysis ends');
  assert.equal(f.context.workerResidents.size, 0, 'finish drops the roll worker resident');
}

// A manual edit / removed item is excluded, not retried forever or overwritten.
for (const change of ['edit', 'remove', 'recipe', 'cancel']) {
  const f = fixture();
  const held = deferred();
  f.context.analyzeStudioImportFrame = async (_image, settings) => settings.id === 1 ? held.promise : settings;
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  const changed = f.items[1];
  if (change === 'edit') { changed.userEdited = true; changed.settings = { ...recipe(1), coreExposure: 31 }; }
  if (change === 'remove') f.state.fileQueue = f.items.filter(item => item !== changed);
  if (change === 'recipe') { changed.settings = { ...recipe(1), coreExposure: 47 }; }
  if (change === 'cancel') f.context.automaticRollRevision++;
  held.resolve(recipe(1));
  await flush();
  if (f.timers.size) await f.fire(750);
  if (change === 'edit') assert.equal(changed.settings.coreExposure, 31);
  if (change === 'recipe') assert.equal(changed.settings.coreExposure, 47);
  if (change === 'remove') assert.equal(changed.settings, null);
  if (change === 'cancel') assert.equal(f.groups.length, 0);
  assert.equal(f.timers.size, 0, 'no edit/cancel retry loop');
  assert.ok(f.stores.every(store => store.cleared));
}

// The real aggregation path survives a generation change, and only refreshes
// the current photo when it belongs to the committed group.
for (const destination of [1, 3]) {
  const f = fixture({ prepared: true, realRoll: true });
  const held = deferred();
  let first = true;
  f.context.analyzeSilverCoreFrame = async image => {
    f.analyzed.push(image.id);
    if (first) { first = false; await held.promise; }
    return channels;
  };
  const pending = f.context.runRollAnalysis({ items: f.items.slice(0, 3), automatic: true });
  await flush();
  f.navigate(destination);
  held.resolve();
  const result = await pending;
  assert.equal(result.status, 'committed');
  assert.equal(f.items.slice(0, 3).filter(item => item.settings.rollFrame?.locked).length, 3);
  // #247 2b: the roll renders each frame's tile as the lane would (dust,
  // repair, per-photo WB, analysis reference), so default recipes are final.
  assert.ok(f.items.slice(0, 3).every(item => item.thumbnailKind === 'processed'
    && item.thumbnailKey === f.context.photoSettingsKey(item) && item.thumbnail === `thumbnail:${item.id}`),
    'roll tiles of default recipes are canonical');
  assert.ok(f.items.slice(0, 3).every(item => f.tileSources.get(item)?.geometryKey), 'and each keeps its tile source');
  assert.deepEqual(f.analyzed, [0, 1, 2]);
  assert.deepEqual(f.restored, destination === 1 ? [1] : [], 'never restore an unrelated photo');
  assert.deepEqual(f.superseded, f.restored, 'a render of the settings it had is not its exact frame');
  assert.equal(f.renders.length, destination === 1 ? 1 : 0, 'never reconvert an unrelated photo');
  if (f.renders.length) assert.equal(f.renders[0].options.quiet, true);
}

// Real aggregation refuses stale recipes, queue removals, dirty live settings,
// explicit roll cancellation and import opt-out even if no generation changed.
for (const change of ['recipe', 'edit', 'dirty', 'remove', 'cancel', 'off']) {
  const f = fixture({ prepared: true, realRoll: true });
  const held = deferred();
  f.context.analyzeSilverCoreFrame = async () => { await held.promise; return channels; };
  const pending = f.context.runRollAnalysis({ items: f.items.slice(0, 3), automatic: true });
  await flush();
  if (change === 'recipe') f.items[1].settings = { ...recipe(1), coreExposure: 57 };
  if (change === 'edit') f.items[1].userEdited = true;
  if (change === 'dirty') { f.items[0].isDirty = true; f.state.liveSettings = { ...recipe(0), coreExposure: 23 }; }
  if (change === 'remove') f.state.fileQueue = f.items.filter(item => item.id !== 1);
  if (change === 'cancel') f.context.automaticRollRevision++;
  if (change === 'off') f.context.off = true;
  held.resolve();
  assert.equal((await pending).status, 'stale', change);
  assert.equal(f.undos.length, 0, 'stale roll never creates undo or commits recipes');
  assert.ok(f.items.every(item => !item.settings.rollFrame));
  assert.equal(f.renders.length, 0);
  assert.ok(f.stores.every(store => store.cleared));
}

// Finish measuring while foreground decode owns the viewer, but defer the
// atomic commit without repeating the measurements or touching its undo state.
{
  const f = fixture({ prepared: true, realRoll: true });
  const held = deferred();
  const convert = f.context.convertFrameWithRouter;
  f.context.convertFrameWithRouter = async request => {
    if (request.imageData.id === 2) await held.promise;
    return convert(request);
  };
  f.undos.push({ label: 'coreExposure' });
  const pending = f.context.runRollAnalysis({ items: f.items.slice(0, 3), automatic: true });
  await flush();
  f.navigate(3, { busy: true });
  held.resolve(); await flush();
  assert.equal(f.undos.length, 1);
  assert.deepEqual(f.analyzed, [0, 1, 2]);
  f.navigate(3);
  await f.fire(250);
  assert.equal((await pending).status, 'committed');
  assert.deepEqual(f.analyzed, [0, 1, 2], 'settlement does not repeat completed analysis');
  assert.equal(f.undos[1].file, f.items[3].file);
  assert.equal(f.renders.length, 0);
}

// #231, the M11 roll: a noMask leader is the open photo, the rest are
// uncertain monochrome frames. The decision types the whole roll while pass 1
// runs, flips the untouched leader from its loaded base, keeps the pass-1
// samples valid and runs one B&W roll analysis without decoding again.
{
  const f = fixture({ verdicts: ['noMask', 'mono', 'mono', 'mono', 'mono'], realRoll: true });
  f.context.scheduleAutomaticRollImport(f.items);
  f.prepareForeground(0);
  assert.equal(f.items[0].settings.filmType, 'positive', 'alone, the leader has no evidence');
  await f.fire(1200);
  assert.deepEqual(f.decoded, [1, 2, 3, 4], 'one decode per background frame');
  assert.deepEqual(f.samplesBuilt, [0, 1, 2, 3, 4], 'roll analysis reused every pass-1 sample, the leader\'s included');
  assert.ok(f.items.every(item => item.settings.filmType === 'bw' && item.settings.filmTypeSource === 'auto'
    && item.settings.filmTypeConfidence === 'medium' && item.settings.filmTypeReason === 'roll'), 'all frames typed by the roll');
  assert.ok(f.items.every(item => item.settings.rollFrame?.locked), 'one B&W roll analysis covers all five frames');
  assert.equal(f.restored[0], 0, 'the leader was flipped through restoreSettings');
  assert.equal(f.renders[0].options.quiet, true);
  assert.equal(f.undos.filter(entry => entry.label !== 'rollAnalysis').length, 0, 'the decision adds no undo entry');
  assert.deepEqual(new Set(f.frameTypes), new Set(['positive']), 'auto-frame kept the film type pass 1 started with');
  // #251: frame and film edge in one request per frame, on the lane's own
  // analyzer. A lane's base is a shared decode the foreground may adopt
  // (#243), so its 8-bit plane is copied, never transferred.
  assert.equal(f.importRequests.length, 4);
  assert.ok(f.importRequests.every(request => request.owned === false && request.frame === true && request.analyzer),
    'lane requests copy the shared base');
  assert.ok(f.importRequests.every(request => request.filmEdge === false), 'a recipe whose edge was read is not read again');
  assert.deepEqual(new Set(f.importRequests.map(request => request.filmType)), new Set(['positive']), 'the roll decision scores the frame');
  assert.deepEqual(f.importRequests.map(request => request.frameFilmType), ['bw', 'bw', 'bw', 'bw'], 'the frame\'s own type picks the line-search planes');
  assert.deepEqual(f.toasts, [], 'a roll that is settled is not talked about');
  assert.equal(f.timers.size, 0);
}

// Grey frames that could be negatives or slides stay a guess, told once for all of them with
// its way out: exactly those frames, one undo step.
{
  const f = fixture({ verdicts: ['grey', 'grey', 'grey', 'grey'], realRoll: true });
  f.context.scheduleAutomaticRollImport(f.items);
  f.prepareForeground(0);
  assert.equal(f.context.deferImportFilmTypeToast(f.items[0]), true, 'told when the roll has been read');
  await f.fire(1200);
  assert.ok(f.items.every(item => item.settings.filmType === 'bw' && item.settings.filmTypeConfidence === 'low'));
  assert.equal(f.toasts.length, 1, 'one toast per import');
  assert.equal(f.toasts[0].action.id, 'rollFilmType');
  assert.ok(f.toasts[0].text.includes('4'));
  f.toasts[0].action.onClick();
  assert.deepEqual(f.undos.map(entry => entry.label).filter(label => label !== 'rollAnalysis'), ['rollFilmType']);
  assert.ok(f.items.every(item => item.filmTypeOverride?.filmType === 'positive' && item.filmTypeOverride.positiveMonochrome
    && filmTypeChoiceOf(item.settings) === 'bwPositive' && item.settings.filmTypeSource === 'manual'));
  assert.equal(f.state.filmType, 'positive', 'the open photo follows the correction');
  // Nothing else is cancelled: the roll revision is unchanged (R1-014).
  assert.equal(f.context.automaticRollRevision, 0);
  assert.equal(f.items[0].userEdited, true, 'the open photo is one of the frames: the correction is its edit');
}

// A roll of slides after the B&W roll: each keeps its own type.
{
  const f = fixture({ verdicts: ['mono', 'mono', 'mono', 'mono', 'slide', 'slide', 'warm', 'slide'] });
  f.context.scheduleAutomaticRollImport(f.items);
  f.prepareForeground(0);
  await f.fire(1200);
  assert.deepEqual(f.items.map(item => item.settings.filmType), ['bw', 'bw', 'bw', 'bw', 'positive', 'positive', 'positive', 'positive']);
  assert.deepEqual(f.items.map(item => item.settings.filmTypeReason),
    ['roll', 'roll', 'roll', 'roll', 'noMask', 'noMask', 'roll', 'noMask'], 'the roll settles what was a guess');
  assert.deepEqual(f.groups, [[0, 1, 2, 3]], 'the slides stay out of the B&W analysis');
  assert.deepEqual(f.toasts, []);
}
{
  // The correction leaves the other roll alone.
  const f = fixture({ verdicts: ['grey', 'grey', 'grey', 'grey', 'slide', 'slide', 'slide', 'slide'] });
  f.context.scheduleAutomaticRollImport(f.items);
  f.prepareForeground(0);
  await f.fire(1200);
  assert.ok(f.toasts[0].text.includes('4'), 'the toast counts the frames in question');
  f.toasts[0].action.onClick();
  assert.deepEqual(f.items.map(item => item.filmTypeOverride?.filmType || null), ['positive', 'positive', 'positive', 'positive', null, null, null, null]);
}

// An edited open photo and a manual type are never retyped; the roll still
// forms around them and a frame the user edited keeps voting with its type.
{
  const f = fixture({ verdicts: ['noMask', 'mono', 'mono', 'mono', 'noMask'] });
  f.context.scheduleAutomaticRollImport(f.items);
  f.prepareForeground(0);
  f.items[0].userEdited = true;
  f.items[4].filmTypeOverride = { filmType: 'positive', positiveMode: 'correct' };
  await f.fire(1200);
  assert.equal(f.items[0].settings.filmType, 'positive', 'edited leader keeps its type');
  assert.equal(f.restored.length, 0, 'no flip of an edited photo');
  assert.equal(f.renders.length, 0);
  assert.deepEqual(f.items.slice(1, 4).map(item => item.settings.filmTypeReason), ['roll', 'roll', 'roll']);
  assert.equal(f.items[4].settings.filmTypeReason, 'noMask', 'an overridden frame is left alone');
}

// The open photo's own prompt, deferred at import, is shown once the decision is known. A
// single grey frame keeps its review flag; a frame between two of one film is of that film.
{
  const f = fixture({ verdicts: ['grey', 'orange', 'noMask', 'orange'] });
  f.context.scheduleAutomaticRollImport(f.items);
  f.prepareForeground(0);
  assert.equal(f.context.deferImportFilmTypeToast(f.items[0]), true, 'deferred during the import');
  await f.fire(1200);
  assert.equal(f.items[0].settings.filmTypeConfidence, 'low');
  assert.equal(f.items[2].settings.filmType, 'color');
  assert.equal(f.toasts.length, 1);
  assert.ok(f.toasts[0].text.startsWith('1 '), f.toasts[0].text);
  assert.equal(f.context.deferImportFilmTypeToast(f.items[0]), false, 'after the decision a prompt is shown directly');
}

// Watch-folder batch: frames arrive prepared, and a later export of a frame
// that pass 1 never read takes the recorded decision.
{
  const f = fixture({ verdicts: ['mono', 'mono', 'noMask', 'mono', 'mono'], prepared: true });
  f.state.filmType = 'bw'; f.state.filmTypeSource = 'auto'; f.state.filmTypeConfidence = 'low'; f.state.filmTypeReason = 'monochrome';
  f.context.scheduleAutomaticRollImport(f.items.slice(0, 4), { prepared: true });
  await f.fire(1200);
  assert.deepEqual(f.decoded, [], 'prepared frames are not decoded');
  assert.equal(f.items[2].settings.filmTypeReason, 'roll', 'noMask between B&W frames');
  assert.equal(f.items[0].settings.filmTypeReason, 'roll');
  assert.equal(f.state.filmTypeReason, 'roll', 'the open photo was confirmed');
  const late = f.context.settleImportFilmType(f.items[4], f.make(4));
  assert.equal(late.filmTypeReason, 'monochrome', 'a frame outside the batch is not part of its decision');
}

// Retypes re-apply learned defaults under the B&W key.
{
  const f = fixture({ verdicts: ['mono', 'mono', 'mono', 'noMask'] });
  const record = { version: LEARNING_VERSION, key: '', rolls: ['a', 'b', 'c'].map(id => ({ id, frames: { x: { coreContrast: 12 } } })) };
  const key = learnedDefaultsKey({ filmType: 'bw' }, {});
  f.context.learnedRecords.set(key, { ...record, key });
  f.context.learnedImportSettings = async (settings, item) => {
    item.automaticDefaults ||= structuredClone(settings);
    const learned = f.context.learnedRecords.get(learnedDefaultsKey(settings, {}));
    return learned ? applyLearnedDefaults(settings, learned) : settings;
  };
  f.context.scheduleAutomaticRollImport(f.items);
  f.prepareForeground(0);
  await f.fire(1200);
  assert.equal(f.items[3].settings.filmType, 'bw');
  assert.equal(f.items[3].settings.learnedDefaults?.key, key, 'learned defaults follow the new key');
  assert.equal(f.items[3].automaticDefaults.filmType, 'bw', 'later learning compares against the B&W recipe');
}

// #229 review R1-014: "They are positives" while the import's group analyses
// run (its toast is up from the end of pass 1). The grey frames become
// positives. The colour roll of the same import is still analysed, from its
// pass-1 samples, and its tiles keyed; the open colour photo is not counted
// as edited, so it keeps its roll group and its learned defaults. 5f23eb0
// bumped the roll revision: no colour frame was analysed, the samples were
// dropped, and the open colour photo was marked edited.
async function positivesDuringGroups(verdicts, { open, click = true }) {
  const f = fixture({ verdicts, realRoll: true });
  f.navigate(open);
  f.context.scheduleAutomaticRollImport(f.items);
  f.prepareForeground(open);
  const analyse = f.context.analyzeSilverCoreFrame;
  let clicked = !click;
  f.context.analyzeSilverCoreFrame = async (image, ...rest) => {
    if (!clicked) {
      clicked = true;
      const toast = f.toasts.find(entry => entry.action?.id === 'rollFilmType');
      assert.ok(toast, 'the roll toast is up while the groups are analysed');
      toast.action.onClick();
    }
    return analyse(image, ...rest);
  };
  await f.fire(1200);
  while (f.timers.size) await f.fire();
  return f;
}
// What an export of a frame reads: its recipe, override and studio colours
// (each roll analysis has its own id).
const exportRecipe = item => JSON.stringify([item.settings, item.filmTypeOverride || null, item.studioColors || null])
  .replace(/"rollId":"[^"]*"/g, '"rollId":"*"');
{
  const verdicts = ['grey', 'grey', 'grey', 'orange', 'orange', 'orange'];
  const f = await positivesDuringGroups(verdicts, { open: 3 });
  const bw = f.items.slice(0, 3), colour = f.items.slice(3);
  assert.ok(bw.every(item => item.filmTypeOverride?.filmType === 'positive' && item.settings.filmType === 'positive'
    && item.settings.filmTypeSource === 'manual' && !item.settings.rollFrame), 'the B&W frames are positives, without a roll analysis');
  assert.ok(colour.every(item => item.settings.filmType === 'color' && item.settings.rollFrame?.locked), 'the colour roll is still analysed');
  assert.ok(colour.every(item => item.thumbnailKind === 'processed' && item.thumbnailKey === f.context.photoSettingsKey(item)), 'and keyed');
  assert.deepEqual(f.analyzed, [0, 3, 4, 5], 'the B&W group stops at the click; the colour group runs');
  assert.deepEqual([...f.decoded].sort((a, b) => a - b), [0, 1, 2, 4, 5], 'one decode per background frame: the colour roll used the pass-1 samples');
  assert.deepEqual(f.samplesBuilt.filter(id => id !== 3).sort((a, b) => a - b), [0, 1, 2, 4, 5],
    'each background frame\'s sample built once (the retry samples the open photo again from its loaded base)');
  assert.ok(!f.items[3].userEdited, 'the open colour photo is not counted as edited');
  assert.equal(f.context.manualEditRevision, 0);
  assert.equal(f.context.automaticRollRevision, 0, 'nothing else is cancelled');
  assert.deepEqual(f.undos.map(entry => entry.label), ['rollFilmType', 'rollAnalysis'], 'one correction step, then the colour roll');
  assert.ok(f.stores.every(store => store.cleared) && f.context.automaticRollPendingItems.size === 0, 'the import finished');
  // Export check: the colour frames export as from the same import without
  // the click (the same recipes, roll analysis included, so the same pixels).
  const reference = await positivesDuringGroups(verdicts, { open: 3, click: false });
  assert.ok(reference.items.slice(0, 3).every(item => item.settings.filmType === 'bw' && item.settings.rollFrame?.locked), 'without the click both rolls are analysed');
  assert.deepEqual(colour.map(exportRecipe), reference.items.slice(3).map(exportRecipe), 'the colour frames have the recipes of the import without the click');
  assert.deepEqual(colour.map(item => item.thumbnail), reference.items.slice(3).map(item => item.thumbnail));
  assert.equal(JSON.stringify({ ...f.state.rollAnalysis, id: '*' }), JSON.stringify({ ...reference.state.rollAnalysis, id: '*' }), 'the same shared colour analysis');
}
{
  // The colour roll analysed first: the B&W group was formed before the
  // click and is not analysed with the retyped (positive) recipes; the next
  // attempt's grouping leaves them out.
  const f = await positivesDuringGroups(['orange', 'orange', 'orange', 'grey', 'grey', 'grey'], { open: 0 });
  assert.ok(f.items.slice(0, 3).every(item => item.settings.rollFrame?.locked), 'the colour roll is analysed');
  assert.ok(f.items.slice(3).every(item => item.settings.filmType === 'positive' && !item.settings.rollFrame), 'the retyped frames are not analysed as a roll');
  assert.deepEqual(f.analyzed, [0, 1, 2]);
  assert.ok(!f.items[0].userEdited);
  assert.deepEqual(f.undos.map(entry => entry.label), ['rollFilmType', 'rollAnalysis']);
}

// #229 review R1-016: the user opens the crop tool on the untouched leader
// while pass 1 runs. The end of pass 1 waits for the leader's flip; a decision
// timer meanwhile finds that flip busy; then the user leaves crop mode for
// another frame, which ends the wait. The leader is retyped as a background
// frame before grouping and joins the B&W roll, from its pass-1 sample.
// 5f23eb0 left it positive/noMask (un-inverted).
{
  const f = fixture({ verdicts: ['noMask', 'mono', 'mono', 'mono', 'mono'], realRoll: true });
  const decode = f.context.loadFileToImageData;
  f.context.loadFileToImageData = async file => { f.state.cropping = true; return decode(file); };
  f.context.scheduleAutomaticRollImport(f.items);
  f.prepareForeground(0);
  await f.fire(1200);
  assert.deepEqual(f.decoded, [1, 2, 3, 4], 'pass 1 ran beside crop mode');
  assert.equal(f.items[0].settings.filmType, 'positive', 'the leader waits for crop mode to end');
  assert.equal(f.toasts.length, 0, 'the end of pass 1 waits for the leader');
  // The decision timer the cropping flip scheduled: the waiting flip holds
  // the photo, so the decision is scheduled again (beside the wait's poll).
  await f.fire(250);
  assert.equal(f.items[0].settings.filmType, 'positive');
  assert.equal([...f.timers.values()].filter(timer => timer.ms === 250).length, 2, 'a flip held by another schedules the decision again');
  // switchToFile leaves crop mode and opens frame 1 with its recipe.
  f.state.cropping = false;
  f.navigate(1);
  for (const key of ['filmType', ...FILM_TYPE_ORIGIN]) f.state[key] = f.items[1].settings[key];
  await f.fire(250);
  while (f.timers.size) await f.fire();
  const leader = f.items[0].settings;
  assert.deepEqual([leader.filmType, leader.filmTypeSource, leader.filmTypeConfidence, leader.filmTypeReason], ['bw', 'auto', 'medium', 'roll'],
    'the leader is retyped once it is a background frame');
  assert.ok(f.items.every(item => item.settings.rollFrame?.locked), 'and joins the B&W roll analysis');
  assert.deepEqual(f.decoded, [1, 2, 3, 4], 'from its pass-1 sample');
  assert.deepEqual(f.toasts, [], 'nothing left to ask');
  assert.equal(f.restored.filter(id => id === 0).length, 0, 'the leader was never flipped in place');
  // Every frame ends with the recipe of the same import without crop mode,
  // where the leader is flipped in place (5f23eb0 also left the B&W roll's
  // shared analysis one frame short).
  const reference = fixture({ verdicts: ['noMask', 'mono', 'mono', 'mono', 'mono'], realRoll: true });
  reference.context.scheduleAutomaticRollImport(reference.items);
  reference.prepareForeground(0);
  await reference.fire(1200);
  while (reference.timers.size) await reference.fire();
  assert.deepEqual(reference.restored.slice(0, 1), [0], 'reference: the leader flips in place');
  assert.deepEqual(f.items.map(exportRecipe), reference.items.map(exportRecipe), 'the recipes of the import without crop mode');
}

// #229 review R1-015: a decision that only confirms the open photo's type
// (bw/low/monochrome -> bw/medium/roll) changes what the detection
// describes, not what converts: the status follows without restoreSettings
// or processNegative (5f23eb0 converted the open photo again). The recipe is
// the one the full flip persisted.
{
  const f = fixture({ verdicts: ['mono', 'mono', 'mono', 'mono', 'mono'] });
  f.context.scheduleAutomaticRollImport(f.items);
  f.prepareForeground(0);
  const opened = structuredClone(f.items[0].settings);
  assert.equal(opened.filmTypeConfidence, 'low');
  await f.fire(1200);
  assert.equal(f.restored.length, 0, 'no restoreSettings of the open photo');
  assert.equal(f.renders.length, 0, 'no processNegative of the open photo');
  assert.deepEqual(f.metaApplied, [0], 'its status follows');
  assert.deepEqual([f.state.filmType, f.state.filmTypeConfidence, f.state.filmTypeReason], ['bw', 'medium', 'roll']);
  const { rollFrame, ...recipe } = f.items[0].settings;
  assert.deepEqual(rollFrame, { rollId: 'complete' }, 'then the roll analysis');
  assert.equal(JSON.stringify(recipe), JSON.stringify(applyAutomaticFilmType(opened, { choice: 'bw', confidence: 'medium', reason: ROLL_REASON })), 'the recipe a full flip persisted');
  assert.ok(f.items.every(item => item.settings.filmTypeReason === 'roll'));
  assert.deepEqual(f.groups, [[0, 1, 2, 3, 4]]);
  assert.equal(f.undos.length, 0);
}

// Per-frame analysis thumbnails: each measured frame gets a converted tile
// without blocking the next decode; they never downgrade a converted tile and
// the roll commit still replaces them.
{
  const f = fixture({ count: 5 });
  f.items[2].thumbnail = 'data:processed'; f.items[2].thumbnailKind = 'processed';
  f.items[3].thumbnail = 'data:embedded'; f.items[3].thumbnailKind = 'embedded';
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  // Frames 1-4 were decoded and sunk while every render is still pending.
  assert.deepEqual(f.decoded, [1, 2, 3, 4], 'renders never hold back the next decode');
  assert.equal(f.frameRenders.length, 3, 'a processed tile needs no per-frame render');
  assert.ok(f.tileRenders.length === 3 && f.tileRenders.every(render => render.ctx.automaticWhiteBalance
    && render.ctx.maxSize === 288 && render.ctx.baseSize), 'the per-frame render is the roll tile recipe (#247 2a)');
  // Complete the renders after the commit took over frame 4's tile.
  f.items[4].thumbnail = 'thumbnail:commit'; f.items[4].thumbnailKind = 'analysis';
  f.items[1].thumbnail = 'data:live'; f.items[1].thumbnailKind = 'processed';
  for (const job of f.frameRenders) job.resolve({ id: job.request.imageData.id });
  await flush();
  assert.equal(f.items[3].thumbnail, 'thumbnail:3', 'an embedded tile becomes the converted analysis look');
  assert.equal(f.items[3].thumbnailKind, 'analysis');
  assert.equal(f.items[3].thumbnailKey, null, 'an analysis tile is never counted as canonical');
  assert.equal(f.items[1].thumbnail, 'data:live', 'never back from processed');
  assert.equal(f.items[4].thumbnail, 'thumbnail:commit', 'a late per-frame render never replaces the commit');
  assert.equal(f.items[2].thumbnail, 'data:processed');
  assert.deepEqual(f.flushed, [3], 'published tiles go through the batched flush');
  assert.ok(f.frameWorkersDisposed() >= 1, 'the render worker is released after the import');
}
{
  // A stale import (recipe changed) never publishes its late render.
  const f = fixture({ count: 4 });
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  f.items[2].settings = { ...recipe(2), coreExposure: 12 };
  for (const job of f.frameRenders) job.resolve({ id: job.request.imageData.id });
  await flush();
  assert.equal(f.items[2].thumbnail, undefined, 'a changed recipe drops its per-frame tile');
  assert.equal(f.items[1].thumbnailKind, 'analysis');
}

// #243: pass 1 now runs in display order around the open photo instead of
// import order. With no navigation or edits, every frame's final recipe and
// sample are the same in any order (the roll's film-type decision is
// recomputed once pass 1 has read every frame).
for (const verdicts of [['noMask', 'mono', 'mono', 'mono', 'mono'], ['mono', 'mono', 'mono', 'mono', 'noMask', 'noMask', 'warm', 'noMask'],
  ['mono', 'orange', 'noMask', 'orange', 'mono', 'mono']]) {
  const outcomes = [];
  for (const order of ['import', 'reverse', 'shuffled']) {
    const f = fixture({ verdicts, realRoll: true });
    const n = f.items.length;
    const display = order === 'import' ? [...Array(n).keys()]
      : order === 'reverse' ? [...Array(n).keys()].reverse()
        : [...Array(n).keys()].sort((a, b) => ((a * 7 + 3) % n) - ((b * 7 + 3) % n));
    f.context.getFileListOrder = () => display;
    f.context.scheduleAutomaticRollImport(f.items);
    f.prepareForeground(0);
    await f.fire(1200);
    assert.equal(f.timers.size, 0, `${order}: the import finished`);
    // The roll id is a fresh time-based id per analysis. A frame that was of another type for a
    // moment has its analysis fields emptied; one that never was does not have them yet.
    const recipes = JSON.stringify(f.items.map(item => item.settings), (_key, value) => value ?? undefined).replace(/"rollId":"[^"]*"/g, '"rollId":"*"');
    outcomes.push({ order, decoded: [...f.decoded].sort(), settings: recipes,
      samples: [...f.samplesBuilt].sort().join(','), groups: JSON.stringify(f.groups) });
  }
  for (const outcome of outcomes.slice(1)) {
    assert.deepEqual(outcome.decoded, outcomes[0].decoded, `${outcome.order}: one decode per background frame`);
    assert.equal(outcome.settings, outcomes[0].settings, `${outcome.order}: identical recipes (${verdicts.join(' ')})`);
    assert.equal(outcome.samples, outcomes[0].samples, `${outcome.order}: identical samples`);
    assert.equal(outcome.groups, outcomes[0].groups, `${outcome.order}: identical roll groups`);
  }
}

// #247 2b: lens-corrected frames stay provisional (the lane renders them
// natively); a global dust change while the commit waits leaves every tile
// provisional, and the lane re-renders them from their tile sources.
{
  const f = fixture({ prepared: true, realRoll: true });
  f.items[1].settings.lensActive = true;
  const result = await f.context.runRollAnalysis({ items: f.items.slice(0, 3), automatic: true });
  assert.equal(result.status, 'committed');
  assert.deepEqual(f.items.slice(0, 3).map(item => item.thumbnailKind), ['processed', 'analysis', 'processed']);
  assert.equal(f.items[1].thumbnailKey, null);
  assert.equal(f.tileSources.has(f.items[1]), false, 'no tile source for a lens-corrected frame');
}
{
  const f = fixture({ prepared: true, realRoll: true });
  f.context.dust = false;
  f.context.photoSettingsKey = item => JSON.stringify([item.settings, f.context.dust]);
  const held = deferred();
  const convert = f.context.convertFrameWithRouter;
  f.context.convertFrameWithRouter = async request => {
    if (request.imageData.id === 2) await held.promise;
    return convert(request);
  };
  const pending = f.context.runRollAnalysis({ items: f.items.slice(0, 3), automatic: true });
  await flush();
  f.navigate(3, { busy: true });
  held.resolve(); await flush();
  assert.equal(f.tileRenders.length, 3, 'the tiles rendered before the commit waited');
  f.context.dust = true;
  f.navigate(3);
  await f.fire(250);
  assert.equal((await pending).status, 'committed');
  assert.ok(f.items.slice(0, 3).every(item => item.thumbnailKind === 'analysis' && item.thumbnailKey === null),
    'a global dust change during the wait keeps the tiles provisional');
  assert.equal(f.tileSources.size, 3, 'their tile sources let the lane re-render without a decode');
}

// #247 part 4: trickled watch-folder frames bring the samples the lane kept
// from their decodes; a roll the quiet timer forms measures them without
// decoding them again. A sample whose recipe changed since is not used.
{
  const f = fixture({ prepared: true, realRoll: true });
  const sample = id => ({ width: 10, height: 10, id, data: new Uint8ClampedArray(400), __baseSize: { width: 10, height: 10 }, __analysisReference: null });
  for (const item of f.items.slice(1)) {
    const kept = sample(item.id);
    kept.__itemKey = f.context.automaticRollItemKey(item);
    f.context.watchRollSamples.put(item, kept);
  }
  f.items[3].settings = { ...f.items[3].settings, coreExposure: 4 };
  f.context.scheduleAutomaticRollImport(f.items.slice(1), { prepared: true });
  await f.fire(1200);
  assert.equal(f.groups.length, 0, 'the real roll analysis ran');
  assert.ok(f.items.slice(1).every(item => item.settings.rollFrame?.locked));
  assert.deepEqual(f.decoded, [3], 'only the frame whose recipe changed is decoded again');
  assert.equal(f.context.watchRollSamples.bytes, 0, 'the import took every kept sample');
}

// #247 2c/2e: frames no group took (positives among a colour roll here) get
// canonical tiles from their pass-1 samples before the import finishes; the
// import releases its frames as they get tiles and restarts the lane at the
// end, once, for whatever is left.
{
  const f = fixture({ verdicts: ['orange', 'orange', 'orange', 'noMask', 'orange'], realRoll: true });
  f.context.scheduleAutomaticRollImport(f.items);
  f.prepareForeground(0);
  await f.fire(1200);
  assert.deepEqual(f.decoded, [1, 2, 3, 4], 'one decode per background frame');
  const grouped = f.groups.flat();
  const ungrouped = f.items.slice(1).filter(item => !grouped.includes(item.id));
  assert.ok(ungrouped.length >= 1, 'a frame outside the roll group');
  for (const item of f.items.slice(1)) {
    assert.equal(item.thumbnailKind, 'processed', `frame ${item.id} is final`);
    assert.equal(item.thumbnailKey, f.context.photoSettingsKey(item));
  }
  assert.equal(f.decoded.length, 4, 'no decode for the ungrouped tiles');
  assert.equal(f.context.automaticRollPendingItems.size, 0);
  // The roll pass kicks the lanes too (#243); finish restarts them once
  // every frame is released.
  assert.equal(f.laneStarts.at(-1), 0, 'finish restarts the lane after releasing every frame');
}
{
  // A frame that fails in pass 1 leaves the import's ownership at once.
  const f = fixture({ count: 4 });
  f.context.loadFileToImageData = async file => {
    const id = Number(file.name.split('.')[0]);
    if (id === 2) throw new Error('decoder failure');
    f.decoded.push(id); return { width: 10, height: 10, id };
  };
  const held = deferred();
  const analyze = f.context.analyzeStudioImportFrame;
  f.context.analyzeStudioImportFrame = async (image, settings, options) => {
    if (image.id === 3) await held.promise;
    return analyze(image, settings, options);
  };
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  assert.equal(f.items[2].status, 'error');
  assert.equal(f.context.automaticRollPendingItems.has(f.items[2]), false, 'released while the import still runs');
  assert.equal(f.context.automaticRollPendingItems.has(f.items[3]), true);
  held.resolve(); await flush();
}

{
  // #252 + #258: a frame the roll pass measures on the page (a scan, or a RAW
  // whose worker is unusable) decodes inside its lane's memory claim, like
  // the shared decode, never under a second claim of its own: a budget below
  // one frame could never grant that one next to the lane's.
  const f = fixture();
  const claims = [];
  const load = f.context.loadFileToImageData;
  f.context.loadFileToImageData = async (file, options = {}) => {
    const claim = options.claim || null;
    claims.push(claim && { priority: claim.priority, held: claim.held, bytes: claim.bytes });
    return load(file, options);
  };
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  assert.ok(f.items.every(item => item.settings), 'every frame measured');
  assert.equal(claims.length, 3, 'one decode per background frame');
  assert.ok(claims.every(claim => claim && claim.priority === 'background' && claim.held), 'each inside its lane\'s held claim');
}

// #252: RAW frames decode into their lane's roll-frame worker, which keeps
// the planes, detects the frame and reads the edge; the page merges its
// results with today's functions and the worker builds the sample.
function workerRoll(f, { analysisFor = () => ({}), dng = true, holdAnalysis = null, size = { width: 10, height: 10 }, pageImage = null } = {}) {
  const { width, height } = size;
  f.context.rollFrameWorkerUsable = () => true;
  if (dng) for (const item of f.items) item.file.name = `${item.id}.dng`;
  const adapters = [];
  const pool = {
    disposed: false, warmed: 0,
    frame({ options, returnPlanes, onPacked = null }) {
      const adapter = { options, returnPlanes, onPacked, analysis: null, held: null, doneCalls: 0, done() { adapter.doneCalls++; } };
      adapters.push(adapter);
      return adapter;
    },
    warm() { pool.warmed++; }, resize(n) { pool.size = n; }, dispose() { pool.disposed = true; }
  };
  f.context.rollFramePoolFactory = () => pool;
  const pageReads = [];
  const heldFrames = [];
  f.context.loadFileToImageData = async (file, { postDecode = null, claim = null } = {}) => {
    const id = Number(file.name.split('.')[0]);
    f.decoded.push(id);
    // The loader gate: LibRaw's size and decode estimate.
    await claim?.atDecode({ kind: 'raw', width, height, estimatedBytes: 5000 });
    if (!postDecode) { pageReads.push(id); return pageImage ? pageImage(id) : { width, height, id }; }
    // The worker packs the planes, reports it, then analyses the frame.
    postDecode.onPacked?.({ width, height });
    if (holdAnalysis) await holdAnalysis(id);
    const extra = analysisFor(id, postDecode.options) || {};
    postDecode.analysis = {
      complete: true, frameFilmType: f.make(id).filmType, detection: null, detectionError: null, edge: null, edgeError: null,
      filmStats: { borderBufferPct: 10, filmType: { filmType: f.make(id).filmType }, filmBase: { r: 1, g: 2, b: 3 } }, ...extra
    };
    const held = {
      id, width, height, samples: [], released: false,
      async sample(settings, options) {
        held.samples.push({ settings, options });
        const sample = { id, width, height, fromWorker: true, __baseSize: { width, height }, __analysisReference: null };
        // Asked for them, the worker hands the planes back with the sample.
        return options?.returnPlanes ? { sample, base: { id, width, height, planesFromWorker: true } } : { sample };
      },
      release() { held.released = true; }
    };
    heldFrames.push(held);
    postDecode.held = held;
    return { held: true, width, height };
  };
  return { pool, adapters, pageReads, heldFrames };
}

// The page's own merge (#229 review R2-016): createDefaultSettings (the
// frame's film type and film base, from its pixels or from statistics primed
// on a pixel-less frame), analyzeStudioImportFrame and mergeImportFilmEdge
// from main.js, with the modules they read, in place of the fixture's stubs.
const MERGE_FUNCTIONS = ['getImageDataPixelCount', 'clampBetween', 'sanitizeNumeric', 'makeLinearCurveLut',
  'createDefaultLensCorrectionSettings', 'autoDetectFilmBase', 'defaultSettingsInputs', 'createDefaultSettings', 'sanitizeDustRemoval',
  'shotMetadataFor', 'applyShotMetadata',
  'importStanding', 'mirrorCropForRotatedFrame', 'analyzeStudioImportFrame', 'mergeImportFilmEdge'];
function useRealMerge(f) {
  Object.assign(f.context, {
    detectedImportSettings, cachedDetectFilmType, cachedAutoDetectFilmBase, EXPIRED_RESCUE_DEFAULTS, startsColorCorrected: () => true, scanFilmBase, sanitizeFrameMetadata,
    canAutoApplyImportFrame, clearFilmSeen, onClearFilm, colourAreaOf, sanitizeFilmEdgeForSettings, normalizeAngleDegrees, cropAsItStands,
    recordPerfStages: () => {}, updateMetadataUI: () => {},
    sanitizeLensCorrection, guessFocalFromLensProfile,
    // #278: no frame's focal length or aperture is known.
    shotMetadataByFile: new WeakMap()
  });
  f.state.autoFrame = { enabled: true, onImport: true, highConfidence: 0.72, rotate180Default: false };
  f.state.filmType = 'color';
  vm.runInContext(MERGE_FUNCTIONS.map(functionSource).join('\n'), f.context);
}

// A decoded frame per id: an orange-masked negative whose rebate and image
// differ from frame to frame, so a frame given another's statistics,
// detection or read gets another recipe.
const FRAME = { width: 96, height: 64 };
function framePlanes(id) {
  const { width, height } = FRAME;
  const rgba16 = new Uint16Array(width * height * 4);
  const rgba8 = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = x >= 8 + id && x < 84 && y >= 6 && y < 58;
      const rgb = inside
        ? [30000 + ((x * 37 + y * 11 + id * 101) % 9000), 16000 + ((x * 13) % 5000), 9000 + ((y * 17) % 3000)]
        : [56000 + id * 900, 37000 + id * 500, 23000 - id * 400];
      const at = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) { rgba16[at + c] = rgb[c]; rgba8[at + c] = rgb[c] >>> 8; }
      rgba16[at + 3] = 65535;
      rgba8[at + 3] = 255;
    }
  }
  return { width, height, data: rgba8, __image16: { width, height, data: rgba16 }, id };
}
// A tilted crop and an edge-text read (frame number; frame 2 mirrored).
function frameDetection(id) {
  const angle = 0.25 * id;
  const rotated = rotatedDimensions(FRAME.width, FRAME.height, angle);
  return {
    angle, cropRegion: { left: 6 + id, top: 4, width: 70, height: 48 }, confidence: 0.91, confidenceLevel: 'high', detectedFormat: '135',
    rotatedWidth: rotated.width, rotatedHeight: rotated.height, rotatedIsSource: false, diagnostics: { method: 'opencv-line-window' }
  };
}
const frameEdge = id => ({ found: true, text: { text: 'KODAK 400', frameNumber: String(10 + id), mirrorDetected: id === 2, year: 2026 } });

{
  // The worker path gives every frame the recipe the page path gives it,
  // through the real merge (R2-016). The page decodes each frame's planes,
  // computes its statistics from them and detects; the worker hands over the
  // statistics it computed on the same planes (computeFilmStats), its
  // detection and its film-edge read, merged on a pixel-less frame.
  const page = fixture();
  useRealMerge(page);
  for (const item of page.items) item.file.name = `${item.id}.dng`;
  page.context.loadFileToImageData = async (file) => {
    const id = Number(file.name.split('.')[0]);
    page.decoded.push(id);
    return framePlanes(id);
  };
  page.context.runImportDetections = async (image, options) => {
    page.importRequests.push(options);
    return { image, detection: { result: frameDetection(image.id) }, read: { result: frameEdge(image.id) } };
  };
  page.context.scheduleAutomaticRollImport(page.items);
  await page.fire(1200);
  const f = fixture();
  useRealMerge(f);
  const detections = [];
  const analyze = f.context.analyzeStudioImportFrame;
  f.context.analyzeStudioImportFrame = async (image, settings, options) => {
    detections.push({ size: [image.width, image.height], pixels: Boolean(image.data), detection: options.detection, filmType: options.filmType });
    return analyze(image, settings, options);
  };
  const { pool, adapters, pageReads, heldFrames } = workerRoll(f, {
    size: FRAME,
    analysisFor: (id) => {
      const planes = framePlanes(id);
      const filmStats = computeFilmStats(planes.__image16, planes.data, 10);
      return { frameFilmType: rollFrameFilmType({ automatic: true }, filmStats), filmStats, detection: frameDetection(id), edge: frameEdge(id) };
    }
  });
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  const recipes = fixture => JSON.stringify(fixture.items.map(item => item.settings));
  assert.equal(recipes(f), recipes(page), 'same recipes');
  // What each frame's recipe holds of its own measurements: its tilted crop,
  // its edge read and its film base.
  for (const item of f.items.slice(1)) {
    const settings = item.settings;
    assert.equal(settings.autoFrameMeta?.appliedMode, 'crop', `frame ${item.id} framed`);
    assert.equal(settings.rotationAngle, 0.25 * item.id);
    assert.equal(settings.frameMetadata.frameNumber, String(10 + item.id), `frame ${item.id} read`);
    assert.equal(settings.mirrored, item.id === 2);
    assert.deepEqual(settings.filmBase, autoDetectFilmBase(framePlanes(item.id), 10), `frame ${item.id}'s own film base`);
  }
  assert.notDeepEqual(f.items[1].settings.filmBase, f.items[2].settings.filmBase);
  assert.deepEqual(page.decoded, [1, 2, 3]);
  assert.equal(page.importRequests.length, 3, 'the page path detected each frame');
  assert.deepEqual(f.decoded, [1, 2, 3], 'one decode per background frame');
  assert.deepEqual(pageReads, [], 'no frame fell back to the page');
  assert.equal(f.importRequests.length, 0, 'no detection request on the page');
  assert.deepEqual(f.samplesBuilt, [0], 'only the open photo\'s sample is built on the page');
  assert.ok(heldFrames.every(held => held.samples.length === 1 && held.samples[0].options.tileMax === 288), 'the worker built each sample');
  assert.deepEqual(heldFrames[0].samples[0].settings, rollSampleSettings(f.items[1].settings), 'from the recipe\'s geometry');
  assert.deepEqual(detections.map(entry => entry.detection.result.angle).sort(), [0.25, 0.5, 0.75], 'each frame\'s own detection');
  assert.ok(detections.every(entry => entry.size.join() === '96,64' && !entry.pixels && entry.filmType === 'color'), 'merged on a pixel-less frame');
  assert.ok(adapters.every(adapter => adapter.options.frame.settings.filmType === 'color' && adapter.options.filmEdge === true
    && adapter.options.filmTypeChoice.automatic === true), 'options snapshotted when each job started');
  assert.equal(f.rollPools.length, 1, 'one roll-frame pool per roll');
  assert.equal(pool.warmed, 1, 'its workers are started ahead of the first frame');
  assert.equal(pool.disposed, true, 'and released when the roll ends');
  assert.deepEqual(f.idleHolds, [true, false], 'the shared auto-frame worker stays warm while the roll runs');
}

{
  // #252 + #258: a roll frame measured in its worker reserves that plan's
  // footprint, not the export lane's 50 B/px: the frame in analysis from
  // admission to its sink, plus its decode from the loader gate until its
  // planes are packed.
  const f = fixture();
  workerRoll(f);
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  assert.ok(f.items.every(item => item.settings), 'every frame measured');
  const header = rollAnalysisFootprint(1e6).frameBytes;
  const frame = rollAnalysisFootprint(100).frameBytes;
  for (const id of [1, 2, 3]) {
    const events = f.context.memoryEvents.filter(event => event.label?.endsWith(` ${id}.dng`) && event.priority === 'background');
    assert.deepEqual(events.map(event => [event.type, event.bytes]),
      [['grant', header], ['resize', frame + 5000], ['resize', frame], ['release', frame]], `frame ${id}`);
  }
}

{
  // #229 review R2-017: the decode's peak is held from the loader gate until
  // the worker reports the planes packed, before its detection and film-edge
  // read, not until the analysis comes back.
  const f = fixture();
  const analyses = new Map();
  workerRoll(f, { holdAnalysis: id => { const gate = deferred(); analyses.set(id, gate); return gate.promise; } });
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  const header = rollAnalysisFootprint(1e6).frameBytes;
  const frame = rollAnalysisFootprint(100).frameBytes;
  const events = id => f.context.memoryEvents.filter(event => event.label?.endsWith(` ${id}.dng`) && event.priority === 'background')
    .map(event => [event.type, event.bytes]);
  assert.ok(analyses.has(1) && !f.items[1].settings, 'frame 1 is packed and still analysed in its worker');
  assert.deepEqual(events(1), [['grant', header], ['resize', frame + 5000], ['resize', frame]], 'its claim already settled');
  for (let round = 0; round < 10 && !f.items.every(item => item.settings); round++) {
    for (const [id, gate] of [...analyses]) { analyses.delete(id); gate.resolve(); }
    await flush();
  }
  assert.ok(f.items.every(item => item.settings), 'every frame measured');
  for (const id of [1, 2, 3]) {
    assert.deepEqual(events(id), [['grant', header], ['resize', frame + 5000], ['resize', frame], ['release', frame]], `frame ${id}`);
  }
}

{
  // #249 on #252's worker path: a held frame whose display proxy is still to
  // be filled comes back to the page with its sample and is filled from those
  // planes; a frame the fill passes over (or already has, in the spill or the
  // persistent store: the plan resolves after a store lookup, R2-003) stays
  // in its worker.
  const f = fixture();
  const { heldFrames, pageReads } = workerRoll(f);
  const plans = [];
  f.context.displayProxyFillPlan = async (item, shape, settings) => {
    plans.push({ id: item.id, shape, settings });
    return item.id === 2 ? { kept: false } : item.id === 3 ? { kept: true } : { skip: true };
  };
  const fills = [];
  f.context.fillDisplayProxy = async (item, base, settings, { isCurrent }) => {
    fills.push({ id: item.id, base, settings, current: isCurrent() });
    return true;
  };
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  assert.deepEqual(pageReads, [], 'every frame was measured in its worker');
  assert.deepEqual(plans.map(plan => plan.id).sort(), [1, 2, 3], 'each held frame is planned once, before its sample');
  assert.ok(plans.every(plan => plan.shape.width === 10 && plan.shape.height === 10 && plan.shape.route === 'libraw16' && plan.shape.has16),
    'planned on the held frame\'s size as an exact 16-bit LibRaw decode');
  const asked = Object.fromEntries(heldFrames.map(held => [held.id, Boolean(held.samples[0].options.returnPlanes)]));
  assert.deepEqual(asked, { 1: false, 2: true, 3: false }, 'only a frame with a proxy to fill asks for its planes');
  assert.equal(f.context.displaySessionDiagnostics.fillsKept, 1, 'the frame whose proxy is kept is counted');
  assert.equal(fills.length, 1);
  assert.equal(fills[0].id, 2);
  assert.equal(fills[0].base.planesFromWorker, true, 'filled from the planes the worker handed back');
  assert.equal(fills[0].current, true);
  assert.equal(fills[0].settings.id, 2, 'with the recipe measured for that frame');
  assert.ok(f.items.every(item => item.settings), 'every frame measured');
}

{
  // Two frames in flight: the next frame decodes while the first is measured.
  const f = fixture({ count: 5 });
  f.context.rollPlan = { framesInFlight: 2, decodeSlots: 1 };
  const decodes = new Map();
  f.context.loadFileToImageData = file => {
    const id = Number(file.name.split('.')[0]);
    f.decoded.push(id);
    const gate = deferred();
    decodes.set(id, gate);
    return gate.promise.then(() => ({ width: 10, height: 10, id }));
  };
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  assert.equal(f.decoded.length, 2, 'two frames in flight');
  assert.equal(f.context.backgroundLanes.running, 2);
  for (let round = 0; round < 3 && f.decoded.length < 4; round++) {
    for (const [id, gate] of [...decodes]) { decodes.delete(id); gate.resolve(); }
    await flush();
  }
  for (const [, gate] of decodes) gate.resolve();
  await flush();
  assert.deepEqual([...f.decoded].sort(), [1, 2, 3, 4]);
  assert.ok(f.items.every(item => item.settings), 'every frame measured');
  assert.equal(f.groups.length, 1);
}

// #229 review R2-014: the plan main.js really makes (planRollAnalysisLanes
// with the export planner's lanes), on a 16 GiB machine with 8 cores.
function realRollPlan(f, { pixels, worker }) {
  const GiB = 1024 ** 3;
  Object.assign(f.context, {
    navigator: { hardwareConcurrency: 8, deviceMemory: 16 }, desktopMemoryInfoReady: Promise.resolve(),
    imagePixelsWithSiblings: async () => pixels, importPixelsForRoll: async () => pixels,
    planBatchParallelism, planRollAnalysis, ROLL_ANALYSIS_MIN_RAM_BYTES
  });
  f.context.memoryRuntime.ramBytes = 16 * GiB;
  vm.runInContext(['planBatchLaneBudget', 'planBatchLanes', 'machineRamBytes', 'planRollAnalysisLanes'].map(functionSource).join('\n'), f.context);
  f.context.rollFrameWorkerUsable = () => worker;
  const plans = [];
  const plan = f.context.planRollAnalysisLanes;
  f.context.planRollAnalysisLanes = async (...args) => {
    const next = await plan(...args);
    plans.push([next.decodeSlots, next.framesInFlight, next.slotBytes]);
    return next;
  };
  const sizes = [];
  f.context.createAutoFrameWorkerPool = ({ size }) => {
    sizes.push(size);
    f.analyzerPools.created++;
    return { analyze: () => {}, analyzeImport: () => {}, dispose: () => { f.analyzerPools.disposed++; } };
  };
  return { plans, analyzerSizes: sizes };
}

// A loader whose demosaic (between its decode slot, when it has one, and
// the slot's release) waits for the test, recording how many run at once.
function gatedDemosaics(f, load = f.context.loadFileToImageData) {
  const record = { active: 0, peak: 0, gates: [], slotted: [] };
  f.context.loadFileToImageData = async (file, options = {}) => {
    record.slotted.push(Boolean(options.decodeSlot));
    const release = options.decodeSlot ? await options.decodeSlot.acquire({ bytes: 5000 }) : null;
    record.active++;
    record.peak = Math.max(record.peak, record.active);
    const gate = deferred();
    record.gates.push(gate);
    await gate.promise;
    record.active--;
    release?.();
    return load(file, options);
  };
  record.drain = async (done) => {
    for (let round = 0; round < 40 && !done(); round++) {
      for (const gate of record.gates.splice(0)) gate.resolve();
      await flush();
    }
  };
  return record;
}

{
  // A host without the roll-frame worker (no OffscreenCanvas in workers, as
  // in Catalina's WebKit) decodes and measures every RAW on the page: the
  // export planner's lanes, each with its own decoder and analyzer, as
  // before #252. At 60 MP on 16 GiB that is one lane, so no two full page
  // decodes overlap (the analysis plan alone: 2 frames on 1 decoder, whose
  // page decodes overlapped without a slot).
  const f = fixture({ count: 5 });
  for (const item of f.items) item.file.name = `${item.id}.dng`;
  const { plans, analyzerSizes } = realRollPlan(f, { pixels: 60.4e6, worker: false });
  const demosaics = gatedDemosaics(f);
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  await demosaics.drain(() => f.items.every(item => item.settings));
  assert.ok(f.items.every(item => item.settings), 'every frame measured');
  assert.deepEqual(plans[0], [1, 1, Infinity], 'the export planner\'s lanes');
  assert.equal(demosaics.peak, 1, 'no two page decodes overlap');
  assert.deepEqual(analyzerSizes, [1]);
  // 24 MP: three lanes, each with its own decoder and frame analyzer.
  const g = fixture({ count: 5 });
  for (const item of g.items) item.file.name = `${item.id}.dng`;
  const real = realRollPlan(g, { pixels: 24e6, worker: false });
  g.context.scheduleAutomaticRollImport(g.items);
  await g.fire(1200);
  assert.ok(g.items.every(item => item.settings));
  const lanes = planBatchParallelism({ hardwareConcurrency: 8, deviceMemory: 16, ramBytes: 16 * 1024 ** 3, pixelsPerFile: 24e6, fileCount: 4 });
  assert.equal(lanes, 3);
  assert.deepEqual(real.plans[0], [3, 3, Infinity]);
  assert.deepEqual(real.analyzerSizes, [3], 'one frame analyzer per lane, as before #252');
}

{
  // The same machine with the worker plans 2 frames in flight on one decode
  // slot. A RAW whose worker analysis failed twice is decoded on the page
  // through that slot too (#229 review R2-014): no two demosaics overlap,
  // on the worker path or on the page.
  const f = fixture({ count: 5 });
  const failures = new Map();
  const { pageReads } = workerRoll(f, {
    analysisFor: id => {
      failures.set(id, (failures.get(id) || 0) + 1);
      return failures.get(id) <= 2 ? { detectionError: 'OpenCV aborted' } : {};
    }
  });
  const { plans, analyzerSizes } = realRollPlan(f, { pixels: 60.4e6, worker: true });
  const demosaics = gatedDemosaics(f);
  const warn = console.warn; console.warn = () => {};
  try {
    f.context.scheduleAutomaticRollImport(f.items);
    await f.fire(1200);
    await demosaics.drain(() => f.items.every(item => item.settings));
  } finally { console.warn = warn; }
  assert.ok(f.items.every(item => item.settings), 'every frame measured');
  assert.equal(plans[0][0], 1);
  assert.equal(plans[0][1], 2);
  assert.deepEqual(analyzerSizes, [1]);
  assert.deepEqual([...pageReads].sort(), [1, 2, 3, 4], 'each frame ends on the page after two worker failures');
  assert.ok(demosaics.slotted.every(Boolean), 'every decode, worker or page, takes the lane\'s slot');
  assert.equal(demosaics.peak, 1, 'no two demosaics overlap');
}

{
  // A retry attempt reuses the roll's workers; the roll releases them once.
  const f = fixture();
  workerRoll(f);
  let commits = 0;
  const commit = f.context.runRollAnalysis;
  f.context.runRollAnalysis = async options => (commits++ === 0 ? { status: 'deferred' } : commit(options));
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  assert.equal(f.timers.size, 1, 'a deferred commit schedules a retry');
  await f.fire(750);
  assert.equal(f.groups.length, 1);
  assert.equal(f.rollPools.length, 1, 'one roll-frame pool across attempts');
  assert.deepEqual([f.analyzerPools.created, f.analyzerPools.disposed], [1, 1], 'one analyzer pool across attempts');
  assert.equal(f.rollPools[0].disposed, true);
  assert.deepEqual(f.idleHolds, [true, false]);
}

{
  // A frame whose worker analysis fails is measured again in the worker, and
  // after a second failure on the page, as before; PNG frames stay on the page.
  const f = fixture({ count: 5 });
  let failures = 0;
  const { pageReads, heldFrames } = workerRoll(f, {
    analysisFor: id => (id === 2 && failures++ < 2 ? { detectionError: 'OpenCV aborted' } : {})
  });
  f.items[4].file.name = '4.png';
  const warn = console.warn; console.warn = () => {};
  try {
    f.context.scheduleAutomaticRollImport(f.items);
    await f.fire(1200);
  } finally { console.warn = warn; }
  assert.equal(failures, 2);
  assert.deepEqual(f.decoded.filter(id => id === 2).length, 3, 'twice in the worker, then once on the page');
  assert.deepEqual(pageReads.sort(), [2, 4], 'the failed frame and the PNG are measured on the page');
  assert.ok(f.items.every(item => item.settings), 'every frame ends with its recipe');
  assert.ok(heldFrames.filter(held => held.id === 2).every(held => held.released && !held.samples.length), 'failed frames are dropped in the worker');
  assert.equal(f.importRequests.length, 2, 'the page path detects frames 2 and 4');
}

{
  // A lost process reply can make the RAW loader recover an embedded
  // preview. The failure marker prevents that preview from becoming the
  // frame's recipe: two worker failures lead to a full page decode.
  const f = fixture();
  const { pageReads, heldFrames } = workerRoll(f, {
    analysisFor: id => id === 2 ? { complete: false, workerError: 'Roll-frame worker timed out (process)' } : {}
  });
  const load = f.context.loadFileToImageData;
  f.context.loadFileToImageData = async (file, options) => {
    const out = await load(file, options);
    if (options?.postDecode?.analysis?.workerError) {
      options.postDecode.held = null;
      return { width: 2, height: 2, id: 2, embeddedPreview: true };
    }
    return out;
  };
  const defaults = f.context.createDefaultSettings;
  f.context.createDefaultSettings = (image, item) => {
    assert.ok(!image.embeddedPreview, 'a recovered preview is never measured as the full frame');
    return defaults(image, item);
  };
  const warn = console.warn; console.warn = () => {};
  try {
    f.context.scheduleAutomaticRollImport(f.items);
    await f.fire(1200);
  } finally { console.warn = warn; }
  assert.equal(f.decoded.filter(id => id === 2).length, 3, 'two lost replies then a full page decode');
  assert.deepEqual(pageReads, [2]);
  assert.ok(f.items.every(item => item.settings), 'a lost process reply does not strand the roll');
  assert.ok(heldFrames.filter(held => held.id === 2).every(held => !held.samples.length));
  assert.equal(f.timers.size, 0);
  assert.equal(f.context.workerResidents.size, 0, 'finished roll realms leave the ledger');
  assert.equal(f.context.memoryBudget.snapshot().reserved, 0, 'the lane claim is released');
}

{
  // Options that changed between a frame's decode and its merge (a detector
  // setting here) make the frame measure again, with the new options.
  const f = fixture();
  let changed = false;
  const { adapters, heldFrames } = workerRoll(f, {
    analysisFor: () => {
      if (!changed) { changed = true; f.state.autoFrame = { ...f.state.autoFrame, marginRatio: 0.05 }; }
      return {};
    }
  });
  f.context.autoFrameAnalyzerOptions = ({ filmType, rotatedOutput }) => ({ settings: { ...f.state.autoFrame, filmType, lastDiagnostics: Math.random() }, rotatedOutput });
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  assert.equal(heldFrames[0].released, true, 'the stale frame is dropped');
  assert.equal(heldFrames[0].samples.length, 0);
  assert.equal(f.decoded.filter(id => id === heldFrames[0].id).length, 2, 'and decoded again');
  assert.equal(adapters.at(-1).options.frame.settings.marginRatio, 0.05);
  assert.ok(f.items.every(item => item.settings));
}

{
  // A worker that goes with its frame before the sample: the frame is
  // measured again, not marked failed.
  const f = fixture();
  let lost = 0;
  const { heldFrames } = workerRoll(f);
  const load = f.context.loadFileToImageData;
  f.context.loadFileToImageData = async (file, options) => {
    const out = await load(file, options);
    const held = heldFrames.at(-1);
    if (options?.postDecode && held?.id === 2 && lost++ === 0) held.sample = async () => { throw new Error('Roll-frame worker crashed'); };
    return out;
  };
  const warn = console.warn; console.warn = () => {};
  try {
    f.context.scheduleAutomaticRollImport(f.items);
    await f.fire(1200);
  } finally { console.warn = warn; }
  assert.equal(f.items[2].status, undefined, 'not marked failed');
  assert.ok(f.items.every(item => item.settings));
  assert.equal(f.decoded.filter(id => id === 2).length, 2, 'decoded again');
}

{
  // #252 part 6, flagged off by default: half-size analysis decodes. Off, no
  // decode asks for half size; on, the worker's crop maps x2 onto the full
  // frame, the sample is built for the full size, and the decode is never
  // adoptable by the foreground.
  const off = fixture();
  const offCalls = [];
  workerRoll(off);
  const offLoad = off.context.loadFileToImageData;
  off.context.loadFileToImageData = async (file, options) => { offCalls.push(Boolean(options?.halfSize)); return offLoad(file, options); };
  off.context.scheduleAutomaticRollImport(off.items);
  await off.fire(1200);
  assert.deepEqual(offCalls, [false, false, false], 'full-size decodes by default');

  const f = fixture();
  f.context.safeStorageGet = key => (key === 'nc_roll_analysis_half_v1' ? 'on' : null);
  const { heldFrames } = workerRoll(f, { analysisFor: () => ({ detection: { angle: 0, cropRegion: { left: 1, top: 2, width: 5, height: 4 } } }) });
  const load = f.context.loadFileToImageData;
  const halfCalls = [];
  f.context.loadFileToImageData = async (file, options) => {
    halfCalls.push(Boolean(options?.halfSize));
    const out = await load(file, options);
    return out?.held ? { ...out, fullSize: { width: 20, height: 20 } } : out;
  };
  const detections = [];
  const analyze = f.context.analyzeStudioImportFrame;
  f.context.analyzeStudioImportFrame = async (image, settings, options) => {
    detections.push({ size: [image.width, image.height], crop: options.detection?.result?.cropRegion });
    return analyze(image, settings, options);
  };
  const opened = [];
  const open = f.context.sharedDecodes.open;
  f.context.sharedDecodes.open = (file, options = {}) => { opened.push(options.adoptable); return open(file, options); };
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  assert.deepEqual(halfCalls, [true, true, true]);
  assert.deepEqual(opened, [false, false, false], 'never adoptable');
  assert.ok(detections.every(entry => entry.size.join() === '20,20' && JSON.stringify(entry.crop) === JSON.stringify({ left: 2, top: 4, width: 10, height: 8 })),
    'merged on the full frame with the crop scaled x2: ' + JSON.stringify(detections));
  assert.ok(heldFrames.every(held => held.samples[0].options.fullSize.width === 20), 'samples built for the full size');
  assert.ok(f.items.every(item => item.settings));
}

{
  // #229 review R2-015: LibRaw cannot halve a LinearRaw (or monochrome, or
  // sRAW) frame, so the flagged half-size request comes back at full size
  // without a fullSize. The frame is its own full frame: measured once, its
  // crop as detected, its sample for that frame, no retry.
  const f = fixture();
  f.context.safeStorageGet = key => (key === 'nc_roll_analysis_half_v1' ? 'on' : null);
  const { heldFrames } = workerRoll(f, { analysisFor: () => ({ detection: { angle: 0, cropRegion: { left: 1, top: 2, width: 5, height: 4 } } }) });
  const load = f.context.loadFileToImageData;
  const halfCalls = [];
  f.context.loadFileToImageData = async (file, options) => { halfCalls.push(Boolean(options?.halfSize)); return load(file, options); };
  const detections = [];
  const analyze = f.context.analyzeStudioImportFrame;
  f.context.analyzeStudioImportFrame = async (image, settings, options) => {
    detections.push({ size: [image.width, image.height], crop: options.detection?.result?.cropRegion });
    return analyze(image, settings, options);
  };
  f.context.scheduleAutomaticRollImport(f.items);
  await f.fire(1200);
  assert.ok(f.items.every(item => item.settings), 'every frame measured');
  assert.deepEqual(halfCalls, [true, true, true]);
  assert.deepEqual(f.decoded, [1, 2, 3], 'no frame decoded again');
  assert.equal(f.timers.size, 0, 'no retry');
  assert.equal(f.groups.length, 1, 'the roll is committed');
  assert.ok(detections.every(entry => entry.size.join() === '10,10' && JSON.stringify(entry.crop) === JSON.stringify({ left: 1, top: 2, width: 5, height: 4 })),
    'merged on its own frame, the crop as detected: ' + JSON.stringify(detections));
  assert.ok(heldFrames.every(held => held.samples.length === 1 && held.samples[0].options.fullSize.width === 10), 'samples of that frame');
}

{
  // A frame the half-size path cannot settle (its worker sample keeps
  // failing) is measured in the worker once more, then on the page, which
  // settles it: the attempts end (R2-015).
  const f = fixture();
  f.context.safeStorageGet = key => (key === 'nc_roll_analysis_half_v1' ? 'on' : null);
  const { heldFrames, pageReads } = workerRoll(f);
  const load = f.context.loadFileToImageData;
  f.context.loadFileToImageData = async (file, options) => {
    const out = await load(file, options);
    const held = heldFrames.at(-1);
    if (options?.postDecode && held?.id === 2) held.sample = async () => { throw new Error('Roll-frame worker crashed'); };
    return out?.held ? { ...out, fullSize: { width: 20, height: 20 } } : out;
  };
  const warn = console.warn; console.warn = () => {};
  try {
    f.context.scheduleAutomaticRollImport(f.items);
    await f.fire(1200);
    for (let round = 0; round < 3 && f.timers.size; round++) await f.fire(750);
  } finally { console.warn = warn; }
  assert.ok(f.items.every(item => item.settings), 'every frame ends with its recipe');
  assert.equal(f.decoded.filter(id => id === 2).length, 3, 'twice in the worker, then once on the page');
  assert.deepEqual(pageReads, [2]);
  assert.equal(f.timers.size, 0, 'no further attempt');
}

for (const failedStep of ['detectionError', 'edgeError', 'incomplete']) {
  // A half-size worker must not silently turn an OpenCV failure into an
  // absent crop/edge. Two failures take the full page path, with its recipe.
  const f = fixture();
  f.context.safeStorageGet = key => (key === 'nc_roll_analysis_half_v1' ? 'on' : null);
  const { heldFrames, pageReads } = workerRoll(f, {
    analysisFor: id => id === 2 ? (failedStep === 'incomplete' ? { complete: false } : { [failedStep]: 'OpenCV failed' }) : {}
  });
  const load = f.context.loadFileToImageData;
  f.context.loadFileToImageData = async (file, options) => {
    const out = await load(file, options);
    return out?.held ? { ...out, fullSize: { width: 20, height: 20 } } : out;
  };
  const crop = { left: 1, top: 2, width: 5, height: 4 }, edge = { found: true, checked: true };
  f.context.runImportDetections = async (image, options) => {
    f.importRequests.push(options);
    return { image, detection: { result: { angle: 2, cropRegion: crop } }, read: { result: edge } };
  };
  f.context.analyzeStudioImportFrame = async (_image, settings, { detection }) => ({ ...settings,
    cropRegion: detection?.result?.cropRegion || null, rotationAngle: detection?.result?.angle || 0 });
  f.context.mergeImportFilmEdge = async (_image, settings, read) => ({ settings: { ...settings, filmEdge: read?.result || null } });
  const warn = console.warn; console.warn = () => {};
  try {
    f.context.scheduleAutomaticRollImport(f.items);
    await f.fire(1200);
    for (let round = 0; round < 3 && f.timers.size; round++) await f.fire(750);
  } finally { console.warn = warn; }
  assert.equal(f.decoded.filter(id => id === 2).length, 3, `${failedStep}: twice in the worker, then full page decode`);
  assert.deepEqual(pageReads, [2]);
  assert.equal(f.items[2].settings.rotationAngle, 2, 'page recovery retains the measured angle');
  assert.deepEqual(f.items[2].settings.cropRegion, crop, 'page recovery retains the measured crop');
  assert.deepEqual(f.items[2].settings.filmEdge, edge, 'page recovery retains the edge read');
  assert.ok(heldFrames.filter(held => held.id === 2).every(held => held.released && !held.samples.length), 'failed partial recipes are never sampled');
  assert.equal(f.timers.size, 0, 'recovery finishes without retrying forever');
  assert.equal(f.context.workerResidents.size, 0, 'recovery releases every roll realm');
  assert.equal(f.context.memoryBudget.snapshot().reserved, 0, 'recovery releases all frame claims');
}

// ---- The roll's own flat field (rollFlatField.js) in the roll analysis -----------------------------
// Pass 1 hands the estimator each eligible frame's cells and file time; its
// maps join the registry, the frames it covers name theirs, and both the
// frame's mean and its tone analysis are taken on the evened frame. The
// estimator itself is rollFlatField.test.mjs's.
function flatRollFixture({ count = 5 } = {}) {
  const f = fixture({ count, prepared: true, realRoll: true });
  f.items.forEach((item, index) => { item.file.lastModified = 1000 + index * 10; });
  const cells = () => ({ width: 48, height: 32, transfer: 'srgb', data: new Float32Array(48 * 32 * 4) });
  // A sample with pixels (the flat field is applied to it) and the cells of its base.
  f.context.buildRollSample = image => ({
    ...image, data: new Uint8ClampedArray(image.width * image.height * 4).fill(100),
    __baseSize: { width: image.width, height: image.height }, __analysisReference: null, __fieldCells: cells()
  });
  f.context.loadFileToImageData = async file => ({ width: 10, height: 10, id: Number(file.name.split('.')[0]) });
  // Twice the light everywhere: unmistakable in a mean.
  const gains = new Float32Array(4 * 4 * 3).fill(2);
  f.estimates = [];
  f.context.estimateRollFlatFields = async (frames, options) => {
    // The list is the app realm's: copied into this one for the assertions.
    frames = Array.from(frames);
    f.estimates.push({ frames: frames.map(frame => ({ id: frame.id, time: frame.time, cells: frame.cells })), options });
    await options.pause();
    const covered = frames.filter(frame => frame.id !== 2);
    if (!covered.length) return null;
    const map = { id: options.idFor(0), source: options.sourceFor(covered.map(frame => frame.id), true), width: 4, height: 4, gains,
      transfer: 'srgb', stats: { roll: true, frames: covered.length, measured: true, cornerFalloff: 0.3 } };
    return { maps: [map], assignment: new Map(covered.map(frame => [frame.id, 0])), sittings: [], summary: {} };
  };
  f.means = []; f.analyses = [];
  f.context.measureNegativeMean = sample => { f.means.push({ id: sample.id ?? null, value: sample.data[0] }); return 0.4; };
  f.context.analyzeSilverCoreFrame = async (image, settings) => {
    f.analyses.push({ id: image.id, flatField: settings.flatField?.id || null, geometry: settings.flatFieldGeometry || null });
    return channels;
  };
  return f;
}
{
  const f = flatRollFixture();
  // A blank frame's flat field and a field switched off on one photo are the user's.
  f.state.flatFields.ff = { id: 'ff', source: 'blank.dng', width: 4, height: 4, gains: new Float32Array(4 * 4 * 3).fill(1.5), stats: {} };
  f.items[3].settings.flatFieldId = 'ff';
  f.items[4].settings.flatFieldId = 'off:flat-roll-old';
  const result = await f.context.runRollAnalysis({ items: f.items, automatic: true });
  assert.equal(result.status, 'committed');
  assert.equal(f.estimates.length, 1, 'one estimate per analysis');
  assert.deepEqual(f.estimates[0].frames.map(frame => [frame.id, frame.time]), [[0, 1000], [1, 1010], [2, 1020]],
    'the estimator sees the frames that may take the roll\'s field, with their file times');
  assert.ok(f.estimates[0].frames.every(frame => frame.cells.data instanceof Float32Array), 'and the cells pass 1 took');
  const maps = Object.values(f.state.flatFields).filter(map => map.stats.roll);
  assert.equal(maps.length, 1, 'the map joined the registry');
  assert.match(maps[0].id, /^flat-roll-[a-z0-9]+-[a-z0-9]+-0$/);
  assert.equal(maps[0].source, '0.png – 1.png', 'named after the frames it came from');
  assert.deepEqual(f.items.map(item => item.settings.flatFieldId), [maps[0].id, maps[0].id, undefined, 'ff', 'off:flat-roll-old'],
    'covered frames name it; an uncovered frame, a blank frame\'s field and a switched-off field stay');
  // The mean is taken again on the evened frame (gain 2 in linear sRGB: 100 -> 139),
  // also under a blank frame's map (1.5 with the 2.2 power: 100 -> 121); the sample is not written.
  assert.deepEqual(f.means.slice(0, 5).map(mean => mean.value), [100, 100, 100, 100, 100], 'pass 1 measures the frames as decoded');
  assert.deepEqual(f.means.slice(5).map(mean => mean.value), [139, 139, 121], 'then the frames a flat field evens, as the conversion sees them');
  for (const store of f.stores) for (const sample of store.values.values()) assert.equal(sample.data[0], 100);
  // The tone analysis runs on the evened frame, in the frame's geometry.
  assert.deepEqual(f.analyses.map(a => [a.id, a.flatField]), [[0, maps[0].id], [1, maps[0].id], [2, null], [3, 'ff'], [4, null]]);
  assert.deepEqual(f.analyses[0].geometry, { baseWidth: 10, baseHeight: 10, rotationAngle: 0, mirrored: false, rotatedWidth: 10, rotatedHeight: 10, cropRegion: null });
  assert.deepEqual(f.toasts, [], 'an import does it without a word');
  // Its tiles were rendered under the recipe that names the map.
  assert.ok(f.tileRenders.filter(render => render.settings.flatFieldId === maps[0].id).length === 2);
}

// Switched off, nothing is measured; a roll that shows no field changes nothing.
{
  const off = flatRollFixture();
  off.context.flatOff = true;
  assert.equal((await off.context.runRollAnalysis({ items: off.items, automatic: true })).status, 'committed');
  assert.equal(off.estimates.length, 0);
  assert.deepEqual(Object.keys(off.state.flatFields), []);
  assert.ok(off.items.every(item => !item.settings.flatFieldId));
  assert.equal(off.means.length, 5, 'no second measurement');

  const none = flatRollFixture();
  none.context.estimateRollFlatFields = async () => null;
  assert.equal((await none.context.runRollAnalysis({ items: none.items, automatic: true })).status, 'committed');
  assert.deepEqual(Object.keys(none.state.flatFields), []);
  assert.ok(none.items.every(item => !item.settings.flatFieldId));

  // An estimator that throws costs the roll its flat field, never its analysis.
  const broken = flatRollFixture();
  broken.context.estimateRollFlatFields = async () => { throw new Error('singular'); };
  const warn = console.warn; console.warn = () => {};
  try { assert.equal((await broken.context.runRollAnalysis({ items: broken.items, automatic: true })).status, 'committed'); }
  finally { console.warn = warn; }
  assert.ok(broken.items.every(item => item.settings.rollFrame?.locked && !item.settings.flatFieldId));

  // Frames without cells (a sample of another build's worker) are no evidence;
  // fewer than three leave the roll alone.
  const few = flatRollFixture();
  const build = few.context.buildRollSample;
  few.context.buildRollSample = image => ({ ...build(image), ...(image.id > 1 ? { __fieldCells: null } : {}) });
  assert.equal((await few.context.runRollAnalysis({ items: few.items, automatic: true })).status, 'committed');
  assert.equal(few.estimates.length, 0);
}

// A run that goes stale after the maps joined the registry takes them out again.
{
  const f = flatRollFixture();
  const held = deferred();
  let registered = null;
  f.context.analyzeSilverCoreFrame = async () => {
    registered ||= Object.keys(f.state.flatFields).slice();
    await held.promise;
    return channels;
  };
  const pending = f.context.runRollAnalysis({ items: f.items, automatic: true });
  await flush();
  assert.equal(registered.length, 1, 'the conversions of pass 2 find the map in the registry');
  f.items[1].userEdited = true;
  held.resolve();
  assert.equal((await pending).status, 'stale');
  assert.deepEqual(Object.keys(f.state.flatFields), [], 'no recipe names the maps of a run that did not commit');
  assert.ok(f.items.every(item => !item.settings.flatFieldId));
}

// Clear flat field while the analysis is still running takes this run's maps
// out of the registry: the commit names none of them.
{
  const f = flatRollFixture();
  f.context.analyzeSilverCoreFrame = async () => {
    for (const id of Object.keys(f.state.flatFields)) delete f.state.flatFields[id];
    return channels;
  };
  assert.equal((await f.context.runRollAnalysis({ items: f.items, automatic: true })).status, 'committed');
  assert.deepEqual(f.items.map(item => item.settings.flatFieldId ?? null), [null, null, null, null, null]);
  assert.deepEqual(f.toasts, []);
}

// Analysed again, a roll takes the new measurement: the frames move to the new
// map (their old one is no reason to leave them out).
{
  const f = flatRollFixture({ count: 4 });
  assert.equal((await f.context.runRollAnalysis({ items: f.items, automatic: true })).status, 'committed');
  const first = f.items[0].settings.flatFieldId;
  assert.equal((await f.context.runRollAnalysis({ items: f.items, automatic: false })).status, 'committed');
  assert.deepEqual(f.estimates[1].frames.map(frame => frame.id), [0, 1, 2, 3]);
  assert.notEqual(f.items[0].settings.flatFieldId, first);
  assert.ok(f.state.flatFields[f.items[0].settings.flatFieldId]);
}

console.log('automaticRollImport tests passed');
