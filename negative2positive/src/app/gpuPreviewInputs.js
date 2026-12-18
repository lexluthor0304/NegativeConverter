import { resolveConversionMode } from '../pipeline/conversionRouter.js';
import { convertPreviewFrameInWorker } from './conversionWorkerClient.js';
import { describeWebglRenderer } from './renderEnvironment.js';
import { trySilverCoreParams, silverCoreAnalysisKey } from '../pipeline/silverAdapter.js';
import { loadProfile } from '../silvercore/engine/EnhancedProfiles.js';
import { webgl2PrecisionOk } from '../render/gpuPreviewRenderer.js';
import { buildSelfTestCases, buildDrcSelfTestCases } from '../render/gpuPreviewSelfTest.js';
import { GPU_INPUT_RETRY_MS } from './gpuPreviewScheduler.js';

export function createGpuPreviewInputs({
  gpuPreview, gpuPreviewScheduler, webglState, state, buildRouterSettings, gpuPreparedTag, getGeneration,
  previewRequestImage, getColorAnalysisSample, HISTOGRAM_MAX_SAMPLES, gpuObjectId, GPU_PREVIEW_MODE,
  gpuPreviewCanTake, runWhenIdle, gpuApplyUsable
}) {
  function gpuProfileReady(name) {
    if (!gpuProfileLoaded(name)) return false;
    gpuPreview.engine.enhancedLut = !name || name === 'none' ? null : gpuPreview.profile.lut;
    return true;
  }

  // Whether the GPU has the 3D profile `name`; when not, its load starts, or
  // starts again GPU_INPUT_RETRY_MS after a failure (the worker's own load
  // tries again on every conversion).
  function gpuProfileLoaded(name) {
    const profile = gpuPreview.profile;
    if (!name || name === 'none' || (profile.name === name && profile.lut)) {
      profile.loading = null;
      return true;
    }
    if (profile.loading?.name === name) return false;
    profile.loading = null;
    const failedAt = profile.failed.get(name);
    if (failedAt === undefined || performance.now() - failedAt >= GPU_INPUT_RETRY_MS) {
      // The editor can switch A → B → A before either fetch completes.
      // Only the latest choice may replace the active LUT or schedule a retry.
      profile.failed.delete(name);
      const request = { name };
      profile.loading = request;
      loadProfile(name).then((lut) => {
        if (profile.loading !== request) return;
        profile.loading = null;
        profile.name = name;
        profile.lut = lut;
        gpuPreviewScheduler.redraw();
      }, (err) => {
        if (profile.loading !== request) return;
        profile.loading = null;
        // The worker then converts with no profile; the GPU stays out of it
        // until a retry loads it.
        profile.failed.set(name, performance.now());
        console.warn('GPU preview profile failed to load:', err?.message || err);
      });
    }
    return false;
  }

  // Asks the preview worker for the prepared negative of the frame on screen and
  // uploads it once. Main keeps no copy: for a display target (#248) the worker
  // sends its resampled negative when no film-base or flat-field compensation
  // makes another one; a source shown whole uploads its own planes (8-bit
  // sources as RGBA8UI).
  function requestGpuPrepare() {
    const renderer = webglState.renderer2;
    const preview = state.conversionPreviewImageData;
    if (!renderer || gpuPreview.status !== 'ready' || !preview) return;
    const settings = buildRouterSettings(state);
    const mode = resolveConversionMode(settings);
    const tag = gpuPreparedTag(settings, mode);
    if (gpuPreview.prepared?.tag === tag || gpuPreview.prepareFlight?.tag === tag) return;
    const generation = getGeneration();
    const flight = { tag };
    gpuPreview.prepareFlight = flight;
    convertPreviewFrameInWorker.prepare({
      ...previewRequestImage(preview),
      settings,
      options: {
        preview: preview !== state.conversionSourceImageData,
        analysisImageData: getColorAnalysisSample(state),
        histogramSamples: HISTOGRAM_MAX_SAMPLES
      }
    }).then((reply) => {
      if (gpuPreview.prepareFlight !== flight) return;
      gpuPreview.prepareFlight = null;
      if (generation !== getGeneration() || state.conversionPreviewImageData !== preview
        || webglState.renderer2 !== renderer || gpuPreview.status !== 'ready') return;
      const source16 = preview.__image16?.data instanceof Uint16Array ? preview.__image16 : null;
      const plane = reply.pristine
        ? { width: reply.width, height: reply.height, data16: reply.pristine }
        : source16 ? { width: preview.width, height: preview.height, data16: source16.data }
          : { width: preview.width, height: preview.height, data8: preview.data };
      try {
        if (!renderer.uploadPrepared(plane) || !renderer.uploadStops(reply.stops, reply.width, reply.height)) return;
      } catch (err) {
        failGpuPreview(`prepared upload: ${err?.message || err}`);
        return;
      }
      // Identities only: a stale display preview must not stay alive through this.
      gpuPreview.prepared = { tag, previewId: gpuObjectId(preview), generation, width: reply.width, height: reply.height, histogram: reply.histogram };
      scheduleGpuPreviewWarmup();
    }).catch((err) => {
      if (gpuPreview.prepareFlight === flight) gpuPreview.prepareFlight = null;
      console.warn('GPU preview prepare failed:', err?.message || err);
    });
  }

  // The worker's analysis for the current settings, newest wins: one request in
  // flight, the latest state asked again when it lands.
  function requestGpuAnalyze() {
    if (gpuPreview.analyzeFlight) {
      gpuPreview.analysisWanted = true;
      return;
    }
    const preview = state.conversionPreviewImageData;
    if (!preview || gpuPreview.status !== 'ready') return;
    const settings = buildRouterSettings(state);
    const mode = resolveConversionMode(settings);
    const params = trySilverCoreParams(mode, settings);
    if (!params) return;
    const reference = getColorAnalysisSample(state);
    const key = silverCoreAnalysisKey(mode, params, settings, preview, reference);
    const generation = getGeneration();
    const previous = gpuPreview.analysis;
    if (previous?.key === key && previous.generation === generation && previous.mode === mode) {
      // With a fixed analysis sample a resize changes only the display plane.
      // Paired preparation still has to upload the texture for that plane.
      const previewId = gpuObjectId(preview);
      if (previous.previewId !== previewId) gpuPreview.analysis = { ...previous, previewId };
      return;
    }
    const failed = gpuPreview.analysisFailed;
    if (failed?.key === key && performance.now() - failed.at < GPU_INPUT_RETRY_MS) return;
    gpuPreview.analyzeFlight = true;
    gpuPreview.analysisWanted = false;
    convertPreviewFrameInWorker.analyze({
      ...previewRequestImage(preview),
      settings,
      options: { preview: preview !== state.conversionSourceImageData, analysisImageData: reference }
    }, key).then((reply) => {
      if (generation !== getGeneration() || state.conversionPreviewImageData !== preview) return;
      gpuPreview.analysis = { key, mode, previewId: gpuObjectId(preview), generation, data: reply };
      gpuPreviewScheduler.redraw();
    }, (err) => {
      gpuPreview.analysisFailed = { key, at: performance.now() };
      console.warn('GPU preview analysis failed:', err?.message || err);
    }).finally(() => {
      gpuPreview.analyzeFlight = false;
      if (gpuPreview.analysisWanted) {
        gpuPreview.analysisWanted = false;
        requestGpuAnalyze();
      }
    });
  }

  function failGpuPreview(reason, status = 'failed') {
    gpuPreview.status = status;
    gpuPreview.reason = reason;
    gpuPreview.prepared = null;
    webglState.renderer2?.dropPrepared();
    if (gpuPreviewScheduler.isAhead()) gpuPreviewScheduler.settleNow();
    console.info('GPU preview of SilverCore controls is off:', reason);
  }

  // A lost or restored context: the textures are gone. A GPU frame on screen
  // settles into its exact frame; the next warm-up starts from scratch.
  function resetGpuPreview() {
    if (gpuPreviewScheduler.isAhead()) gpuPreviewScheduler.settleNow();
    gpuPreview.renderer = null;
    gpuPreview.status = 'none';
    gpuPreview.reason = null;
    gpuPreview.prepared = null;
    gpuPreview.prepareFlight = null;
    gpuPreview.lastDraw = null;
    gpuPreview.lastFrame = null;
  }

  // Compile, self-test and upload off the interaction path, after an exact frame
  // is on screen: then the prepared negative, the analysis and the preset's
  // profile for it. Idempotent; each step runs in its own idle slot.
  function scheduleGpuPreviewWarmup() {
    if (GPU_PREVIEW_MODE === 'off' || gpuPreview.warmupQueued) return;
    if (!webglState.webgl2 || !webglState.renderer2 || webglState.disabledByError) return;
    if (state.currentStep < 3 || !state.conversionPreviewImageData) return;
    if (gpuPreview.status === 'failed' || gpuPreview.status === 'unsupported') return;
    // In place for this frame already (a Step-3 drag redraws every frame): a draw
    // that finds something else stale asks for it itself.
    if (gpuPreviewCanTake()) return;
    gpuPreview.warmupQueued = true;
    runWhenIdle(() => {
      gpuPreview.warmupQueued = false;
      warmUpGpuPreview();
    });
  }

  function warmUpGpuPreview() {
    const renderer = webglState.renderer2;
    if (!renderer || webglState.disabledByError) return;
    if (gpuPreview.renderer !== renderer) {
      resetGpuPreview();
      gpuPreview.renderer = renderer;
    }
    if (gpuPreview.status === 'none') {
      const environment = describeWebglRenderer(renderer.gl);
      gpuPreview.environment = environment;
      if (!webgl2PrecisionOk(renderer.gl)) return failGpuPreview('highp precision', 'unsupported');
      // A software rasteriser is slower than the worker (#263).
      if (environment.software && GPU_PREVIEW_MODE !== 'force') {
        return failGpuPreview(`software renderer ${environment.renderer}`, 'unsupported');
      }
      renderer.startApplyCompile();
      gpuPreview.status = 'compiling';
    }
    if (gpuPreview.status === 'compiling') {
      const linked = renderer.applyStatus();
      if (linked === 'pending') {
        requestAnimationFrame(scheduleGpuPreviewWarmup);
        return;
      }
      if (linked !== 'linked') return failGpuPreview(`applyProgram: ${renderer.applyError()}`);
      gpuPreview.status = 'testing';
      scheduleGpuPreviewWarmup();
      return;
    }
    if (gpuPreview.status === 'testing') {
      // The CPU reference in one idle slot, the draws and the readback in the next.
      if (!gpuPreview.selfTestCases) {
        gpuPreview.selfTestCases = buildSelfTestCases();
        scheduleGpuPreviewWarmup();
        return;
      }
      const result = renderer.selfTest(gpuPreview.selfTestCases, { corrupt: GPU_PREVIEW_MODE === 'selftest-fail' });
      gpuPreview.selfTestCases = null;
      gpuPreview.selfTest = result;
      if (!result.ok) return failGpuPreview(`self-test ${JSON.stringify(result)}`);
      // Dynamic range compression's stage on its own: where it does not draw
      // as the CPU chain does, compressed photos stay on the preview worker.
      try {
        gpuPreview.drcSelfTest = renderer.selfTest(buildDrcSelfTestCases());
      } catch (error) {
        gpuPreview.drcSelfTest = { ok: false, error: String(error?.message || error) };
      }
      gpuPreview.status = 'ready';
    }
    // Inputs only for a frame the GPU may draw: an excluded mode (crop,
    // repairs, a look or rescue before the mode programs are ready, ...) asks
    // again with its next exact frame once it ends.
    if (gpuPreview.status !== 'ready' || !gpuApplyUsable()) return;
    const settings = buildRouterSettings(state);
    const params = trySilverCoreParams(resolveConversionMode(settings), settings);
    if (params) gpuProfileReady(params.enhancedProfile);
    requestGpuPrepare();
    requestGpuAnalyze();
  }

  return {
    scheduleGpuPreviewWarmup, resetGpuPreview, requestGpuPrepare, requestGpuAnalyze, gpuProfileLoaded,
    gpuProfileReady
  };
}
