import { balancesItself } from './colorModel.js';
import { sanitizePresetType } from './recipeValues.js';
import { largeRepair } from './conversionReview.js';
import { createAdjustedPhotoPreview } from './photoPreview.js';
import { reducedTileGeometry, renderReducedGeometry, reducedGeometryExact, tileGeometryKey } from '../analysis/reducedGeometry.js';
import { TILE_ANALYSIS_REFERENCE_PIXELS } from '../analysis/thumbnailSources.js';
import { resolveAnalysisRegion, sampleAnalysisArea } from '../analysis/analysisRegion.js';
import { sampledArea } from '../analysis/colourArea.js';
import { mergeStudioColors } from './studioSettings.js';
import { convertFrameWithRouter } from '../pipeline/conversionRouter.js';
import { isConversionInputLost } from './conversionWorkerClient.js';
import { downsampleImageDataForMaxDim } from '../runtime/imageDataOps.js';
import { estimateAutoWhiteBalance } from '../silvercore/analysis/autoWhiteBalance.js';
import { isRawLikeFileName } from '../codecs/imageFileLoaders.js';
import { markOwnedPlanes, planeBuffersOf, releaseOwnedPlanes, sharesPlaneBuffers } from '../runtime/planeRelease.js';

export function createFrameDevelopment({
  state, createPerfTrace, getImageDataPixelCount,
  recipe: {
    createDefaultSettings, cloneSettings, sanitizeSettings, perPhotoSettingsFallback,
    normalizeSliderValue, withPendingEdits, tileRecipeSettled
  },
  source: {
    loadFileToImageData, reconcileHalfSizeImage, runImportDetections, autoFrameDetectionFilmType,
    analyzeStudioImportFrame, mergeImportFilmEdge, learnedImportSettings, settleImportFilmType
  },
  geometry: {
    pendingGeometryEdits, resolvePendingFrameEdits, sanitizeCropRegionForImage, renderGeometryChain,
    lensCorrectionActive, applyLensCorrectionWithSettings
  },
  analysis: {
    analysisRegionSample, getColorAnalysisSample, measureExpiredAnalysisForExport,
    applyExpiredAnalysisDefaults, expiredImportKeepsFullFrame, copiedFrameAnalysisMatches
  },
  conversion: {
    usesSilverCoreConversion, buildRouterSettings, convertFrameOffMainThread, buildAdjustmentSettings,
    applyAdjustmentsWithSettings, focusStage
  },
  repair: {
    detectDustOffMainThread, withAiRepairTurn, assertRepairCurrent, inpaintForCommit, inpaintManualBrush
  }
}) {
  // Dust removal on a converted frame. `scaleFrom`, the short side of the
  // full-resolution working frame, scales the particle size to a
  // preview-size frame (never below three pixels).
  async function removeFrameDust(processed, { dustRemoval, settings = state, scaleFrom = 0, isCurrent = () => true, dustWorker = null, own = plane => plane, trace = null, requireAi = false, onMask = null, savedMask = null, filterMask = null }) {
    const strength = Number.isFinite(dustRemoval.strength) ? dustRemoval.strength : state.dustRemoval.strength;
    let maxParticleSize = Number.isFinite(dustRemoval.maxParticleSize)
      ? dustRemoval.maxParticleSize
      : state.dustRemoval.maxParticleSize;
    const processedShortSide = Math.min(processed.width, processed.height);
    if (scaleFrom && processedShortSide > 0 && processedShortSide < scaleFrom) {
      maxParticleSize = Math.max(3, Math.round(maxParticleSize * processedShortSide / scaleFrom));
    }
    // A batch job's snapshot carries its AI flag (#241); others read the live one.
    const ai = typeof dustRemoval.ai === 'boolean' ? dustRemoval.ai : state.dustRemoval.ai;
    // Dust is bright on a negative's frame and dark on a positive's.
    const polarity = settings?.filmType === 'positive' ? 'dark' : 'bright';
    let { mask, particleCount } = savedMask && savedMask.width === processed.width && savedMask.height === processed.height
      ? savedMask : await detectDustOffMainThread(processed, { strength, maxParticleSize, polarity }, null, isCurrent, dustWorker);
    if (filterMask) {
      mask = filterMask(mask, processed, settings);
      particleCount = mask.some(Boolean) ? 1 : 0;
    }
    onMask?.(mask, processed);
    let result = processed;
    // Batch lanes and thumbnails reuse the open photo's tiles but never
    // evict them (lookups only).
    if (particleCount > 0) result = own(await withAiRepairTurn(() => inpaintForCommit(processed, mask, isCurrent, dustWorker, { memoInsert: false, ai, ...(requireAi && ai ? { requireAi } : {}) })), processed);
    trace?.mark('dustRemoval', {
      pixels: getImageDataPixelCount(result)
    });
    return result;
  }

  // The editor and batch export must agree. The print model, Neutral Axis
  // and expired-film rescue already balance the negative. Another grey point on the
  // positive would reintroduce a cast. Preserve user-owned WB too.
  function frameWantsAutoWhiteBalance(settings) {
    return !balancesItself(settings.coreColorModel)
      && !settings.wbUserOverride
      && !settings.wbSemanticApplied
      && usesSilverCoreConversion(settings)
      && sanitizePresetType(settings.filmType || 'color') === 'color'
      && !settings.grayPointSampled
      && !settings.expiredEnabled;
  }

  // Bakes the frame's automatic gray point into `settings`. `base` is read
  // for its size only (the analysis region).
  function applyFrameAutoWhiteBalance(processed, settings, base, trace = null) {
    const roi = resolveAnalysisRegion(settings, base);
    const estimate = settings.autoFrameMeta?.analysisNeedsReview ? { confidence: 'low' }
      : settings.semanticMap ? estimateAutoWhiteBalance(processed, { anchors: settings.semanticMap })
      : processed.__analysisPreview ? estimateAutoWhiteBalance(processed.__analysisPreview)
      : estimateAutoWhiteBalance(processed, analysisRegionSample(processed, roi));
    if (estimate.confidence !== 'low') {
      settings.wbR = estimate.wbR;
      settings.wbG = estimate.wbG;
      settings.wbB = estimate.wbB;
    } else if (settings.wbAutoConfidence && settings.wbAutoConfidence !== 'low') {
      settings.wbR = settings.wbG = settings.wbB = 1;
      settings.wbSemanticApplied = false;
    }
    settings.wbAutoConfidence = estimate.confidence;
    trace?.mark('autoWhiteBalance', { confidence: estimate.confidence });
  }

  // A viewed photo's automatic gains pass through its two-decimal sliders.
  // Replacing a provisional recipe off-state must settle to that same WB.
  function normalizeViewedWhiteBalance(settings) {
    for (const key of ['wbR', 'wbG', 'wbB']) settings[key] = normalizeSliderValue(settings[key], 0.5, 2, 0.01, 2);
  }

  // The expired-film measurement of a frame nobody opened, from its own
  // positive. `base` is read for its size only (the analysis region).
  async function applyFrameExpiredAnalysis(processed, settings, base, trace = null, item = null) {
    const analysis = await measureExpiredAnalysisForExport(processed, settings, base);
    if (analysis) applyExpiredAnalysisDefaults(settings, analysis, { item });
    trace?.mark('expiredRescue', { analysed: Boolean(analysis), spatial: Boolean(analysis?.spatial) });
  }

  function adoptFrameExpiredAnalysis(item, settings, options) {
    if (!item?.settings || !settings.expiredAnalysis || options.updateItemSettings === false) return;
    // Contact sheets and reduced previews cannot install a measurement for
    // later full-resolution exports.
    if (options.tileMaxDimension || options.previewMaxDimension || options.halfSizeDecode) return;
    if (!state.fileQueue.includes(item)) return;
    const current = cloneSettings(item.settings);
    const measured = cloneSettings(settings);
    // A copy/retype may have left a saved recipe awaiting measurement.
    // Adopt only this frame's corresponding result; a newer recipe wins.
    if (current.expiredAnalysis || !copiedFrameAnalysisMatches(current, measured)) return;
    applyExpiredAnalysisDefaults(current, measured.expiredAnalysis);
    item.settings = cloneSettings(current);
  }

  // The small 16-bit analysis reference a tile is converted with away from
  // its base (#247): roll samples and retained tile sources carry it.
  function tileAnalysisReference(settings, base) {
    const area = sampledArea(settings.autoFrameMeta);
    return area ? sampleAnalysisArea(base, area, TILE_ANALYSIS_REFERENCE_PIXELS) : null;
  }

  // One renderer for every preview-size tile (#247 2a): the lane's renders,
  // tiles from roll samples and re-renders from a retained tile source.
  // `working` is the geometry-applied frame at tile scale. Stages that read
  // the base read only its size (`baseSize`), or the analysis reference
  // (`analysisImageData`) the conversion's levels come from, so no
  // full-resolution plane is needed. It bakes the automatic gray point and
  // the expired-film measurement into `settings` as the export stages do,
  // and never writes item.settings.
  async function renderPreviewFromWorkingImage(working, settings, ctx) {
    const {
      baseSize, analysisImageData = null, maxSize, fullWorkingShortSide = Math.min(working.width, working.height),
      preview = true, lensMapping = null, convert = convertFrameOffMainThread, sourceRole = 'derived',
      isCurrent = () => true, dustRemoval = state.dustRemoval, dustWorker = null, automaticWhiteBalance = false, viewedWhiteBalance = false,
      own = plane => plane, trace = null
    } = ctx;
    let processed = own(await convert({
      imageData: working,
      settings: buildRouterSettings(settings, baseSize),
      options: { preview, forceFullProcess: true, analysisImageData },
      sourceRole
    }), working);
    assertRepairCurrent(isCurrent);
    trace?.mark('convert', {
      pixels: getImageDataPixelCount(processed)
    });
    let heavyRepair = false;
    if (dustRemoval && dustRemoval.enabled && processed) {
      processed = await removeFrameDust(processed, { dustRemoval, settings, scaleFrom: fullWorkingShortSide, isCurrent, dustWorker, own, trace,
        onMask: mask => { heavyRepair = largeRepair(mask); } });
    }
    if (settings.repairStrokes?.length) {
      const brushSource = processed;
      processed = own(await withAiRepairTurn(() => inpaintManualBrush(brushSource, settings, baseSize, lensMapping, isCurrent, { memoInsert: false })), brushSource);
    }
    if (automaticWhiteBalance && processed && frameWantsAutoWhiteBalance(settings)) {
      applyFrameAutoWhiteBalance(processed, settings, baseSize, trace);
      if (viewedWhiteBalance) normalizeViewedWhiteBalance(settings);
    }
    if (settings.expiredEnabled && !settings.expiredAnalysis && processed) {
      await applyFrameExpiredAnalysis(processed, settings, baseSize, trace, ctx.item);
    }
    assertRepairCurrent(isCurrent);
    const adjusted = createAdjustedPhotoPreview(processed, buildAdjustmentSettings(settings), { maxSize });
    if (heavyRepair) adjusted.largeRepair = true;
    trace?.mark('adjustments', {
      pixels: getImageDataPixelCount(adjusted)
    });
    return adjusted;
  }

  // Process a file with its own settings or auto-detect.
  //
  // Planes (#250): this function is shared with the thumbnail lane (which
  // borrows a photo session's base), the contact sheet and the watch folder,
  // so it never transfers or frees a plane itself. It stamps the planes it
  // allocates as export-owned and, when the caller passes
  // `options.ownedPlanes` (an array), pushes them there for the caller to
  // release after its last use. `stage: 'processed'` stops before the
  // adjustment stage and returns `{ processed, settings }`.
  async function processFileWithSettings(file, savedSettings, options = {}) {
    const isCurrent = options.isCurrent || (() => true);
    const previewMax = Math.max(0, Number(options.previewMaxDimension) || 0);
    // Contact-sheet cells (#247 part 3): geometry and lens correction as for
    // an export, then conversion and 8-bit adjustments at the cell's size.
    const tileMax = previewMax ? 0 : Math.max(0, Number(options.tileMaxDimension) || 0);
    // Batch jobs run without the blocking "Detecting frame" overlay and its
    // frame wait: they must keep going in a hidden window (#241). Detection
    // inputs, thresholds and geometry are the same either way.
    const silent = options.silent ?? Boolean(previewMax);
    const ownedPlanes = Array.isArray(options.ownedPlanes) ? options.ownedPlanes : null;
    // `releaseEarly` (batch export, #256 Part 1.1): the planes this call
    // made before the conversion are released as soon as it resolves.
    const earlyPlanes = options.releaseEarly ? [] : null;
    // A plane this call allocated: stamped, and exposed to the caller.
    const own = (plane, input = null) => {
      if (!plane || plane === input) return plane;
      if (input) {
        const inputBuffers = planeBuffersOf(input);
        if (planeBuffersOf(plane).some((buffer) => inputBuffers.includes(buffer))) return plane;
      }
      markOwnedPlanes(plane);
      ownedPlanes?.push(plane);
      earlyPlanes?.push(plane);
      return plane;
    };
    const trace = createPerfTrace('processFileWithSettings', {
      file: file?.name || '',
      bytes: file?.size || 0
    });
    // Load the image. A light-table tile of a frame with a recipe may take a
    // half-size decode (#247 1b); `baseSize` is then the full size its
    // recipe's crop, strokes and analysis area refer to.
    const queuedItem = state.fileQueue.find(item => item.file === file) || null;
    const pendingFrame = queuedItem?.pendingFrameEdit || null;
    const baselineSettings = pendingFrame ? pendingFrame.baseline : savedSettings;
    const halfSize = Boolean(!pendingFrame && options.halfSizeDecode && savedSettings && previewMax && !options.sourceImageData
      && tileRecipeSettled(savedSettings) && !lensCorrectionActive(savedSettings));
    // The caller's memory claim (#258): a lane's covers the decode, a
    // frame job's is held until it drops the frame.
    const claim = options.memoryClaim ? { claim: options.memoryClaim } : {};
    // A base decoded ahead for this call (`sourceOwned`, #256 decode-ahead)
    // belongs to it like one it decodes itself. Any other base passed in (a
    // lane's shared decode, a session) is only read.
    let baseOwned = !options.sourceImageData || Boolean(options.sourceOwned);
    let imageData = options.sourceImageData || own(await loadFileToImageData(file, { filmStats: !savedSettings, halfSize, ...claim }));
    if (options.sourceImageData && options.sourceOwned) {
      own(imageData);
      // Handed over: without the caller's handle, releasing the base below
      // leaves it unreachable.
      options.sourceImageData = null;
    }
    // Shared/session bases bypass the loader, but their tile geometry must
    // still use an earlier full decode rather than a stale or absent tag.
    if (previewMax && isRawLikeFileName(file.name.toLowerCase())) {
      reconcileHalfSizeImage(file, imageData);
      if (imageData.__halfSizeUncertain) {
        imageData = own(await loadFileToImageData(file, { filmStats: !savedSettings, ...claim }));
        baseOwned = true;
      }
    }
    let baseSize = previewMax && imageData.__fullSize ? imageData.__fullSize : imageData;
    assertRepairCurrent(isCurrent);
    options.onDecoded?.(imageData);
    // The base exists: a batch lets the next frame start decoding (#256).
    options.onBaseReady?.();
    trace.mark('load', {
      pixels: getImageDataPixelCount(imageData)
    });

    // Use saved settings or create default with auto-detect.
    // Geometry is per-file and must never leak in from whichever frame
    // happens to be on screen: sanitizeSettings substitutes the fallback
    // whenever cropRegion / autoFrameMeta are null, which is exactly what a
    // never-cropped file carries, so the live crop would be stamped onto
    // every other frame in the roll.
    const studioColors = state.fileQueue.find(item => item.file === file)?.studioColors;
    // A photo left inside a two-stage window (#255) computes its automatic
    // fields as a fresh file, its user's geometry before the detections and
    // the other edits on top.
    const pendingItem = !savedSettings || pendingFrame ? queuedItem : null;
    const userGeometry = pendingFrame ? null : pendingGeometryEdits(pendingItem);
    let initialSettings = baselineSettings || mergeStudioColors(createDefaultSettings(imageData, queuedItem), studioColors || {});
    if (userGeometry) initialSettings = { ...initialSettings, ...userGeometry };
    // Background lanes (#243) pause before each main-thread-heavy step
    // while the foreground is busy (`beforeHeavyStep`, capped), and bring
    // their own frame analyzers so they never queue on the foreground's.
    const analyzers = options.analyzers || null;
    const detectFrame = !userGeometry && !initialSettings.autoFrameMeta && !initialSettings.cropRegion
      && !expiredImportKeepsFullFrame(initialSettings) && state.autoFrame.enabled;
    const readEdge = !initialSettings.filmEdge?.checked;
    if (detectFrame || readEdge) {
      if (options.beforeHeavyStep) { await options.beforeHeavyStep('autoFrame'); assertRepairCurrent(isCurrent); }
      // Frame and film edge in one worker request (#251). A decode this
      // call made itself, which nothing else has seen, goes there without
      // a copy and comes back as a new ImageData over the same buffer. A
      // base passed in (a lane's shared decode, #243) is copied.
      const owned = baseOwned && !options.onDecoded;
      const analysed = await runImportDetections(imageData, {
        frame: detectFrame, filmEdge: readEdge, owned, silent,
        frameFilmType: autoFrameDetectionFilmType(imageData, state.fileQueue.find(item => item.file === file), initialSettings),
        reload: owned ? () => loadFileToImageData(file, { filmStats: !savedSettings, halfSize, ...claim }) : null,
        ...(analyzers ? { analyzer: analyzers } : {})
      });
      if (!analysed.image) throw analysed.detection?.error || new Error('The frame could not be decoded again');
      if (analysed.image !== imageData) {
        const stamped = ownedPlanes ? ownedPlanes.indexOf(imageData) : -1;
        if (stamped >= 0) ownedPlanes.splice(stamped, 1);
        imageData = own(analysed.image);
        baseSize = previewMax && imageData.__fullSize ? imageData.__fullSize : imageData;
      }
      assertRepairCurrent(isCurrent);
      if (detectFrame) {
        initialSettings = await analyzeStudioImportFrame(imageData, initialSettings, { allowCrop: !baselineSettings, detection: analysed.detection });
      }
      if (readEdge) {
        const edge = await mergeImportFilmEdge(imageData, initialSettings, analysed.read, { applyDefaults: !baselineSettings && state.importFilmTypeAuto, fresh: !baselineSettings });
        if (edge) initialSettings = edge.settings;
      }
    }
    if (!baselineSettings) {
      // A batch keeps a one-lane batch's order of learned defaults (#256):
      // the records are read once every earlier frame that learns from its
      // export has been written.
      if (options.learningBarrier) await options.learningBarrier();
      const queued = state.fileQueue.find(item => item.file === file);
      initialSettings = await learnedImportSettings(settleImportFilmType(queued, initialSettings), queued);
    }
    initialSettings = pendingFrame ? await resolvePendingFrameEdits(pendingItem, initialSettings, imageData, { isCurrent })
      : withPendingEdits(pendingItem, initialSettings);
    assertRepairCurrent(isCurrent);
    const settings = sanitizeSettings(initialSettings, { fallbackSettings: perPhotoSettingsFallback() });
    if (options.enableDust) settings.dustRemoval.enabled = true;
    options.configureRecipe?.(settings);
    if (options.stage === 'settings') { trace.end({ settingsOnly: true }); return { settings }; }
    // Dust removal by the file's own recipe (its switch and sensitivity);
    // the job, or the editor, gives the AI switch. A recipe from before the
    // switch was per photo does not name it: the job's or the editor's
    // dust removal applies to it whole, as it did then.
    const jobDustRemoval = options.dustRemoval || state.dustRemoval;
    const fileDustRemoval = options.enableDust || (initialSettings && Object.hasOwn(initialSettings, 'dustRemoval') && initialSettings.dustRemoval)
      ? { ai: jobDustRemoval?.ai, ...settings.dustRemoval } : jobDustRemoval;

    // Geometry chain (base -> rotation -> mirror -> crop). One pass that
    // only resamples the cropped window: rotating a whole 24 MP scan to keep
    // a 5 MP frame of it was the largest main-thread block per file.
    const geometry = {
      rotationAngle: Number.isFinite(settings.rotationAngle) ? settings.rotationAngle : 0,
      mirrored: Boolean(settings.mirrored),
      cropRegion: settings.cropRegion || null
    };
    // A light-table tile without active lens correction never builds the
    // full-resolution frame (#247 part 1): the post-geometry size is known
    // from the base size, and the working image is taken at the step the
    // preview downsample would have applied to that frame. A render without
    // a recipe prepares one, with the gray point and the expired rescue
    // measured on its tile, and exports reuse them: where the reduced image
    // is not exactly the chain's (an 8-bit source at a non-right angle), it
    // takes the full chain and the downsample, as 1703835 did (#229 review,
    // R1-081).
    const tileGeometry = Boolean(previewMax) && !options.stage && !lensCorrectionActive(settings);
    const reducedGeometry = tileGeometry && (Boolean(savedSettings)
      || reducedGeometryExact(imageData, geometry, { fullWidth: baseSize.width, fullHeight: baseSize.height }));
    let workingData;
    let fullWorkingShortSide;
    if (reducedGeometry) {
      const frame = reducedTileGeometry(baseSize, geometry, previewMax, { sanitizeCrop: sanitizeCropRegionForImage });
      workingData = own(renderReducedGeometry(imageData, geometry, {
        step: frame.step, fullWidth: baseSize.width, fullHeight: baseSize.height
      }), imageData);
      fullWorkingShortSide = Math.min(frame.width, frame.height);
    } else {
      if (options.beforeHeavyStep) { await options.beforeHeavyStep('geometry'); assertRepairCurrent(isCurrent); }
      // In the geometry pool: batch lanes, the contact sheet and the thumbnail
      // lane no longer queue on the main thread for this step (#244). The
      // auto-frame worker sends no rotated frame back (#251), so this is the
      // file's one rotation. A batch frame without lens correction reads
      // only the 16-bit plane of it (the conversion; #256 Part 1.4).
      const planes = options.releaseEarly && !previewMax && !tileMax && options.stage !== 'source'
        && !lensCorrectionActive(settings) ? '16' : null;
      workingData = own(await renderGeometryChain(imageData, geometry, { isCurrent, maxInFlight: options.geometryBands, planes }), imageData);
      workingData = own(await applyLensCorrectionWithSettings(workingData, settings, { base: imageData, updateUi: false, file, isCurrent, geometryBands: options.geometryBands }), workingData);
      assertRepairCurrent(isCurrent);
      fullWorkingShortSide = Math.min(workingData.width, workingData.height);
    }
    // Lensfun's repair mapping is expressed in native working pixels.
    // Downsampling drops that map; reusing it unscaled would also misplace
    // strokes. Keep this combination native until repair, then shrink only
    // the final adjusted thumbnail. Other previews retain the small path.
    const nativeMappedRepair = Boolean(workingData.__lensMapping && settings.repairStrokes?.length);
    const reducedPreview = Boolean(previewMax && !nativeMappedRepair);
    if (reducedPreview && !reducedGeometry) workingData = downsampleImageDataForMaxDim(workingData, previewMax);
    // A contact-sheet cell converts at its own size, under the same
    // exception (#247 part 3).
    const reducedTile = Boolean(tileMax && !nativeMappedRepair);
    if (reducedTile) workingData = own(downsampleImageDataForMaxDim(workingData, tileMax), workingData);
    trace.mark('transform', {
      pixels: getImageDataPixelCount(workingData)
    });
    // The linear DNG wants the geometry-applied negative, not the conversion.
    if (options.stage === 'source') {
      // A provisional photo was already viewed. Even a first DNG export
      // settles its automatic WB before the pending recipe is committed.
      if (pendingFrame && frameWantsAutoWhiteBalance(settings)) {
        const reference = getColorAnalysisSample(settings, imageData);
        if (reference) {
          const positive = own(await convertFrameOffMainThread({
            imageData: reference, settings: buildRouterSettings(settings, imageData),
            options: { scratch: true, forceFullProcess: true, analysisImageData: reference }
          }), reference);
          assertRepairCurrent(isCurrent);
          applyFrameAutoWhiteBalance(positive, settings, imageData, trace);
          normalizeViewedWhiteBalance(settings);
        }
      }
      trace.end({ outputPixels: getImageDataPixelCount(workingData) });
      if (!savedSettings || pendingFrame) {
        const item = state.fileQueue.find((entry) => entry.file === file);
        if (item && options.updateItemSettings !== false) {
          item.settings = cloneSettings(settings);
          delete item.pendingFrameEdit;
          if (pendingFrame) { delete item.pendingEdits; delete item.automaticSettings; }
        }
      }
      return { source: workingData, settings };
    }

    // Convert negative/positive via unified conversion router (in a worker
    // when available — keeps batch export from freezing the page).
    // Every batch file is a new source, so it needs its own histogram
    // analysis. Without forceFullProcess the adapter reuses the cached
    // engine whenever the dimensions match and rebuilds the LUTs from the
    // PREVIOUS frame's black/white points, so a thin negative in a roll of
    // same-size scans is levelled against its neighbour.
    // A batch export brings its own pooled workers (options.convert).
    const convert = typeof options.convert === 'function' ? options.convert : convertFrameOffMainThread;
    // `sourceRole` states what happens to the working plane afterwards
    // (#250): 'base' is read again below (analysis region, brush mapping,
    // expired rescue); 'derived' (a geometry or lens output) is not, only
    // its dimensions and `__lensMapping` are. A batch export's convert may
    // lend the one and hand over the other; every other convert ignores it.
    const sourceRole = workingData !== imageData && !sharesPlaneBuffers(workingData, imageData) ? 'derived' : 'base';

    // Every preview-size render goes through the one tile renderer (#247
    // 2a). A tile's working image (reduced, or the full chain downsampled)
    // is also what a later recipe change re-renders the tile from
    // (`onTileSource`, 2d).
    if (previewMax) {
      const tileSource = tileGeometry && typeof options.onTileSource === 'function' ? {
        working: workingData, baseSize, geometryKey: tileGeometryKey(settings, baseSize),
        reference: tileAnalysisReference(settings, imageData)
      } : null;
      const adjusted = await renderPreviewFromWorkingImage(workingData, settings, {
        item: queuedItem, baseSize,
        analysisImageData: getColorAnalysisSample(settings, imageData),
        maxSize: previewMax,
        fullWorkingShortSide,
        preview: reducedPreview,
        lensMapping: workingData.__lensMapping || null,
        convert,
        sourceRole,
        isCurrent,
        dustRemoval: fileDustRemoval,
        dustWorker: options.dustWorker,
        // A border neighbour brings the gains its export measured (`measuredWhiteBalance`).
        automaticWhiteBalance: !options.measuredWhiteBalance
          && (!savedSettings || Boolean(pendingFrame) || Boolean(state.fileQueue.find(item => item.file === file)?.automaticSettings)),
        viewedWhiteBalance: Boolean(pendingFrame),
        own,
        trace
      });
      trace.end({
        outputPixels: getImageDataPixelCount(adjusted)
      });
      assertRepairCurrent(isCurrent);
      if (tileSource) options.onTileSource(tileSource);
      options.onPreparedSettings?.(settings);
      if ((!savedSettings || pendingFrame) && options.updateItemSettings !== false) {
        const item = state.fileQueue.find(item => item.file === file);
        if (item) {
          item.settings = cloneSettings(settings); delete item.pendingFrameEdit;
          if (pendingFrame) { delete item.pendingEdits; delete item.automaticSettings; }
        }
      }
      return adjusted;
    }

    const conversion = {
      settings: buildRouterSettings(settings, imageData),
      options: { preview: reducedPreview, forceFullProcess: true, analysisImageData: getColorAnalysisSample(settings, imageData) }
    };
    // `bandResident` (batch export, #256 Part 5): a frame whose steps after
    // the conversion read no pixels (no dust or repair, no expired
    // measurement, an auto white balance from the analysis preview or
    // none) may keep its converted bands in the band pool; the caller then
    // runs Step 3 there. Any convert may ignore it.
    const dustEnabled = !tileMax && Boolean(fileDustRemoval?.enabled);
    const automaticWb = Boolean(!savedSettings || pendingFrame || state.fileQueue.find(item => item.file === file)?.automaticSettings)
      && frameWantsAutoWhiteBalance(settings);
    // Focus recovery reads the whole repaired frame on the page's GPU.
    const focusStrength = !tileMax && !previewMax ? Number(settings.focusRecovery) || 0 : 0;
    const resident = Boolean(options.bandResident) && !dustEnabled && !settings.repairStrokes?.length && !(focusStrength > 0)
      && !(settings.expiredEnabled && !settings.expiredAnalysis)
      && (!automaticWb || Boolean(settings.autoFrameMeta?.analysisNeedsReview)
        || (!settings.semanticMap && Boolean(conversion.options.analysisImageData)));
    let converted;
    try {
      converted = await convert({ imageData: workingData, ...conversion, sourceRole, ...(resident ? { resident: true } : {}) });
    } catch (err) {
      // The lane (or band pool) lost the geometry or lens output it was
      // handed (#250, #256). The decoded base is still here (#256 Part
      // 1.2): rebuild the working plane from it with the same chain and
      // convert that the way a failed lane falls back, instead of decoding
      // the file again. A lost base is the caller's to re-render.
      if (sourceRole !== 'derived' || reducedGeometry || reducedPreview || reducedTile || !isConversionInputLost(err)) throw err;
      console.warn(`The conversion lost the working plane of ${file?.name || 'a frame'}; rebuilding it from the decoded base:`, err?.message || err);
      let rebuilt = own(await renderGeometryChain(imageData, geometry, {
        isCurrent, maxInFlight: options.geometryBands,
        planes: options.releaseEarly && !lensCorrectionActive(settings) ? '16' : null
      }), imageData);
      rebuilt = own(await applyLensCorrectionWithSettings(rebuilt, settings, { base: imageData, updateUi: false, file, isCurrent, geometryBands: options.geometryBands }), rebuilt);
      assertRepairCurrent(isCurrent);
      workingData = rebuilt;
      rebuilt = null;
      const fallback = typeof options.convertFallback === 'function' ? options.convertFallback : convertFrameWithRouter;
      converted = await fallback({ imageData: workingData, ...conversion });
    }
    const beforeConversion = earlyPlanes ? earlyPlanes.splice(0) : null;
    let processed = own(converted, workingData);
    converted = null;
    assertRepairCurrent(isCurrent);
    trace.mark('convert', {
      pixels: getImageDataPixelCount(processed)
    });
    if (earlyPlanes) {
      // Converted: from here on the base and the working plane are read for
      // their size (and the lens mapping) only (#256 Part 1.1). Release the
      // ones this call owns now instead of after the encode, so the next
      // frame's decode fits beside this frame's later stages. A base that
      // was passed in without `sourceOwned` is never among them.
      const lensMapping = workingData.__lensMapping || null;
      const early = beforeConversion.filter((plane) => !sharesPlaneBuffers(plane, processed));
      imageData = { width: imageData.width, height: imageData.height };
      baseSize = imageData;
      workingData = { width: workingData.width, height: workingData.height, __lensMapping: lensMapping };
      // A suspended async frame keeps its registers, loop variables
      // included: walk the list in a callback and empty it afterwards.
      if (ownedPlanes) {
        early.forEach((plane) => {
          const at = ownedPlanes.indexOf(plane);
          if (at >= 0) ownedPlanes.splice(at, 1);
        });
      }
      releaseOwnedPlanes(...early);
      early.length = 0;
      beforeConversion.length = 0;
    }

    // Apply dust removal if enabled (full resolution for export). A contact
    // sheet leaves it out (a flagged proof-sheet approximation, #247).
    const dustRemoval = fileDustRemoval;
    if (!tileMax && dustRemoval && dustRemoval.enabled && processed) {
      processed = await removeFrameDust(processed, { dustRemoval, settings, savedMask: options.savedMask, filterMask: options.filterMask, onMask: options.onMask, isCurrent, dustWorker: options.dustWorker, own, trace, requireAi: true });
    }

    if (settings.repairStrokes?.length) {
      const brushSource = processed;
      processed = own(await withAiRepairTurn(() => inpaintManualBrush(brushSource, settings, imageData, workingData.__lensMapping, isCurrent, { memoInsert: false })), brushSource);
    }

    // Never-viewed batch files carry default settings — give them the same
    // automatic gray point a viewed file would get, baked into the settings
    // BEFORE the adjustment stage (which may run in the export worker).
    // Saved settings are always respected as-is: they already hold manual,
    // auto, or roll-applied gains.
    if ((!savedSettings || pendingFrame || state.fileQueue.find(item => item.file === file)?.automaticSettings)
      && processed && frameWantsAutoWhiteBalance(settings)) {
      applyFrameAutoWhiteBalance(processed, settings, imageData, trace);
      if (pendingFrame) normalizeViewedWhiteBalance(settings);
    }

    // Expired-film rescue: a frame the user never opened carries no
    // measurement yet, so take it from this frame's own positive (with the
    // OpenCV fog map when OpenCV is available).
    if (settings.expiredEnabled && !settings.expiredAnalysis && processed) {
      await applyFrameExpiredAnalysis(processed, settings, imageData, trace, queuedItem);
      assertRepairCurrent(isCurrent);
      adoptFrameExpiredAnalysis(queuedItem, settings, options);
    }

    // Focus recovery: after the repairs and the measurements (they read the
    // frame as converted), before Step 3. Full-size frames only: a reduced
    // tile or preview has no blur left to undo.
    if (focusStrength > 0 && processed) {
      const recovered = await focusStage.recoverFrame(processed, focusStrength, { isCurrent });
      assertRepairCurrent(isCurrent);
      if (recovered !== processed) processed = own(recovered, processed);
      trace.mark('focusRecovery', { pixels: getImageDataPixelCount(processed) });
    }

    // A batch export adjusts, composes and encodes the frame itself (#250),
    // so it can hand its planes to the worker without a copy.
    if (options.stage === 'processed') {
      assertRepairCurrent(isCurrent);
      trace.end({ outputPixels: getImageDataPixelCount(processed) });
      options.onPreparedSettings?.(settings);
      if ((!savedSettings || pendingFrame) && options.updateItemSettings !== false) {
        const item = state.fileQueue.find(item => item.file === file);
        if (item) {
          item.settings = cloneSettings(settings); delete item.pendingFrameEdit;
          if (pendingFrame) { delete item.pendingEdits; delete item.automaticSettings; }
        }
      }
      return { processed, settings };
    }

    // Apply adjustments (at 16 bits when the export asks for it). A contact
    // sheet's reduced cell stays under 1 MP, so it runs here at full quality.
    assertRepairCurrent(isCurrent);
    const adjusted = await applyAdjustmentsWithSettings(processed, settings, { bitDepth: options.bitDepth === 16 ? 16 : 8, bridge: options.bridge });
    ownedPlanes?.push(adjusted);
    trace.mark('adjustments', {
      pixels: getImageDataPixelCount(adjusted)
    });
    trace.end({
      outputPixels: getImageDataPixelCount(adjusted)
    });
    assertRepairCurrent(isCurrent);
    options.onPreparedSettings?.(settings);
    if ((!savedSettings || pendingFrame) && options.updateItemSettings !== false) {
      const item = state.fileQueue.find(item => item.file === file);
      if (item) {
        item.settings = cloneSettings(settings); delete item.pendingFrameEdit;
        if (pendingFrame) { delete item.pendingEdits; delete item.automaticSettings; }
      }
    }
    return adjusted;
  }

  return {
    frameWantsAutoWhiteBalance, processFileWithSettings, renderPreviewFromWorkingImage
  };
}
