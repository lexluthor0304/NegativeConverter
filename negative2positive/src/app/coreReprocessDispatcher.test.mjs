import { studioSource } from './controllerTestSource.mjs';
import { numericEdit } from './numericEdit.js';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {
  createCoreReprocessGates, previewDispatchAction,
  CORE_FULL_REPROCESS_DELAY_MS, CORE_FRAME_GATE_FALLBACK_MS
} from './coreReprocessDispatcher.js';
import { routeCoreConversion, keepsFullPlaneOnDowngrade } from './fullResolutionRouting.js';
import { DISABLED_GPU_PREVIEW_SCHEDULER, createGpuPreviewScheduler, GPU_SETTLE_IDLE_MS } from './gpuPreviewScheduler.js';
import { displaySessionStubs, editorStubs, DISPLAY_SESSION_HELPERS } from './displaySessionHarness.mjs';
import { createCpuPreviewRenderer } from './cpuPreviewRenderer.js';

// Drives the real scheduler, reprocess and slider functions from main.js (as
// restartRender.test.mjs does) against a fake clock: timeouts and animation
// frames run only when a test says so, microtasks run for real.
const source = studioSource('editorBindings');
function functionSource(name) {
  const match = new RegExp(`^    (?:async )?function ${name}\\(`, 'm').exec(source);
  assert.ok(match, `runtime function exists: ${name}`);
  const end = source.indexOf('\n    }', match.index);
  assert.ok(end > match.index, `runtime function closes: ${name}`);
  return source.slice(match.index, end + '\n    }'.length);
}
const settle = () => new Promise(setImmediate);

function fakeClock() {
  let nextId = 1;
  const timers = new Map();
  const frames = new Map();
  const clock = {
    timers, frames, hidden: false,
    timeline: { currentTime: 1000 },
    setTimeout: (callback, delay) => { const id = nextId++; timers.set(id, { callback, delay }); return id; },
    clearTimeout: id => { timers.delete(id); },
    requestAnimationFrame: callback => { const id = nextId++; frames.set(id, callback); return id; },
    cancelAnimationFrame: id => { frames.delete(id); },
    isHidden: () => clock.hidden,
    nextFrame() { clock.timeline.currentTime += 1000 / 60; },
    runFrame() {
      clock.nextFrame();
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback(clock.timeline.currentTime);
    },
    runTimers() {
      const due = [...timers.values()];
      timers.clear();
      for (const timer of due) timer.callback();
    },
    armed() { return timers.size + frames.size; },
  };
  return clock;
}

// ---- The gates on their own ----

assert.equal(previewDispatchAction({ laneBusy: true, gateArmed: true, postedThisFrame: true }), 'queue');
assert.equal(previewDispatchAction({ laneBusy: false, gateArmed: true, postedThisFrame: false }), 'keep');
assert.equal(previewDispatchAction({ laneBusy: false, gateArmed: false, postedThisFrame: false }), 'task');
assert.equal(previewDispatchAction({ laneBusy: false, gateArmed: false, postedThisFrame: true }), 'frame');

{
  const clock = fakeClock();
  const gates = createCoreReprocessGates(clock);
  const fired = [];
  const task = gates.armTask(() => fired.push('task'));
  assert.ok(task, 'an armed gate is truthy');
  assert.equal(clock.armed(), 0, 'a task gate arms no timer or frame');
  await Promise.resolve();
  assert.deepEqual(fired, ['task']);

  const frame = gates.armFrame(() => fired.push('frame'));
  assert.equal(clock.frames.size, 1);
  assert.equal([...clock.timers.values()][0].delay, CORE_FRAME_GATE_FALLBACK_MS, 'an occluded window cannot hold it past the fallback');
  clock.runFrame();
  assert.deepEqual(fired, ['task', 'frame']);
  assert.equal(clock.armed(), 0, 'the rAF cancels its fallback');

  gates.armFrame(() => fired.push('fallback'));
  clock.runTimers();
  assert.deepEqual(fired, ['task', 'frame', 'fallback']);
  assert.equal(clock.armed(), 0, 'the fallback cancels its rAF');

  clock.hidden = true;
  gates.armFrame(() => fired.push('hidden'));
  assert.equal(clock.frames.size, 0, 'a hidden document runs no rAF');
  assert.equal([...clock.timers.values()][0].delay, 0);
  clock.runTimers();
  assert.equal(fired.at(-1), 'hidden');
  clock.hidden = false;

  for (const arm of [
    () => gates.armTask(() => fired.push('cancelled')),
    () => gates.armFrame(() => fired.push('cancelled')),
    () => gates.armTimeout(() => fired.push('cancelled'), CORE_FULL_REPROCESS_DELAY_MS),
  ]) {
    const handle = arm();
    gates.cancel(handle);
    assert.equal(clock.armed(), 0, `${handle.kind} gate cancelled`);
    await Promise.resolve();
    clock.runFrame(); clock.runTimers();
  }
  assert.ok(!fired.includes('cancelled'), 'no cancelled gate fires');

  gates.markPosted();
  assert.equal(gates.postedThisFrame(), true);
  clock.nextFrame();
  assert.equal(gates.postedThisFrame(), false, 'the timeline marks a new frame');
}

{
  // Without document.timeline a counter bumped in the next rAF stands in.
  const clock = fakeClock();
  const gates = createCoreReprocessGates({ ...clock, timeline: null });
  gates.markPosted();
  assert.equal(gates.postedThisFrame(), true);
  clock.runFrame();
  assert.equal(gates.postedThisFrame(), false);
}

// ---- The real scheduler ----

