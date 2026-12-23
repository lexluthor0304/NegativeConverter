import { isMonochromeFilm } from './filmTypeOverride.js';
import { showToast } from '../ui/toast.js';
import { DRC_KEYS, DRC_DEFAULTS, drcEnabled, drcMethodParams, drcPictureOf } from '../pipeline/dynamicRange.js';
import { createDrcIdleQueue, createDrcSampler, createDrcMapService, drcAutoSettings, drcOffer } from './dynamicRangeHint.js';
import { createDrcExposer, drcGpuParity } from '../render/dynamicRangeGpu.js';
import { resolveConversionMode } from '../pipeline/conversionRouter.js';
import { drcPathStats } from './conversionWorkerClient.js';
import { trySilverCoreParams, setDrcExposerFactory, drcPrepFor } from '../pipeline/silverAdapter.js';
import { releaseOwnedPlanes } from '../runtime/planeRelease.js';

export function mountRangeControls({
  state, gpuPreviewScheduler, gpuPreview, scheduleCoreReprocess, syncSliderFromState,
  usesSilverCoreConversion, conversionSourceSize, setupSlider, pushUndo, markCurrentFileDirty,
  captureSnapshot, convertFromCurrentSource, getLocalizedText, gpuApplyUsable, buildRouterSettings,
  conversionRevision, showBeforeAfterReference, renderHistogram, beforeAfterCanvas, updatePreview,
  applyAdjustmentsWithSettings, gpuObjectId, isWebGLActive, onOffer = () => {}
}) {
  // ── Dynamic range compression (pipeline/dynamicRange.js, app/dynamicRangeHint.js) ──
  // Six tone settings of the conversion (Amount 0 is off), applied by the
  // adapter on the negative before the curves. The photo's sample is made
  // here from its full-resolution frame and sent with every conversion of
  // the open photo, so the preview, the detail layer and the exports apply
  // one map; a full-resolution conversion without it makes the same sample.
  let drcCompareHeld = false;
  // The exposure stage of conversions that run on the page (the worker's
  // fallback) on a WebGL2 context of their own; the workers make theirs.
  setDrcExposerFactory(() => createDrcExposer());
  // The GPU preview's maps, solved in a worker (dynamicRangeHint.js).
  const drcMaps = createDrcMapService({
    createWorker: () => new Worker(new URL('../workers/drcMapWorker.js', import.meta.url), { type: 'module' }),
    onReady: () => { if (Number(state.drcAmount) > 0) gpuPreviewScheduler.redraw(); }
  });
  // What the preview shader needs to draw the compression of these settings,
  // or false while the sample or the map is being made.
  function gpuDrcInputs(settings, mode, params, analysis) {
    if (gpuPreview.drcSelfTest && !gpuPreview.drcSelfTest.ok) return false;
    const sample = drcSampler.sampleFor(drcSampleFrame());
    if (!sample) return false;
    const prep = drcPrepFor(settings, mode, params, analysis?.data?.positiveAnalysis || null);
    const map = drcMaps.mapFor(sample, prep, settings, { inverted: mode !== 'positive', picture: drcPictureOf(params) });
    if (!map) return false;
    const method = drcMethodParams(settings);
    return { map, method, inverted: mode !== 'positive', protect: !isMonochromeFilm(settings) ? method.protect : 0 };
  }
  // The last estimate must neither pin a departed frame nor let two
  // preview-only photos share a null cache key.
  const drcEstimates = new WeakMap();
  const estimateFrame = () => drcSampleFrame() || state.conversionPreviewImageData;
  // What each photo gains (drcOffer), by its file: a photo opened again has its
  // switch at once. Measured again when another picture is made of it.
  const offers = new WeakMap();
  const pictureOf = () => JSON.stringify([state.filmType, state.positiveMode, state.cropRegion]);
  const drcSampler = createDrcSampler({
    onReady: (frame) => {
      if (frame !== drcSampleFrame()) return;
      if (drcEnabled(state) && state.currentStep >= 3) scheduleCoreReprocess({ full: false, commit: true });
      else warmDrcPreview();
    }
  });

  function drcSampleFrame() {
    return state.conversionSourceImageData || null;
  }

  // The open photo's router settings with its compression sample.
  function withDrcSample(router) {
    if (!drcEnabled(router)) return router;
    const sample = drcSampler.sampleFor(drcSampleFrame());
    return sample ? { ...router, drcSample: sample } : router;
  }

  // The group's state from the settings: the five fine controls are greyed
  // while Amount is 0. Runs whenever a slider of the group is synced from
  // state (a restored photo, Undo, a reset).
  function syncDynamicRangeGroup() {
    const on = drcEnabled(state);
    const fine = document.getElementById('drcFineControls');
    if (fine) fine.disabled = !on;
    document.getElementById('drcGroup')?.setAttribute('data-drc-off', on ? 'false' : 'true');
    const compare = document.getElementById('drcCompareBtn');
    if (compare) compare.disabled = !on;
  }

  // The switch of the Print page: what it would bring out, whether it is on, or null
  // for a photo with nothing to bring out.
  function hiddenDetail() {
    const on = drcEnabled(state), gain = offers.get(state.loadedFile)?.gain || null;
    return on || gain ? { on, gain } : null;
  }

  function showDetail() {
    if (!drcEnabled(state)) return applyDrcAuto();
    pushUndo('drcAmount');
    state.drcAmount = 0;
    markCurrentFileDirty();
    drcSettingChanged({ commit: true, sliders: true });
  }

  function syncDynamicRangeUI() {
    for (const key of DRC_KEYS) syncSliderFromState(key);
    syncDynamicRangeGroup();
  }

  function drcSettingChanged({ commit = false, sliders = false } = {}) {
    if (sliders) syncDynamicRangeUI();
    else syncDynamicRangeGroup();
    if (!usesSilverCoreConversion(state) || !conversionSourceSize() || state.currentStep < 3) return;
    scheduleCoreReprocess({ full: false, commit });
  }

  for (const key of DRC_KEYS) {
    setupSlider(key, key, {
      onSync: () => syncDynamicRangeGroup(),
      onInput: () => drcSettingChanged(),
      onCommit: () => {
        drcSettingChanged({ commit: true });
        onOffer();
      }
    });
  }

  // An estimate of the open photo at Amount 0, measured with its curves.
  async function measureDrcEstimate({ fresh = false, detail = false } = {}) {
    const frame = estimateFrame();
    if (!usesSilverCoreConversion(state) || !frame) return null;
    if (!fresh && drcEstimates.has(frame)) return drcEstimates.get(frame);
    const settings = { ...captureSnapshot('conversion').settings, ...DRC_DEFAULTS };
    const converted = await convertFromCurrentSource(settings, {
      preview: Boolean(state.conversionPreviewImageData), includeAnalysisPreview: false, drcEstimate: detail ? 'candidates' : true
    });
    const estimate = converted?.__drcEstimate || null;
    if (converted) releaseOwnedPlanes(converted, converted.__wbSample, converted.__analysisPreview);
    if (frame !== estimateFrame()) return null;
    if (estimate) drcEstimates.set(frame, estimate);
    return estimate;
  }

  // Auto (the panel's button and the switch): the six controls from the
  // photo's measured range.
  async function applyDrcAuto(file = state.loadedFile) {
    const estimate = await measureDrcEstimate();
    if (file !== state.loadedFile) return;
    const values = drcAutoSettings(estimate);
    if (!values) {
      if (estimate) showToast(getLocalizedText('drcAutoNone', "This photo's brightness range already fits: Auto left dynamic range compression off"));
      return;
    }
    pushUndo('drcAuto');
    Object.assign(state, values);
    markCurrentFileDirty();
    drcSettingChanged({ commit: true, sliders: true });
    onOffer();
  }
  document.getElementById('drcAutoBtn')?.addEventListener('click', () => void applyDrcAuto());

  // The offer and the default preview map both need the final geometry.
  // Explicit controls still work on the editor's current source.
  const queueDrc = createDrcIdleQueue(state);
  function scheduleDrcBackground() {
    let warming = true;
    queueDrc((current, tries) => {
      if (document.body.dataset.studioBusy || !state.processedImageData) return false;
      if (warming) warming = !warmDrcPreview() && tries < 10 && !drcEnabled(state);
      const file = state.loadedFile, picture = pictureOf();
      const wanted = () => current() && !state.provisional && offers.get(file)?.picture !== picture && usesSilverCoreConversion(state);
      if (file && wanted()) {
        const frame = estimateFrame();
        void measureDrcEstimate().then(estimate => {
          if (!estimate || !wanted() || estimateFrame() !== frame) return;
          offers.set(file, { picture, gain: drcOffer(estimate) });
          onOffer();
        }).catch(() => {});
      }
      return !warming;
    });
  }


  function warmDrcPreview() {
    if (drcEnabled(state)) return true;
    if (document.body.dataset.studioBusy || !gpuPreview.analysis || !gpuApplyUsable()) return false;
    const settings = buildRouterSettings({ ...state, autoFrameMeta: state.autoFrame.lastDiagnostics, ...DRC_DEFAULTS, drcAmount: 50 });
    const mode = resolveConversionMode(settings);
    const params = trySilverCoreParams(mode, settings);
    // Starts the sample (and, once it is ready, the map: see the sampler's onReady).
    if (params) gpuDrcInputs(settings, mode, params, gpuPreview.analysis);
    return true;
  }

  // "Hold to see before": the photo converted without the compression, with
  // its Step 3, shown over it until released.
  {
    const compareBtn = document.getElementById('drcCompareBtn');
    let reference = null; // { key, image }
    let pending = 0;
    const referenceKey = () => [drcSampleFrame() ? 1 : 0, conversionRevision(), state.conversionPreviewImageData ? 1 : 0].join('|');
    const show = (image) => {
      if (drcCompareHeld && image && showBeforeAfterReference(image)) renderHistogram(image);
    };
    const holdCompare = async (held) => {
      if (!compareBtn || drcCompareHeld === held) return;
      drcCompareHeld = held;
      compareBtn.classList.toggle('active', held);
      compareBtn.setAttribute('aria-pressed', held ? 'true' : 'false');
      if (!held) {
        if (!state.beforeAfterActive && beforeAfterCanvas) beforeAfterCanvas.style.display = 'none';
        if (state.processedImageData) updatePreview({ histogram: true });
        return;
      }
      const key = referenceKey();
      if (reference && reference.key === key) { show(reference.image); return; }
      const mine = ++pending;
      try {
        const settings = { ...captureSnapshot('conversion').settings, drcAmount: 0 };
        const converted = await convertFromCurrentSource(settings, { preview: Boolean(state.conversionPreviewImageData), interactive: true, includeAnalysisPreview: false });
        if (!converted || mine !== pending) return;
        const adjusted = await applyAdjustmentsWithSettings(converted, state);
        if (adjusted !== converted) releaseOwnedPlanes(converted);
        if (mine !== pending) return;
        delete adjusted.__image16;
        reference = { key, image: adjusted };
        show(adjusted);
      } catch (error) {
        console.warn('Dynamic range comparison failed:', error);
      }
    };
    compareBtn?.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      void holdCompare(true);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) compareBtn?.addEventListener(type, () => void holdCompare(false));
    compareBtn?.addEventListener('keydown', (event) => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      void holdCompare(true);
    });
    compareBtn?.addEventListener('keyup', () => void holdCompare(false));
  }
  syncDynamicRangeUI();
  // For the smoke (scripts/dynamic-range-smoke.mjs) and support.
  if (typeof window !== 'undefined') {
    window.__ncDynamicRange = {
      settings: () => Object.fromEntries(DRC_KEYS.map(key => [key, state[key]])),
      estimate: () => {
        const estimate = drcEstimates.get(estimateFrame());
        return estimate ? { benefit: estimate.benefit, reduction: estimate.reduction, ends: estimate.ends,
          suggested: estimate.suggested ? { ...estimate.suggested } : null } : null;
      },
      sampleReady: () => drcSampler.has(drcSampleFrame()),
      // Where compressed conversions ran (the workers' WebGL2 stage or the reference).
      paths: () => drcPathStats(),
      // The settings the estimate converts with (support, the smoke).
      conversionSettings: () => JSON.parse(JSON.stringify({ ...captureSnapshot('conversion').settings, ...DRC_DEFAULTS })),
      // The estimate again, with every candidate Auto weighed (support).
      measure: () => measureDrcEstimate({ fresh: true, detail: true }),
      // The GPU preview's own check of the compression's shader stage.
      previewSelfTest: () => (gpuPreview.drcSelfTest ? { ok: gpuPreview.drcSelfTest.ok, maxDiff: gpuPreview.drcSelfTest.maxDiff,
        cases: (gpuPreview.drcSelfTest.cases || []).map(c => ({ name: c.name, maxDiff: c.maxDiff, identical: c.identical })), error: gpuPreview.drcSelfTest.error } : null),
      // The full-resolution GPU stage against the reference, in this page's context.
      gpuParity: (options) => drcGpuParity(options),
      compareHeld: () => drcCompareHeld,
      // Which converted frame is on screen (cheap, for polling).
      frameId: () => gpuObjectId(state.processedImageData),
      // The GPU preview's last frame: its id, what drew it, and whether it drew the compression (and with which map).
      gpuFrame: () => ({ id: gpuObjectId(gpuPreview.lastFrame), draw: gpuPreview.lastDraw || null, status: gpuPreview.status, webgl: isWebGLActive(),
        drc: Boolean(gpuPreview.lastFrame?.drc), mapKey: gpuPreview.lastFrame?.drc?.map?.key || null }),
      // Luminance percentiles (0..1) and a digest of the converted frame on screen.
      frame: () => {
        const frame = state.processedImageData;
        if (!frame) return null;
        const plane = frame.__image16?.data instanceof Uint16Array ? frame.__image16.data : null;
        const data = plane || frame.data;
        const max = plane ? 65535 : 255;
        const n = frame.width * frame.height;
        const values = [];
        let digest = 2166136261;
        for (let p = 0; p < n; p += 7) {
          const i = p * 4;
          values.push((0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / max);
          digest = Math.imul(digest ^ (data[i] + data[i + 1] * 3 + data[i + 2] * 7), 16777619) >>> 0;
        }
        values.sort((a, b) => a - b);
        const q = (x) => values[Math.min(values.length - 1, Math.floor(x * values.length))];
        return { width: frame.width, height: frame.height, preview: Boolean(state.processedImageDataIsPreview), p02: q(0.02), p50: q(0.5), p98: q(0.98), digest };
      }
    };
  }

  return {
    withDrcSample, gpuDrcInputs, scheduleDrcBackground, hiddenDetail, showDetail
  };
}
