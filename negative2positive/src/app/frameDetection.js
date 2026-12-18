import { refineGate } from './scanQuality.js';
import { yieldForJob } from '../runtime/yieldToPaint.js';
import { i18n } from './i18n.js';
import { applyRotationToImageData } from '../pipeline/imageGeometry.js';
import { analyzeFrameInWorker, warmUpAutoFrameWorker } from './autoFrameWorkerClient.js';
import { detectFrameWithFallback, runImportAnalyses } from './autoFrameExecution.js';
import { AUTO_FRAME_FORMAT_RATIOS, AUTO_FRAME_DEFAULT_120_FORMATS } from '../analysis/autoFrameFormats.js';
import { readFilmEdge } from '../analysis/filmEdgeReader.js';
import { carryFilmStats } from '../analysis/filmStatsCache.js';
import { getLoadingOverlay } from '../ui/LoadingOverlay.js';

export function createFrameDetection({
  state, safeStorageGet, geometryDiagnostics, sanitizeCropRegionForImage, getWorkspace,
  ensureOpenCvReady, getLanguage
}) {
  const AUTO_FRAME_MAX_SIDE = 1600;
  const AUTO_FRAME_SCORE_WEIGHTS = {
    area: 0.18,
    rectangularity: 0.20,
    orthogonality: 0.14,
    parallelism: 0.10,
    edgeSupport: 0.18,
    centerPrior: 0.08,
    aspect: 0.12
  };

  let autoFrameAnalyzerPromise = null;

  function getAutoFrameAnalyzer() {
    if (!autoFrameAnalyzerPromise) {
      autoFrameAnalyzerPromise = import('../analysis/autoFrameAnalyzer.js').catch((err) => {
        autoFrameAnalyzerPromise = null;
        throw err;
      });
    }
    return autoFrameAnalyzerPromise;
  }

  function inferConfidenceLevel(confidence) {
    const high = Number.isFinite(state.autoFrame.highConfidence) ? state.autoFrame.highConfidence : 0.72;
    const min = Number.isFinite(state.autoFrame.minConfidence) ? state.autoFrame.minConfidence : 0.55;
    if (confidence >= high) return 'high';
    if (confidence >= min) return 'medium';
    return 'low';
  }

  // Foreground detections on three workers (#252 part 4): the shared
  // auto-frame worker and two helpers. Off with nc_autoframe_helpers_v1 =
  // 'off' (support), and on machines with fewer than four cores.
  function detectionHelpersEnabled() {
    const cores = Number(navigator.hardwareConcurrency);
    return safeStorageGet('nc_autoframe_helpers_v1') !== 'off' && !(cores > 0 && cores < 4);
  }

  // The analyzer options of a detection. `filmType` chooses the density
  // scoring profile (the import passes its snapshot's, the roll its
  // decision); `frameFilmType` is the frame's own type, which may send the
  // line search to the grey plane only (#251, state.autoFrame
  // .neutralLineSearch). `rotatedOutput: 'none'` asks for the rotated
  // frame's size only.
  function autoFrameAnalyzerOptions({ autoFrame = state.autoFrame, filmType = state.filmType, frameFilmType = null, rotatedOutput = 'full' } = {}) {
    return {
      settings: {
        ...autoFrame,
        filmType
      },
      maxSide: AUTO_FRAME_MAX_SIDE,
      formatRatios: AUTO_FRAME_FORMAT_RATIOS,
      default120Formats: AUTO_FRAME_DEFAULT_120_FORMATS,
      scoreWeights: AUTO_FRAME_SCORE_WEIGHTS,
      rotatedOutput,
      frameFilmType
    };
  }

  // The detector on this thread (no worker, or the worker failed).
  async function analyzeFrameOnMainThread(source, config) {
    const { detectFrameAndRotation: analyzeFrameAndRotation } = await getAutoFrameAnalyzer();
    return analyzeFrameAndRotation(source, {
      ...config,
      rotateImageData: (image, angle) => {
        if (image === source) geometryDiagnostics.mainRotations++;
        return applyRotationToImageData(image, angle);
      },
      sanitizeCropRegion: sanitizeCropRegionForImage
    });
  }

  // The blocking "Detecting frame" overlay around `run`, unless `silent`
  // (background roll analysis must not cover the editor) or another
  // overlay is already up.
  async function withDetectionOverlay(silent, run) {
    const overlay = getLoadingOverlay();
    const ownsOverlay = !silent && !overlay.isVisible;
    if (ownsOverlay) {
      await overlay.show({ title: getWorkspace().text('detectingFrame'), indeterminate: true });
      // Paint the overlay while visible; a hidden window never fires rAF.
      await yieldForJob();
    }
    try {
      return await run();
    } finally {
      if (ownsOverlay) overlay.hide();
    }
  }

  // The Auto Frame button's detection: both planes go to the worker and
  // the rotated planes come back (`rotatedImageData`), because the button
  // installs them as the working frame. `analyzeInWorker` picks a worker
  // other than the shared one.
  async function detectFrameAndRotation(imageData, {
    silent = false, analyzeInWorker = analyzeFrameInWorker,
    autoFrame = state.autoFrame, filmType = state.filmType, frameFilmType = state.filmType, signal = null
  } = {}) {
    if (!imageData) return null;
    // The shared worker spreads the detection over its helpers (#252).
    if (analyzeInWorker === analyzeFrameInWorker && detectionHelpersEnabled()) void warmUpAutoFrameWorker({ helpers: true });
    return withDetectionOverlay(silent, async () => {
      const options = autoFrameAnalyzerOptions({ autoFrame, filmType, frameFilmType });
      let mainThread = false;
      const result = await detectFrameWithFallback(imageData, options, {
        workerSupported: typeof Worker === 'function' && typeof OffscreenCanvas === 'function',
        analyzeInWorker: signal ? (image, config) => analyzeInWorker(image, config, 'analyze-frame', { signal }) : analyzeInWorker,
        ensureOpenCvReady,
        onWorkerError: err => console.warn('Auto-frame worker unavailable, using fallback:', err),
        analyzeOnMainThread: (source, config) => {
          mainThread = true;
          return analyzeFrameOnMainThread(source, config);
        }
      });
      // The debug count of full-resolution rotations (#244): the worker
      // returns its rotated frame for every non-zero angle it applies.
      if (!mainThread && result?.rotatedImageData && result.rotatedImageData.width !== imageData.width) {
        geometryDiagnostics.workerRotations++;
      }
      return result;
    });
  }

  // The import analyses of one decoded frame (#251): the frame detection
  // (sizes only) and the film-edge read in one worker request on one
  // buffer, each falling back to this thread as it always did. `owned` (a
  // decode nothing else references: a batch file's or this selected-file
  // loop's). A roll lane's base can be adopted by the foreground and held
  // by sessions or the prefetch, so it must use owned: false. owned: true
  // transfers the 8-bit plane instead of copying it; the result's `image`
  // is then the frame to use from now on, and `reload` decodes it again if
  // a failed worker kept its planes. Resolves { image, detection, read }
  // (see runImportAnalyses).
  async function runImportDetections(source, {
    frame = true, filmEdge = false, owned = false, borrowRawMirror = false, reload = null, analyzer = analyzeFrameInWorker,
    silent = false, autoFrame = state.autoFrame, filmType = state.filmType, frameFilmType = null, signal = null
  } = {}) {
    const run = () => runImportAnalyses(source, {
      frame: frame ? autoFrameAnalyzerOptions({ autoFrame, filmType, frameFilmType, rotatedOutput: 'none' }) : null,
      filmEdge, owned, signal
    }, {
      frameWorkerSupported: typeof Worker === 'function' && typeof OffscreenCanvas === 'function',
      edgeWorkerSupported: typeof Worker === 'function',
      analyzeImport: (image, options) => analyzer.analyzeImport(image, { ...options, borrowRawMirror }),
      ensureOpenCvReady,
      analyzeOnMainThread: analyzeFrameOnMainThread,
      readOnMainThread: image => readFilmEdge(image, {}),
      reload,
      onWorkerError: err => console.warn('Auto-frame worker unavailable, using fallback:', err),
      onReadError: err => console.warn('Film edge worker unavailable, reading on the main thread:', err)
    });
    let outcome;
    try {
      outcome = frame ? await withDetectionOverlay(silent, run) : await run();
    } finally {
      // A lone large scan has no next frame to warm for. Return the
      // temporary 8-bit mirror and OpenCV heaps before rendering its crop.
      // releaseIdle refuses a pending request or a roll analysis hold.
      if (source.width * source.height >= 40e6 && analyzer === analyzeFrameInWorker && state.fileQueue.length <= 1) {
        analyzer.releaseIdle();
      }
    }
    if (frame && autoFrame.onImport && outcome.image && !outcome.detection?.error
        && (frameFilmType || filmType) === 'color') {
      const result = refineGate(outcome.image, outcome.detection?.result);
      if (result) outcome.detection = { result };
    }
    // The frame came back over the same bytes: its cached film statistics
    // stay valid. (A new decode after a lost frame has its own.)
    if (owned && outcome.image && outcome.image !== source && !outcome.reloaded) carryFilmStats(source, outcome.image);
    return outcome;
  }

  function formatAutoFrameDetail(result) {
    const detailTemplate = i18n[getLanguage()].autoFramePreviewDetail
      || 'Rotate {angle}°, crop to {width}x{height}, confidence {confidence}';
    const base = detailTemplate
      .replace('{angle}', String(result.angle))
      .replace('{width}', String(result.cropRegion.width))
      .replace('{height}', String(result.cropRegion.height))
      .replace('{confidence}', String(result.confidence.toFixed(2)));
    const formatPart = result.detectedFormat ? `\nformat: ${result.detectedFormat}` : '';
    return `${base}${formatPart}`;
  }

  return {
    detectionHelpersEnabled, runImportDetections, inferConfidenceLevel, detectFrameAndRotation,
    formatAutoFrameDetail, autoFrameAnalyzerOptions
  };
}