function schedulerFixture({ repairs = false, large = false, gpu = null } = {}) {
  const clock = fakeClock();
  const base = { width: 400, height: 300, name: 'source' };
  const state = {
    conversionSourceImageData: base,
    conversionPreviewImageData: { width: 200, height: 150, name: 'preview' },
    processedImageData: { width: 200, height: 150 }, processedImageDataIsPreview: true,
    currentStep: 3, coreExposure: 0, repairStrokes: [], fullResolutionPending: false,
    dustRemoval: { enabled: repairs, processing: false },
  };
  let displayTarget = { width: 200, height: 150 };
  const log = [];
  const conversions = [];
  const commits = [];
  const busyAtApply = [];
  const carried = [];
  const applied = processed => {
    context.releaseCorePreviewRetained(processed);
    busyAtApply.push(context.coreReprocessBusy());
    log.push('apply');
  };
  const context = vm.createContext({
    // #249: no photo here takes a display form.
    ...displaySessionStubs(),
    // #254 stand-ins: the live dodge frame note, the dust tint, the overlays.
    noteLiveFrame: () => {}, adoptDustTint: () => {}, patchDustTint: () => {}, displayOverlaySize: () => null,
    syncBrushTools: () => {}, cancelDustBrush: () => {},
    brushFeedback: { drawing: false, end: () => {}, cancel: () => {}, sync: () => {} }, remapBrushStroke: () => {},
    liveDisplaySerial: 0,
    state, console: { error: () => {}, warn: () => {} },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    // No two-stage stand-in (#255).
    provisionalUnits: () => false,
    coreReprocessGates: createCoreReprocessGates(clock),
    previewDispatchAction, CORE_FULL_REPROCESS_DELAY_MS,
    CORE_RETAIN_PREVIEW_PLANE: true, CORE_PREVIEW_COMMIT_IDLE_MS: 150,
    corePreviewRetained: null, corePreviewCommit: null, corePreviewCommitWanted: false,
    corePreviewCommitTimer: null, corePreviewSettleWaiters: [],
    convertPreviewFrameInWorker: { commit: image => new Promise((resolve, reject) => {
      commits.push({ image, resolve, reject });
      log.push('commit');
    }) },
    buildPreviewSourceImageData: image => image,
    buildHistogramSourceImageData: image => ({ sampleOf: image }),
    installDisplayPreview: (full, preview) => { state.previewSourceImageData = preview; log.push('apply'); },
    webglState: { gl: null }, schedulePreviewUpdate: () => {},
    gpuPreviewScheduler: DISABLED_GPU_PREVIEW_SCHEDULER, gpuPreviewCanTake: () => false, gpuPreview: { status: 'none' },
    coreReprocessTimer: null, coreReprocessScheduled: null,
    coreReprocessToken: 0, coreReprocessGeneration: 0,
    _coreReprocessFullInFlight: false, _coreReprocessPreviewInFlight: false,
    _coreReprocessPending: null, _coreReprocessActive: 0,
    _coreReprocessIdle: null, _resolveCoreReprocessIdle: null,
    coreSliderCommitRecord: null, fullResolutionRenderTimer: null,
    backgroundGate: { bump() {} }, WORKER_ABORTED: 'WORKER_ABORTED',
    usesSilverCoreConversion: () => true,
    hasFrameRepairs: () => state.dustRemoval.enabled,
    // #237 routing: the 400x300 source stands in for a >16 MP frame when `large`.
    routeCoreConversion, keepsFullPlaneOnDowngrade, isLargeImage: () => large, isAiBrushEnabled: () => false,
    fullResolutionConversionAbort: null, dustDetectionTimer: null, WORKER_ABORTED: 'WORKER_ABORTED',
    FULL_RESOLUTION_IDLE_DELAY_MS: 2500, ensureAiBrushPlane: () => {},
    repairedPreviewShown: null, repairedPreviewMasks: null, repairedPreviewSourceFor: () => null, ensureRepairedPreview: () => {},
    scheduleFullResolutionRender: reason => log.push(`idle:${reason}`),
    getDisplayPreviewSize: () => ({ ...displayTarget }),
    resizeDisplayPreview: (image, size) => ({ ...size, name: 'resized' }),
    // #263: outside a reduced preview-tier session the preview is sized as before.
    previewTier: 'normal', previewTierKept: null, previewTierPrebuilt: null, reducedDisplayImages: new WeakSet(),
    convertFromCurrentSource: (settings, options) => new Promise((resolve, reject) => {
      // The request reads live state when it starts, as the real one does.
      const entry = { exposure: state.coreExposure, token: context.coreReprocessToken,
        full: !options.interactive, retain16: Boolean(options.retain16), busy: context.coreReprocessBusy(), resolve, reject };
      conversions.push(entry);
      log.push(`${entry.full ? 'full' : 'post'}:${entry.exposure}`);
    }),
    applyPreviewProcessedImageToState: applied,
    applyProcessedImageToState: applied,
    updatePreview: () => log.push('draw'),
    updateFull: () => log.push('draw'),
    scheduleFullUpdate: () => {},
    resetDustForCleanSource: () => {},
    scheduleDustDetection: () => log.push('dust'),
    // #234: a display-preview resize hands the replaced source to the tile.
    carryStudioThumbnailSource: previous => { if (previous) { log.push('carry'); carried.push(previous); } },
  });
  vm.runInContext([
    ...DISPLAY_SESSION_HELPERS,
    'coreReprocessBusy', 'whenCoreReprocessIdle', 'noteCoreReprocessSettled', 'runCoreReprocess',
    'rerenderWithCoreControls', 'postPendingPreviewEarly', 'hasSeparateConversionPreview',
    'cancelScheduledFullResolutionRender', 'scheduleCoreReprocess', 'takeScheduledCoreReprocess',
    'fireCoreReprocessGate', 'clearCoreReprocessTimer', 'flushScheduledCoreReprocess',
    'retainCorePreviewPlane', 'armCorePreviewCommitTimer', 'releaseCorePreviewRetained', 'requestCorePreviewCommit',
    'maybeCommitCorePreviewPlane', 'settleCorePreviewWaiters', 'settleCorePreviewPlane', 'histogramSourceFor',
    'retainingPreviewComing', 'corePreviewQueued', 'settleCoreInput',
    'currentConvertedPreviewSource', 'displayResizeOrigin', 'displayResizeReplaces', 'postGpuSettleFrame',
    'ensureConversionPreviewForDisplay',
    'routeCoreRequest', 'beginFullResolutionConversion', 'endFullResolutionConversion',
    'abortSupersededFullResolutionConversion',
  ].map(functionSource).join('\n'), context);
  if (gpu) {
    // #239: the real GPU scheduler; its draw is recorded instead of drawn. As
    // renderWebGL2 does, a draw that cannot apply draws the exact frame (step3).
    context.gpuPreviewCanTake = () => gpu.enabled;
    context.gpuPreviewScheduler = createGpuPreviewScheduler({
      armFrame: fire => context.coreReprocessGates.armFrame(fire),
      cancelFrame: handle => context.coreReprocessGates.cancel(handle),
      setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      draw: () => {
        log.push(`gpu:${state.coreExposure}`);
        context.gpuPreview.lastDraw = gpu.drawable ? 'apply' : 'step3';
        return gpu.drawable;
      },
      postExact: token => context.postGpuSettleFrame(token),
      onIdle: () => context.noteCoreReprocessSettled(),
      onAbandon: () => log.push('abandon'),
    });
  }
  const request = (exposure, options = { full: false }) => {
    if (exposure !== undefined) state.coreExposure = exposure;
    context.scheduleCoreReprocess(options);
  };
  const result = () => ({ width: 200, height: 150 });
  const retainedResult = () => ({ width: 200, height: 150, __retained16: true, __histogramSample: { sample: true } });
  return { context, state, clock, log, conversions, commits, busyAtApply, carried, request, result, retainedResult,
    setTarget: size => { displayTarget = size; } };
}

{
  // An idle lane posts in the same task: no timeout, no rAF, and state the
  // caller writes after scheduling is still part of the request.
  const f = schedulerFixture();
  f.request(10);
  f.state.coreExposure = 42;
  assert.equal(f.conversions.length, 0, 'the request leaves at the end of the task');
  assert.equal(f.clock.armed(), 0, 'no timeout or rAF is armed for an idle lane');
  assert.ok(f.context.coreReprocessTimer, 'the held request counts as armed');
  await Promise.resolve();
  assert.equal(f.conversions.length, 1, 'posted before the task yields to the event loop');
  assert.equal(f.conversions[0].exposure, 42, 'late same-task state is included');
  assert.equal(f.context.coreReprocessTimer, null);
  f.conversions[0].resolve(f.result());
  await settle();
  assert.equal(f.context.coreReprocessBusy(), false);
}

{
  // #293: conversion is faster than a spatial CPU display recipe. Keep one
  // conversion ahead, without replacing the source of every pending picture.
  const f = schedulerFixture();
  const passes = [], frames = [];
  let shown = { width: 512, height: 256, value: 0 };
  const renderer = createCpuPreviewRenderer({ workers: {
    isWorkerAvailable: () => true,
    workerApplyPreviewAdjustments: source => new Promise(resolve => passes.push({ source, resolve }))
  } });
  f.context.cpuPreviewRenderer = renderer;
  f.context.applyPreviewProcessedImageToState = image => {
    shown = image;
    f.log.push(`apply:${image.value}`);
  };
  const draw = () => {
    const source = shown;
    renderer.request({ source, settings: {}, current: () => shown === source,
      present: () => frames.push(source.value), fallback: () => assert.fail('no fallback expected') });
  };
  f.context.updatePreview = draw;
  draw();
  f.request(1);
  await settle();
  f.conversions[0].resolve({ width: 512, height: 256, value: 1 });
  await settle();
  f.request(2);
  await settle();
  assert.equal(shown.value, 0, 'completed conversion keeps the source until its display pass lands');
  assert.equal(f.context.coreReprocessBusy(), true, 'export/switch barriers still see the pending conversion');
  assert.equal(f.conversions.length, 1, 'input coalesces while display is behind');
  passes[0].resolve({});
  await settle();
  assert.deepEqual(frames, [0]);
  assert.equal(shown.value, 1);
  assert.equal(passes.length, 2);
  assert.equal(f.conversions.length, 2, 'next conversion overlaps the new CPU adjustment pass');
  f.conversions[1].resolve({ width: 512, height: 256, value: 2 });
  await settle();
  assert.equal(shown.value, 1);
  passes[1].resolve({});
  await settle();
  assert.deepEqual(frames, [0, 1], 'continuous source changes retain intermediate pictures');
  assert.equal(shown.value, 2);
  passes[2].resolve({});
  await settle();
  assert.deepEqual(frames, [0, 1, 2]);
  assert.equal(renderer.diagnostics.discarded, 0);
}

{
  // A photo switch during the wait invalidates the conversion on resumption.
  const f = schedulerFixture();
  let release;
  f.context.cpuPreviewRenderer = { whenIdle: () => new Promise(resolve => { release = resolve; }) };
  f.request(1);
  await settle();
  f.conversions[0].resolve(f.result());
  await settle();
  f.context.coreReprocessGeneration++;
  release();
  await settle();
  assert.equal(f.log.includes('apply'), false);
  assert.equal(f.context.coreReprocessBusy(), false);
}

{
  // #234: a display-preview resize keeps the active tile only while no
  // settings request merges into it, at the end-of-task gate and in the
  // busy lane's newest-wins slot alike.
  const f = schedulerFixture();
  f.request(undefined, { full: false, displayOnly: true });
  await Promise.resolve();
  f.conversions[0].resolve(f.result());
  await settle();
  assert.deepEqual(f.log, ['post:0', 'apply', 'carry', 'draw'], 'a lone resize carries the tile source');
  f.log.length = 0;
  f.clock.nextFrame();
  f.request(undefined, { full: false, displayOnly: true });
  const scheduledResize = f.context.coreReprocessScheduled;
  f.request(undefined, { full: false, displayOnly: true });
  assert.ok(f.context.coreReprocessScheduled === scheduledResize, 'an already scheduled resize keeps its carry origin');
  f.request(5);
  await Promise.resolve();
  f.conversions[1].resolve(f.result());
  await settle();
  assert.deepEqual(f.log, ['post:5', 'apply', 'draw'], 'a settings request merged at the gate rebuilds the tile');
  f.log.length = 0;
  f.clock.nextFrame();
  f.request(6);
  await Promise.resolve();
  f.clock.nextFrame();
  f.request(undefined, { full: false, displayOnly: true });
  assert.equal(f.context._coreReprocessPending.displayResize, true);
  f.request(7);
  assert.equal(f.context._coreReprocessPending.displayResize, false, 'a settings request merged in the slot clears it');
  f.conversions[2].resolve(f.result());
  await settle();
  f.conversions[3].resolve(f.result());
  await settle();
  assert.ok(!f.log.includes('carry'));
  assert.equal(f.context.coreReprocessBusy(), false);
}

{
  // A display-only request keeps the current full plane and carries the tile
  // sampled from it, without marking that plane stale.
  const f = schedulerFixture();
  const full = { width: 400, height: 300, name: 'full' };
  const preview = { width: 200, height: 150, name: 'shown preview' };
  Object.assign(f.state, { processedImageData: full, processedImageDataIsPreview: false, previewSourceImageData: preview });
  f.request(undefined, { full: false, displayOnly: true });
  assert.equal(f.context.currentConvertedPreviewSource(), full);
  await Promise.resolve();
  f.conversions[0].resolve(f.result());
  await settle();
  assert.deepEqual(f.carried, [full], 'the tile carries what it was sampled from');

  // Another result applied between the request and the resize result may carry
  // other settings: the tile is rebuilt instead.
  f.log.length = 0;
  f.carried.length = 0;
  f.context.applyPreviewProcessedImageToState = processed => { f.state.previewSourceImageData = processed; f.log.push('apply'); };
  f.clock.nextFrame();
  f.request(5);
  await Promise.resolve();
  f.request(undefined, { full: false, displayOnly: true });
  assert.equal(f.context._coreReprocessPending.displayResize, true);
  f.conversions[1].resolve(f.result());
  await settle();
  f.conversions[2].resolve(f.result());
  await settle();
  assert.deepEqual(f.carried, [], 'nothing is carried across another applied result');
  assert.equal(f.context.coreReprocessBusy(), false);
}

for (const earlyPost of [false, true]) {
  // A busy lane queues newest-wins; exactly one follow-up carries the newest
  // token. It leaves (5) before the finished frame is applied. A resize while
  // the frame converts no longer holds it back: nothing is resampled in the
  // input path (#248 part 2), the settle hook moves the display target later.
  const f = schedulerFixture();
  f.request(0);
  await Promise.resolve();
  for (const exposure of [10, 20, 30]) {
    f.clock.nextFrame();
    f.request(exposure);
    assert.equal(f.clock.armed(), 0, 'a busy lane arms no timer or rAF');
    assert.equal(f.context.coreReprocessTimer, null);
  }
  assert.equal(f.conversions.length, 1);
  assert.equal(f.context._coreReprocessPending.token, f.context.coreReprocessToken, 'the newest request wins the slot');
  // A resize while the frame converts.
  if (!earlyPost) f.setTarget({ width: 300, height: 225 });
  const previewBefore = f.state.conversionPreviewImageData;
  f.conversions[0].resolve(f.result());
  await settle();
  assert.equal(f.conversions.length, 2, 'exactly one follow-up post');
  assert.equal(f.conversions[1].exposure, 30);
  assert.equal(f.conversions[1].token, f.context.coreReprocessToken);
  assert.deepEqual(f.log, ['post:0', 'post:30', 'apply', 'draw']);
  assert.equal(f.state.conversionPreviewImageData, previewBefore, 'the tick converts the existing display preview');
  assert.ok(f.conversions[1].busy && f.busyAtApply.every(Boolean), 'coreReprocessBusy() never reads false across the handoff');
  assert.equal(f.context.coreReprocessBusy(), true, 'the older finally leaves the newer flight in flight');
  assert.ok(f.context._coreReprocessPreviewInFlight);
  f.clock.nextFrame();
  f.request(40);
  assert.equal(f.context._coreReprocessPending?.token, f.context.coreReprocessToken, 'the newer flight still blocks the lane');
  f.conversions[1].resolve(f.result());
  await settle();
  assert.equal(f.conversions.length, 3);
  f.conversions[2].resolve(f.result());
  await settle();
  assert.equal(f.context.coreReprocessBusy(), false);
  assert.equal(f.context._coreReprocessActive, 0);
}

{
  // Full requests keep their 70 ms timer, and a queued full request never
  // posts early: the background full render (same token) waits for finally.
  const f = schedulerFixture();
  f.request(0, { full: true });
  assert.equal([...f.clock.timers.values()][0].delay, CORE_FULL_REPROCESS_DELAY_MS, 'full requests keep their 70 ms timer');
  f.request(0);
  assert.equal(f.clock.timers.size, 0, 'a preview replaces a queued full request');
  await Promise.resolve();
  f.state.coreExposure = 5;
  void f.context.rerenderWithCoreControls({ full: true, token: f.context.coreReprocessToken });
  assert.equal(f.context._coreReprocessPending?.full, true, 'blocked behind the preview');
  f.conversions[0].resolve(f.result());
  await settle();
  assert.deepEqual(f.log, ['post:0', 'apply', 'draw', 'full:5'], 'the full request leaves from finally');
  f.conversions[1].resolve(f.result());
  await settle();
  assert.equal(f.context.coreReprocessBusy(), false);
}

{
  // At most one post per frame: a second request in the same frame waits for
  // the next one (or a 0 ms timeout while hidden) and takes the newest state.
  const f = schedulerFixture();
  f.request(1);
  await Promise.resolve();
  f.conversions[0].resolve(f.result());
  await settle();
  f.request(2);
  await settle();
  assert.equal(f.conversions.length, 1, 'no second post in the same frame');
  assert.equal(f.clock.frames.size, 1, 'the request waits for the next frame');
  f.request(3);
  assert.equal(f.clock.frames.size, 1, 'the armed gate takes the newer request');
  f.clock.runFrame();
  assert.equal(f.conversions.length, 2);
  assert.equal(f.conversions[1].exposure, 3);
  assert.equal(f.clock.armed(), 0, 'the fallback timeout is cancelled');
  f.conversions[1].resolve(f.result());
  await settle();

  f.clock.hidden = true;
  f.request(4);
  assert.equal(f.clock.frames.size, 0);
  assert.equal([...f.clock.timers.values()][0]?.delay, 0, 'hidden: setTimeout(0) instead of rAF');
  f.clock.runTimers();
  assert.equal(f.conversions.at(-1).exposure, 4);
  f.conversions.at(-1).resolve(f.result());
  await settle();

  f.clock.hidden = false;
  f.clock.nextFrame();
  f.request(5);
  await Promise.resolve();
  assert.equal(f.conversions.at(-1).exposure, 5, 'a new frame posts in the same task again');
  f.conversions.at(-1).resolve(f.result());
  await settle();
}

{
  // flushScheduledCoreReprocess drains a gated request at once;
  // clearCoreReprocessTimer cancels every kind of gate.
  const f = schedulerFixture();
  f.request(1);
  await Promise.resolve();
  f.conversions[0].resolve(f.result());
  await settle();
  f.request(2);
  assert.equal(f.clock.frames.size, 1);
  let flushed = false;
  const flush = f.context.flushScheduledCoreReprocess().then(() => { flushed = true; });
  assert.equal(f.conversions.length, 2, 'the export barrier posts the gated request');
  assert.equal(f.clock.armed(), 0);
  await settle();
  assert.equal(flushed, false, 'and waits for it');
  f.conversions[1].resolve(f.result());
  await flush;

  f.clock.nextFrame();
  f.request(3);
  f.context.clearCoreReprocessTimer();
  f.clock.nextFrame();
  f.request(4, { full: true });
  assert.equal(f.clock.timers.size, 1);
  f.context.clearCoreReprocessTimer();
  assert.equal(f.clock.timers.size, 0, 'full timeout cancelled');
  f.request(5);
  f.context.clearCoreReprocessTimer();
  assert.equal(f.clock.armed(), 0, 'rAF gate and its fallback cancelled');
  await settle();
  f.clock.runFrame(); f.clock.runTimers();
  assert.equal(f.conversions.length, 2, 'no cancelled gate posts');
  assert.equal(f.context.coreReprocessTimer, null);
}

{
  // Stale replies stay rejected: another source, another generation, or a
  // superseded token with nothing newer queued.
  for (const change of ['source', 'generation', 'token']) {
    const f = schedulerFixture();
    f.request(1);
    await Promise.resolve();
    if (change === 'source') f.state.conversionSourceImageData = { width: 400, height: 300 };
    if (change === 'generation') f.context.coreReprocessGeneration += 1;
    if (change === 'token') f.context.coreReprocessToken += 1;
    f.conversions[0].resolve(f.result());
    await settle();
    assert.deepEqual(f.log, ['post:1'], `a reply for a stale ${change} is not applied`);
    assert.equal(f.context.coreReprocessBusy(), false);
  }
}

{
  // The photo-session settled check sees a held request as unsettled.
  const f = schedulerFixture();
  const stored = [];
  const item = { file: 'file' };
  Object.assign(f.state, { loadedFile: 'file', loadedBaseImageData: {}, rawDecodePending: false, previewSourceImageData: null });
  Object.assign(f.context, {
    processNegativeInFlight: null, dustDetectionTimer: null, pendingBrushRepairs: 0, dustDrawing: false,
    undoStack: [], redoStack: [], photoSettingsKey: () => 'key', captureSnapshot: () => ({ refs: {} }),
    photoSessions: { put: (key, entry) => { stored.push(entry); return true; } },
    photoPreviews: { put: () => true }, createAdjustedPhotoPreview: () => ({}),
    currentConvertedPreviewSource: () => null,
    buildAdjustmentSettings: () => ({ curves: { r: new Uint8Array(256), g: new Uint8Array(256), b: new Uint8Array(256) } }),
    samplePhotoPreviewSource: () => ({}), adjustPhotoPreviewSample: () => ({}), schedulePostPaintTask: () => {},
    hiddenJobs: { safeMode: false }, geometryDiagnostics: { coldSessions: false }, dustAiRefresh: { rects: [] },
    finishColdDustJobs() {},
  });
  vm.runInContext([...DISPLAY_SESSION_HELPERS, 'rememberPhotoSession', 'displayIsReduced'].map(functionSource).join('\n'), f.context);
  f.request(1);
  f.context.rememberPhotoSession(item);
  assert.equal(stored.at(-1).snapshot, null, 'a request held to the end of the task is unsettled');
  await Promise.resolve();
  f.conversions[0].resolve(f.result());
  await settle();
  f.request(2);
  assert.equal(f.clock.frames.size, 1);
  f.context.rememberPhotoSession(item);
  assert.equal(stored.at(-1).snapshot, null, 'a request held for the next frame is unsettled');
  f.clock.runFrame();
  f.conversions[1].resolve(f.result());
  await settle();
  f.context.rememberPhotoSession(item);
  assert.ok(stored.at(-1).snapshot, 'settled once the frame is drawn');
}

// ---- (6) The 16-bit plane of a dragged frame stays in the worker until committed ----

{
  // A retained frame keeps the reprocess chain busy until its plane is back.
  const f = schedulerFixture();
  f.request(1);
  await Promise.resolve();
  assert.equal(f.conversions[0].retain16, true, 'a separate display preview may keep its plane in the worker');
  const frame = f.retainedResult();
  f.conversions[0].resolve(frame);
  await settle();
  assert.equal(f.context.corePreviewRetained?.processed, frame);
  assert.equal(f.context.coreReprocessBusy(), true, 'busy until the plane is committed');
  assert.equal(f.commits.length, 0, 'nothing is committed while the drag may continue');
  f.context.requestCorePreviewCommit();
  assert.equal(f.commits.length, 1);
  assert.equal(f.commits[0].image, frame);
  assert.equal(f.context.coreReprocessBusy(), true, 'still busy while the commit is in flight');
  const plane = new Uint16Array(200 * 150 * 4);
  f.commits[0].resolve(plane);
  await settle();
  assert.equal(frame.__image16.data, plane, 'the plane attaches to the frame on screen');
  assert.equal(frame.__retained16, undefined);
  assert.equal(f.context.coreReprocessBusy(), false);
  assert.equal(f.context.corePreviewRetained, null);
}

{
  // A commit never overtakes a request already posted to the worker (which
  // reuses the plane); it goes to the frame that request produces.
  const f = schedulerFixture();
  f.request(1);
  await Promise.resolve();
  const first = f.retainedResult();
  f.conversions[0].resolve(first);
  await settle();
  f.clock.nextFrame();
  f.request(2);
  await Promise.resolve();
  assert.equal(f.conversions.length, 2);
  f.context.requestCorePreviewCommit();
  assert.equal(f.commits.length, 0, 'no commit while a request is in the worker');
  const second = f.retainedResult();
  f.conversions[1].resolve(second);
  await settle();
  assert.equal(f.commits.length, 1);
  assert.equal(f.commits[0].image, second, 'the frame on screen is committed once the lane drains');
  f.commits[0].resolve(new Uint16Array(4));
  await settle();
  assert.equal(f.context.coreReprocessBusy(), false);
}

{
  // About 150 ms without a new frame settles the drag, unless one is queued.
  const f = schedulerFixture();
  f.request(1);
  await Promise.resolve();
  f.conversions[0].resolve(f.retainedResult());
  await settle();
  const idle = [...f.clock.timers.values()].find(timer => timer.delay === 150);
  assert.ok(idle, 'an idle commit timer is armed');
  f.clock.nextFrame();
  f.request(2);
  f.clock.runTimers();
  assert.equal(f.commits.length, 0, 'a newer request postpones the idle commit');
  assert.ok([...f.clock.timers.values()].some(timer => timer.delay === 150), 'and the wait starts over');
  await Promise.resolve();
  f.conversions[1].resolve(f.retainedResult());
  await settle();
  f.clock.runTimers();
  assert.equal(f.commits.length, 1, 'the idle commit follows the last frame');
  f.commits[0].resolve(new Uint16Array(4));
  await settle();
  assert.equal(f.context.coreReprocessBusy(), false);
}

{
  // A plane that is gone (reused, or the worker restarted) is recovered by
  // converting the frame on screen again, this time with its plane.
  const f = schedulerFixture();
  f.request(1);
  await Promise.resolve();
  f.conversions[0].resolve(f.retainedResult());
  await settle();
  f.context.requestCorePreviewCommit();
  f.commits[0].resolve(null);
  await settle();
  assert.equal(f.conversions.length, 2);
  assert.equal(f.conversions[1].retain16, false, 'the recovery conversion transfers its plane');
  assert.equal(f.context.coreReprocessBusy(), true, 'never idle between the lost plane and its replacement');
  f.conversions[1].resolve(f.result());
  await settle();
  assert.equal(f.context.coreReprocessBusy(), false);
}

{
  // The export barrier and a photo switch force the commit.
  const f = schedulerFixture();
  f.request(1);
  await Promise.resolve();
  f.conversions[0].resolve(f.retainedResult());
  await settle();
  let flushed = false;
  const flush = f.context.flushScheduledCoreReprocess().then(() => { flushed = true; });
  await settle();
  assert.equal(f.commits.length, 1, 'the export barrier commits the plane');
  assert.equal(flushed, false);
  f.commits[0].resolve(new Uint16Array(4));
  await flush;

  f.clock.nextFrame();
  f.request(2);
  await Promise.resolve();
  f.conversions[1].resolve(f.retainedResult());
  await settle();
  let settledPlane = false;
  const settling = f.context.settleCorePreviewPlane().then(() => { settledPlane = true; });
  assert.equal(f.commits.length, 2);
  await settle();
  assert.equal(settledPlane, false);
  f.commits[1].resolve(new Uint16Array(4));
  await settling;
  assert.equal(f.context.coreReprocessBusy(), false);
}

{
  // A photo switch waits for the plane before the photo being left is
  // remembered, then starts over.
  const f = schedulerFixture();
  f.request(1);
  await Promise.resolve();
  f.conversions[0].resolve(f.retainedResult());
  await settle();
  const leaving = { file: 'a' }, target = { file: 'b' };
  Object.assign(f.state, { fileQueue: [leaving, target], currentFileIndex: 0, loadedFile: 'a' });
  let exitedCrop = 0;
  Object.assign(f.context, { studioAutoFrameRunning: false, singleExportActive: false,
    isDesktopBatchExportLocked: () => false, exitCropMode: () => { exitedCrop++; }, parkedPhoto: null });
  f.state.cropping = true;
  vm.runInContext(functionSource('switchToFile'), f.context);
  let switched = false;
  const switching = f.context.switchToFile(1).then(() => { switched = true; });
  await settle();
  assert.equal(f.commits.length, 1, 'the switch commits the plane first');
  assert.equal(exitedCrop, 0, 'and touches nothing before it is back');
  assert.equal(switched, false);
  // Settle the test here: the restarted switch finds the photo already open.
  f.state.currentFileIndex = 1; f.state.loadedFile = 'b';
  f.commits[0].resolve(new Uint16Array(4));
  await switching;
  assert.equal(f.context.coreReprocessBusy(), false);
}

{
  // A snapshot of the frame on screen asks for its plane; the plane lands on
  // the very object the snapshot holds.
  const f = schedulerFixture();
  f.request(1);
  await Promise.resolve();
  const frame = f.retainedResult();
  f.conversions[0].resolve(frame);
  await settle();
  Object.assign(f.state, {
    processedImageData: frame, semanticMap: null, rollFrame: null, filmBase: null, cropRegion: null,
    curves: { r: null, g: null, b: null }, curvePoints: { r: [], g: [], b: [] },
    dustRemoval: { ...f.state.dustRemoval, mask: null, inpaintedImageData: null, cleanSource: null, _state: null },
  });
  Object.assign(f.state, { sprocketEdge: null, lensCorrection: null, filmEdge: null, learnedDefaults: null,
    localExposure: null, look: null, expiredAnalysis: null, frameMetadata: null, autoFrame: { lastDiagnostics: null } });
  Object.assign(f.context, editorStubs(), { SNAPSHOT_SCALAR_KEYS: ['coreExposure'], SNAPSHOT_REF_KEYS: ['processedImageData'],
    structuredClone, createSprocketEdgeSettings: () => null, sanitizeFrameMetadata: () => null,
    captureSnapshotWithPendingDisplay: () => {}, dustStateSettled: () => false, cropDetection: null });
  vm.runInContext(functionSource('captureSnapshot'), f.context);
  const snapshot = f.context.captureSnapshot('coreExposure');
  assert.equal(f.commits.length, 1, 'taking a snapshot commits the plane');
  const plane = new Uint16Array(4);
  f.commits[0].resolve(plane);
  await settle();
  assert.equal(snapshot.refs.processedImageData.__image16.data, plane);
}

{
  // Frames where the preview is the source keep their plane; a frame on
  // screen that is replaced by another releases the retained one.
  const f = schedulerFixture();
  f.state.conversionPreviewImageData = f.state.conversionSourceImageData;
  f.setTarget({ width: 400, height: 300 });
  f.request(1);
  await Promise.resolve();
  assert.equal(f.conversions[0].retain16, false, 'the plane that feeds the 16-bit export always travels');
  f.conversions[0].resolve({ width: 400, height: 300 });
  await settle();

  const g = schedulerFixture();
  g.request(1);
  await Promise.resolve();
  g.conversions[0].resolve(g.retainedResult());
  await settle();
  void g.context.rerenderWithCoreControls({ full: true });
  await Promise.resolve();
  g.conversions[1].resolve({ width: 400, height: 300 });
  await settle();
  assert.equal(g.context.corePreviewRetained, null, 'a full-resolution frame on screen supersedes the retained one');
  assert.equal(g.context.coreReprocessBusy(), false);
  assert.equal(g.commits.length, 0);

  g.state.previewSourceImageData = { width: 1 };
  const frame = g.retainedResult();
  assert.deepEqual(g.context.histogramSourceFor(frame), { sampleOf: g.state.previewSourceImageData }, 'a resampled display source builds its own sample');
  g.state.previewSourceImageData = frame;
  assert.equal(g.context.histogramSourceFor(frame), frame.__histogramSample, 'the worker sample stands in for the plane');
}

// ---- One conversion per slider commit ----

function sliderFixture(options) {
  const f = schedulerFixture(options);
  const listeners = new Map();
  const element = (id, value) => ({
    id, value, min: '-100', max: '100', step: '1', defaultValue: '0', dataset: {}, getAttribute: () => null,
    addEventListener: (type, listener) => listeners.set(`${id}:${type}`, listener),
  });
  const slider = element('coreExposure', '0');
  const box = element('coreExposureValue', '0');
  Object.assign(f.context, {
    document: { getElementById: id => ({ coreExposure: slider, coreExposureValue: box })[id] || null },
    numericEdit, DOUBLE_PRESS_MS: 400, performance, getLocalizedText: (_key, fallback) => fallback, noteManualEdit: () => {}, sliderBindings: [], sliderBindingMap: new Map(),
    markCurrentFileDirty: () => {}, schedulePreviewUpdate: () => {}, scheduleFullUpdate: () => {},
    captureSnapshot: () => ({}), commitUndoSnapshot: () => {}, updateUndoRedoButtons: () => {},
    pushUndo: () => {}, updateEnlargerUI: () => {},
  });
  vm.runInContext([...DISPLAY_SESSION_HELPERS, 'getStepDecimals', 'normalizeSliderValue', 'formatSliderValue', 'setupSlider',
    'syncSliderFromState', 'coreReprocessHandlersFor'].map(functionSource).join('\n'), f.context);
  vm.runInContext(`setupSlider('coreExposure', 'coreExposure', coreReprocessHandlersFor('coreExposure'))`, f.context);
  const fire = (target, type) => listeners.get(`${target.id}:${type}`)({ key: 'Enter', preventDefault() {} });
  // A trusted drag: one input per frame, each frame answered before the next.
  const drag = async (values) => {
    for (const value of values) {
      f.clock.nextFrame();
      slider.value = String(value);
      fire(slider, 'input');
      await Promise.resolve();
      await settle();
      f.conversions.at(-1)?.resolve(f.result());
      await settle();
    }
  };
  return { ...f, slider, box, fire, drag };
}

{
  const f = sliderFixture();
  await f.drag([10, 20, 30]);
  assert.equal(f.conversions.length, 3);
  const token = f.context.coreReprocessToken;
  f.fire(f.slider, 'change');
  await settle();
  assert.equal(f.conversions.length, 3, 'releasing the slider adds no conversion');
  assert.equal(f.context.coreReprocessToken, token, 'and does not mark the shown frame superseded');

  f.box.value = '30';
  f.fire(f.box, 'keydown');
  f.fire(f.box, 'blur');
  await settle();
  assert.equal(f.conversions.length, 3, 'Enter and blur with an unchanged value add none');

  f.clock.nextFrame();
  f.box.value = '45';
  f.fire(f.box, 'blur');
  await Promise.resolve();
  await settle();
  assert.equal(f.conversions.length, 4, 'a value-box commit with a new value adds exactly one');
  assert.equal(f.conversions[3].exposure, 45);
  f.conversions[3].resolve(f.result());
  await settle();

  f.clock.nextFrame();
  f.box.value = '50';
  f.fire(f.box, 'input');
  f.fire(f.box, 'keydown');
  await Promise.resolve();
  await settle();
  assert.equal(f.conversions.length, 5, 'typing then Enter converts the typed value once');
  f.conversions[4].resolve(f.result());
  await settle();
}

{
  // A failed frame is retried on release.
  const f = sliderFixture();
  f.clock.nextFrame();
  f.slider.value = '12';
  f.fire(f.slider, 'input');
  await Promise.resolve();
  f.conversions[0].reject(new Error('worker failed'));
  await settle();
  f.clock.nextFrame();
  f.fire(f.slider, 'change');
  await Promise.resolve();
  await settle();
  assert.equal(f.conversions.length, 2, 'the release retries the failed value');
  assert.equal(f.conversions[1].exposure, 12);
  f.conversions[1].resolve(f.result());
  await settle();
}

{
  // #237: with repairs on, a frame with a separate display preview converts
  // the preview on every tick; the exact conversion, detection and inpainting
  // wait for the idle pass. A release that lands while the final value
  // converts adds no conversion.
  const f = sliderFixture({ repairs: true });
  f.clock.nextFrame();
  f.slider.value = '25';
  f.fire(f.slider, 'input');
  await Promise.resolve();
  assert.equal(f.conversions.length, 1);
  assert.equal(f.conversions[0].full, false, 'the tick converts the display preview');
  f.fire(f.slider, 'change');
  await Promise.resolve();
  await settle();
  assert.equal(f.conversions.length, 1, 'no second conversion of the same value');
  f.conversions[0].resolve(f.result());
  await settle();
  assert.deepEqual(f.log.filter(entry => entry === 'dust'), [], 'no dust detection while input may continue');
  assert.deepEqual(f.log.filter(entry => entry.startsWith('idle:')), ['idle:repair-idle'], 'the idle repair pass is armed');
  assert.equal(f.context.coreReprocessBusy(), false);
}

{
  // Without a separate display preview the frame is display-sized: repairs
  // still convert it in full, and exactly one dust detection follows.
  const f = sliderFixture({ repairs: true });
  f.state.conversionPreviewImageData = f.state.conversionSourceImageData;
  f.setTarget({ width: 400, height: 300 });
  f.clock.nextFrame();
  f.slider.value = '25';
  f.fire(f.slider, 'input');
  await Promise.resolve();
  assert.equal(f.conversions[0].full, true);
  f.fire(f.slider, 'change');
  await Promise.resolve();
  await settle();
  assert.equal(f.conversions.length, 1);
  f.conversions[0].resolve({ width: 400, height: 300 });
  await settle();
  assert.deepEqual(f.log.filter(entry => entry === 'dust'), ['dust'], 'exactly one dust detection follows');
  assert.equal(f.context.coreReprocessBusy(), false);
}

// ---- #237 above 16 MP: a `full` request converts the display preview ----

for (const repairs of [false, true]) {
  // A full request through the scheduler (a select commit) on a frame over
  // 16 MP with a separate display preview converts that preview after its
  // 70 ms settle, and leaves export an exact render to do. Repairs arm the
  // idle repair pass; without them nothing more runs until an export.
  const f = schedulerFixture({ large: true, repairs });
  f.request(5, { full: true });
  assert.equal(f.conversions.length, 0, 'a full request settles for 70 ms first');
  f.clock.runTimers();
  await Promise.resolve();
  assert.deepEqual(f.conversions.map(entry => [entry.full, entry.exposure]), [[false, 5]], 'the display preview converts');
  f.conversions[0].resolve(f.result());
  await settle();
  assert.equal(f.state.fullResolutionPending, true, 'export owes the exact render');
  assert.deepEqual(f.log.filter(entry => entry.startsWith('idle:')), repairs ? ['idle:repair-idle'] : []);
  assert.deepEqual(f.log.filter(entry => entry === 'dust'), [], 'no detection before the exact pass');
  assert.equal(f.context.coreReprocessBusy(), false);
}

for (const large of [false, true]) {
  // An exact render in flight and a settings change (the caller moves the
  // token, as Undo and Reset All do): above 16 MP the `full` request converts
  // the display preview at once, beside the exact render; 16 MP or less it
  // queues behind it. Either way the exact reply of the superseded settings
  // is never applied, and the export barrier waits for both lanes.
  const f = schedulerFixture({ large });
  f.state.coreExposure = 20;
  const exact = f.context.rerenderWithCoreControls({ full: true, exact: true, token: f.context.coreReprocessToken });
  await Promise.resolve();
  assert.deepEqual(f.conversions.map(entry => [entry.full, entry.exposure]), [[true, 20]]);
  f.context.coreReprocessToken += 1;
  f.state.coreExposure = 0;
  const reset = f.context.rerenderWithCoreControls({ full: true });
  await Promise.resolve();
  assert.equal(f.conversions.length, large ? 2 : 1, large ? 'the preview converts beside the exact render' : 'the full request queues behind it');
  let exported = false;
  const barrier = f.context.flushScheduledCoreReprocess().then(() => { exported = true; });
  if (large) {
    assert.equal(f.conversions[1].full, false);
    f.conversions[1].resolve(f.result());
    assert.equal(await reset, true);
  } else {
    assert.equal(await reset, false);
  }
  await settle();
  assert.equal(exported, false, 'export waits for the exact render too');
  const applied = f.log.filter(entry => entry === 'apply').length;
  f.conversions[0].resolve({ width: 400, height: 300 });
  assert.equal(await exact, false, 'the exact reply of the superseded settings is not applied');
  await settle();
  assert.equal(f.log.filter(entry => entry === 'apply').length, applied);
  if (!large) {
    assert.deepEqual(f.conversions.slice(1).map(entry => [entry.full, entry.exposure]), [[true, 0]], 'the queued request runs after it');
    f.conversions[1].resolve({ width: 400, height: 300 });
  }
  await barrier;
  assert.equal(exported, true);
  if (large) assert.equal(f.state.fullResolutionPending, true, 'export still owes the new settings an exact render');
  assert.equal(f.context.coreReprocessBusy(), false);
}

// ---- #239: GPU frames between exact frames ----

{
  // A GPU drag converts nothing while it moves; the GPU frames reach no state; the
  // exact frame of the newest value settles it 150 ms after the last input.
  const gpu = { enabled: true, drawable: true };
  const f = schedulerFixture({ gpu });
  const shown = f.state.processedImageData;
  for (const exposure of [10, 20, 30]) {
    f.clock.nextFrame();
    f.request(exposure);
    f.request(exposure + 1);
    f.clock.runFrame();
  }
  await settle();
  assert.equal(f.conversions.length, 0, 'no conversion during the drag');
  assert.deepEqual(f.log, ['gpu:11', 'gpu:21', 'gpu:31'], 'one draw per frame, the newest value');
  assert.equal(f.state.processedImageData, shown, 'GPU frames never reach processedImageData');
  assert.equal(f.context.coreReprocessBusy(), true, 'a GPU frame ahead of its exact frame is busy');
  const settleTimer = [...f.clock.timers.values()].filter(timer => timer.delay === GPU_SETTLE_IDLE_MS);
  assert.equal(settleTimer.length, 1, 'one settle timer');
  settleTimer[0].callback();
  await settle();
  assert.equal(f.conversions.length, 1, 'the settle converts once');
  assert.equal(f.conversions[0].exposure, 31);
  assert.equal(f.conversions[0].token, f.context.coreReprocessToken, 'with the newest token');
  f.conversions[0].resolve(f.result());
  await settle();
  assert.deepEqual(f.log.slice(-2), ['apply', 'draw'], 'the exact frame is applied as today');
  assert.equal(f.context.coreReprocessBusy(), false);
  assert.equal(f.context.gpuPreviewScheduler.isAhead(), false);
}

{
  // An exact frame older than the GPU frame on screen is dropped; the export
  // barrier settles at once and waits for the exact frame; a photo-session capture
  // meanwhile stores no snapshot.
  const gpu = { enabled: true, drawable: true };
  const f = schedulerFixture({ gpu });
  const stored = [];
  const item = { file: 'file' };
  Object.assign(f.state, { loadedFile: 'file', loadedBaseImageData: {}, rawDecodePending: false, previewSourceImageData: null });
  Object.assign(f.context, {
    processNegativeInFlight: null, dustDetectionTimer: null, pendingBrushRepairs: 0, dustDrawing: false,
    undoStack: [], redoStack: [], photoSettingsKey: () => 'key', captureSnapshot: () => ({ refs: {} }),
    photoSessions: { put: (key, entry) => { stored.push(entry); return true; } },
    photoPreviews: { put: () => true }, currentConvertedPreviewSource: () => null,
    buildAdjustmentSettings: () => ({ curves: { r: new Uint8Array(256), g: new Uint8Array(256), b: new Uint8Array(256) } }),
    samplePhotoPreviewSource: () => ({}), adjustPhotoPreviewSample: () => ({}), schedulePostPaintTask: () => {},
    hiddenJobs: { safeMode: false }, geometryDiagnostics: { coldSessions: false }, dustAiRefresh: { rects: [] },
    finishColdDustJobs() {},
  });
  vm.runInContext([...DISPLAY_SESSION_HELPERS, 'rememberPhotoSession', 'displayIsReduced'].map(functionSource).join('\n'), f.context);
  f.request(5);
  f.clock.runFrame();
  f.context.rememberPhotoSession(item);
  assert.equal(stored.at(-1).snapshot, null, 'a GPU frame on screen is not a settled photo');
  f.context.gpuPreviewScheduler.settleNow();
  await settle();
  assert.equal(f.conversions.length, 1);
  f.clock.nextFrame();
  f.request(6);
  f.clock.runFrame();
  f.conversions[0].resolve(f.result());
  await settle();
  assert.ok(!f.log.includes('apply'), 'the older exact frame never replaces the newer GPU frame');
  assert.equal(f.context.coreReprocessBusy(), true);
  let flushed = false;
  const flush = f.context.flushScheduledCoreReprocess().then(() => { flushed = true; });
  await settle();
  assert.equal(f.conversions.length, 2, 'the export barrier settles the GPU frame at once');
  assert.equal(f.conversions[1].exposure, 6);
  assert.equal(flushed, false, 'and waits for its exact frame');
  f.conversions[1].resolve(f.result());
  await flush;
  assert.ok(f.log.includes('apply'));
  f.context.rememberPhotoSession(item);
  assert.ok(stored.at(-1).snapshot, 'settled once the exact frame is on screen');
}

{
  // A settle that cannot apply (a restart meanwhile) returns the display to its
  // exact frame instead of leaving the barrier waiting; a draw that cannot happen
  // settles right away; a non-GPU request takes the settle over.
  const gpu = { enabled: true, drawable: true };
  const f = schedulerFixture({ gpu });
  f.request(7);
  f.context.gpuPreviewScheduler.settleNow();
  await settle();
  f.context.coreReprocessGeneration += 1;
  f.conversions[0].resolve(f.result());
  await settle();
  assert.ok(f.log.includes('abandon'));
  assert.equal(f.context.coreReprocessBusy(), false);

  gpu.drawable = false;
  f.clock.nextFrame();
  f.request(8);
  f.clock.runFrame();
  await settle();
  assert.equal(f.conversions.length, 2, 'an impossible draw posts the exact frame');
  f.conversions[1].resolve(f.result());
  await settle();
  assert.equal(f.context.coreReprocessBusy(), false);

  gpu.drawable = true;
  f.clock.nextFrame();
  f.request(9);
  f.clock.runFrame();
  gpu.enabled = false;
  f.request(10);
  await Promise.resolve();
  await settle();
  assert.equal(f.conversions.length, 3, 'a request the GPU cannot take converts as today');
  assert.ok(![...f.clock.timers.values()].some(timer => timer.delay === GPU_SETTLE_IDLE_MS), 'and cancels the GPU settle');
  f.conversions[2].resolve(f.result());
  await settle();
  assert.equal(f.context.coreReprocessBusy(), false, 'its frame settles the GPU frame');
}

{
  // Releasing the slider after a GPU drag converts the released value exactly once.
  const gpu = { enabled: true, drawable: true };
  const f = sliderFixture({ gpu });
  await f.drag([10, 20, 30]);
  f.clock.runFrame();
  assert.equal(f.conversions.length, 0);
  f.fire(f.slider, 'change');
  await settle();
  assert.equal(f.conversions.length, 1, 'the release settles the drag');
  assert.equal(f.conversions[0].exposure, 30);
  f.fire(f.slider, 'change');
  await settle();
  assert.equal(f.conversions.length, 1, 'a second release while it converts adds none');
  f.conversions[0].resolve(f.result());
  await settle();
  f.fire(f.slider, 'change');
  await settle();
  assert.equal(f.conversions.length, 1, 'nor one after it landed');
  assert.equal(f.context.coreReprocessBusy(), false);
}

// ---- #229 review R1-024: a release's commit waits for the frame on its way ----

const commitTimerArmed = f => [...f.clock.timers.values()].some(timer => timer.delay === 150);

{
  // After a GPU drag nothing is retained at release. The settle frame keeps
  // its plane in the worker, and the release's wish waits for it: the plane
  // comes back after that conversion and one commit round trip, with no
  // 150 ms idle wait, and the chain is idle at once.
  const gpu = { enabled: true, drawable: true };
  const f = sliderFixture({ gpu });
  await f.drag([10, 20, 30]);
  f.clock.runFrame();
  f.fire(f.slider, 'change');
  await settle();
  assert.equal(f.conversions.length, 1, 'the release posts the settle frame');
  assert.equal(f.conversions[0].retain16, true, 'which keeps its plane in the worker');
  f.conversions[0].resolve(f.retainedResult());
  await settle();
  assert.equal(f.commits.length, 1, 'its plane is asked for as soon as it lands');
  assert.equal(commitTimerArmed(f), false, 'no idle timer is left to wait for');
  assert.equal(f.context.coreReprocessBusy(), true, 'busy for the round trip');
  f.commits[0].resolve(new Uint16Array(4));
  await settle();
  assert.equal(f.context.coreReprocessBusy(), false, 'idle after the conversion and one round trip');
}

for (const gpuPath of [false, true]) {
  // A click on the track: the only frame (or its GPU settle) is still
  // converting at `change`.
  const gpu = gpuPath ? { enabled: true, drawable: true } : null;
  const f = sliderFixture(gpu ? { gpu } : undefined);
  f.clock.nextFrame();
  f.slider.value = '40';
  f.fire(f.slider, 'input');
  await Promise.resolve();
  if (gpuPath) f.clock.runFrame();
  assert.equal(f.conversions.length, gpuPath ? 0 : 1);
  f.fire(f.slider, 'change');
  await settle();
  assert.equal(f.conversions.length, 1, 'one conversion of the clicked value');
  f.conversions[0].resolve(f.retainedResult());
  await settle();
  assert.equal(f.commits.length, 1, `${gpuPath ? 'GPU' : 'worker'} track click: committed when it lands`);
  assert.equal(commitTimerArmed(f), false);
  f.commits[0].resolve(new Uint16Array(4));
  await settle();
  assert.equal(f.context.coreReprocessBusy(), false);
}

{
  // An arrow key: `input` and `change` in one task, the frame still at its
  // gate. The older frame on screen still holds its plane: it is superseded,
  // and the wish goes to the frame of the released value.
  const f = sliderFixture();
  f.clock.nextFrame();
  f.slider.value = '1';
  f.fire(f.slider, 'input');
  await Promise.resolve();
  f.conversions[0].resolve(f.retainedResult());
  await settle();
  assert.equal(f.commits.length, 0, 'a frame mid-drag keeps its plane');
  f.clock.nextFrame();
  f.slider.value = '2';
  f.fire(f.slider, 'input');
  f.fire(f.slider, 'change');
  assert.equal(f.commits.length, 0, 'the superseded frame is not brought back');
  await Promise.resolve();
  assert.equal(f.conversions.length, 2);
  const released = f.retainedResult();
  f.conversions[1].resolve(released);
  await settle();
  assert.equal(f.commits.length, 1);
  assert.equal(f.commits[0].image, released, 'the frame of the released value is committed');
  f.commits[0].resolve(new Uint16Array(4));
  await settle();
  assert.equal(f.context.coreReprocessBusy(), false);
}

{
  // An export barrier while the GPU settle frame converts: the plane is asked
  // for as the frame lands, not 150 ms later.
  const gpu = { enabled: true, drawable: true };
  const f = schedulerFixture({ gpu });
  f.request(5);
  f.clock.runFrame();
  let flushed = false;
  const flush = f.context.flushScheduledCoreReprocess().then(() => { flushed = true; });
  await settle();
  assert.equal(f.conversions.length, 1);
  f.conversions[0].resolve(f.retainedResult());
  await settle();
  assert.equal(f.commits.length, 1, 'committed on landing');
  assert.equal(flushed, false, 'the barrier waits for the plane');
  f.commits[0].resolve(new Uint16Array(4));
  await flush;
  assert.equal(f.context.coreReprocessBusy(), false);
}

{
  // A drag that goes on after a release drops the release's wish: no plane
  // comes back mid-drag; the idle timer (or the next release) brings it.
  const f = sliderFixture();
  f.clock.nextFrame();
  f.slider.value = '10';
  f.fire(f.slider, 'input');
  await Promise.resolve();
  f.fire(f.slider, 'change');
  f.clock.nextFrame();
  f.slider.value = '20';
  f.fire(f.slider, 'input');
  f.conversions[0].resolve(f.retainedResult());
  await settle();
  assert.equal(f.conversions.length, 2, 'the new tick posts');
  f.conversions[1].resolve(f.retainedResult());
  await settle();
  assert.equal(f.commits.length, 0, 'no commit while the new drag may go on');
  f.clock.runTimers();
  assert.equal(f.commits.length, 1, 'the idle timer commits it');
  f.commits[0].resolve(new Uint16Array(4));
  await settle();
  assert.equal(f.context.coreReprocessBusy(), false);
}

console.log('coreReprocessDispatcher: same-task idle posts, newest-wins busy lane, one post per frame, early handoff, gate cancel/flush/settle, retained 16-bit planes committed on release/idle/export/switch/snapshot (also a frame still on its way at release or flush), one conversion per commit and the >16 MP preview routing beside an exact render passed');
