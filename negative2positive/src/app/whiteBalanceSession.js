import { filmInterpretationChanged, isMonochromePositive } from './filmTypeOverride.js';
import { resolveAnalysisRegion } from '../analysis/analysisRegion.js';
import { createExactGeometry, windowEdits, overlayWindowEdits } from './provisionalPhoto.js';
import { estimateAutoWhiteBalance } from '../silvercore/analysis/autoWhiteBalance.js';
import { releaseOwnedPlanes } from '../runtime/planeRelease.js';

export function createWhiteBalanceSession({
  state, frameWantsAutoWhiteBalance,
  samples: {
    autoWbSampleKey, autoWbSampleFor, baseSizeSource, analysisRegionSample, getColorAnalysisSample
  },
  history: {
    getCropDetection, geometryRevision, isCurrentLoad, undoStack, redoStack, extractCurrentSettings
  },
  geometry: {
    effectiveGeometryAngle, sameCropRect, provisionalUnits, liveGeometry, windowFrameIntent,
    resolvePendingFrameEdits, renderGeometryChain, applyLensCorrectionWithSettings, lensSignatureOf
  },
  conversion: { convertFromCurrentSource, convertFrameOffMainThread, buildRouterSettings },
  editor: {
    updateWBSliders, updateGrayPointGuideUI, markCurrentFileDirty, updatePreview, scheduleFullUpdate
  }
}) {
  // Estimate gains from the freshly converted
  // positive so most images never need a manual gray-point click. Runs only
  // when a NEW positive is produced (processNegative) — never on preview
  // re-renders, core-control tweaks, dust updates, or undo restores — and
  // never once the user has sampled a gray point or touched the RGB gain
  // sliders. Low-confidence estimates apply nothing and leave the existing
  // gray-point guide nudging toward the manual click instead. Returns
  // whether it estimated.
  function automaticWhiteBalanceResult(processed, settings, context = null) {
    if (!frameWantsAutoWhiteBalance(settings)) return null;
    const meta = context ? context.meta : state.autoFrame.lastDiagnostics;
    if (meta?.analysisNeedsReview) return null;
    const reference = processed?.__analysisPreview;
    // The viewport-independent sample of this source (#248): the display
    // preview it replaces followed the window size, DPR and zoom.
    const wbSample = context ? context.wbSample : autoWbSampleFor(autoWbSampleKey());
    const positive = wbSample || (context ? processed : state.previewSourceImageData || state.processedImageData);
    const source = reference || positive;
    if (!source) return null;
    const roi = resolveAnalysisRegion({ ...settings, autoFrameMeta: meta }, context ? context.base : baseSizeSource());
    const estimate = settings.semanticMap ? estimateAutoWhiteBalance(wbSample || processed, { anchors: settings.semanticMap })
      : estimateAutoWhiteBalance(source, reference ? {} : analysisRegionSample(source, roi));
    if (estimate.confidence === 'low') {
      // Only clear a previous auto estimate; user-owned gains stay put.
      return settings.wbAutoConfidence && settings.wbAutoConfidence !== 'low'
        ? { wbR: 1, wbG: 1, wbB: 1, wbAutoConfidence: 'low', wbSemanticApplied: false }
        : { wbAutoConfidence: 'low' };
    }
    return { wbR: estimate.wbR, wbG: estimate.wbG, wbB: estimate.wbB, wbAutoConfidence: estimate.confidence };
  }

  async function maybeAutoWhiteBalance(processed, settings = state, isCurrent = () => true, measurement = null) {
    if (!isCurrent()) return;
    const context = { meta: settings === state ? state.autoFrame.lastDiagnostics : settings.autoFrameMeta,
      base: baseSizeSource(), wbSample: processed?.__wbSample || null };
    const result = automaticWhiteBalanceResult(processed, settings, context);
    // Keep the shared full-source event and its dispatch recipe. Historical
    // WB converts its own interpretation and inputs without adopting pixels.
    const detection = getCropDetection();
    const fullBaseEvent = () => state.provisional?.swapped && state.provisional.fullBaseWhiteBalanceToken === geometryRevision()
      ? state.provisional.fullBaseWhiteBalance : state.fullBaseFrameEdit?.whiteBalance;
    const event = detection?.whiteBalanceMeasurement || fullBaseEvent();
    const before = event?.pending && !event.measurement ? event.before : detection?.whiteBalance;
    const eventHit = event?.hit;
    const hit = detection?.token.hit || (eventHit && isCurrentLoad(eventHit.generation)
      && effectiveGeometryAngle(state.rotationAngle) === effectiveGeometryAngle(eventHit.geometry.rotationAngle)
      && Boolean(state.mirrored) === Boolean(eventHit.geometry.mirrored) && sameCropRect(state.cropRegion, eventHit.geometry.cropRegion)
      ? eventHit : null);
    const ownsHit = () => isCurrent() && (detection ? getCropDetection() === detection && detection.token.hit === hit
      : event === fullBaseEvent());

    function matchesCurrent(before, historical) {
      return Object.keys(before).every(key => settings[key] === before[key])
        && cropMeasurementInputsMatch(settings, historical);
    }
    async function measureHistorical(historical) {
      const frame = await convertFromCurrentSource(historical, { preview: true, wbSample: true });
      try {
        return automaticWhiteBalanceResult(frame, historical, { ...context, wbSample: frame?.__wbSample || null });
      } finally {
        releaseOwnedPlanes(frame, frame?.__wbSample, frame?.__analysisPreview);
      }
    }

    if (hit && before && (!hit.whiteBalance || event?.pending && !event.measurement) && frameWantsAutoWhiteBalance(before)) {
      const historySettings = { ...settings, ...before,
        filmBase: detection?.settings ? detection.settings.filmBase : settings.filmBase,
        semanticMap: detection?.settings ? detection.settings.semanticMap : settings.semanticMap,
        rollFrame: detection?.settings ? detection.settings.rollFrame : settings.rollFrame, autoFrameMeta: context.meta };
      const recipe = measurement ? { ...measurement.settings, ...before, ...cropMeasurementInputs(historySettings) }
        : provisionalUnits() ? whiteBalanceMeasurementSettings(historySettings) : null;
      const measured = measurement?.geometry ? { ...measurement, settings: recipe } : provisionalWhiteBalanceMeasurement(historySettings, recipe);
      const historyResult = matchesCurrent(before, historySettings) ? result : await measureHistorical(historySettings);
      if (historyResult && ownsHit()) {
        const wb = { before, inputs: cropMeasurementInputs(historySettings), result: historyResult, ...(measured ? { measurement: measured } : {}) };
        if (!hit.whiteBalance) hit.whiteBalance = wb;
        else (hit.whiteBalances ||= []).push(wb);
        if (event?.pending && !event.measurement) event.measurement = measured || {
          settings: recipe, intent: event.intent, settled: event.settled
        };
      }
    }
    if (result && hit && detection && ownsHit()) {
      const before = Object.fromEntries(Object.keys(detection.whiteBalance).map(key => [key, settings[key]]));
      const measured = measurement || provisionalWhiteBalanceMeasurement(settings);
      (hit.whiteBalances ||= []).push({ before, inputs: cropMeasurementInputs(settings), result, ...(measured ? { measurement: measured } : {}) });
    }
    // Entries captured between two pending edits can have no conversion
    // at completion. Measure each compatible WB/input recipe on this hit,
    // retaining dispatch controls and no historical pixel ownership.
    if (hit && detection && ownsHit()) {
      const attempted = new Set();
      for (;;) {
        const entry = [...undoStack, ...redoStack].find(entry => {
          const saved = entry.settings;
          if (saved?.cropDetectionToken !== detection.token || !detection.isFrame(saved)
            || !frameWantsAutoWhiteBalance(saved) || cropWhiteBalanceFor(saved, hit)) return false;
          const before = Object.fromEntries(Object.keys(detection.whiteBalance).map(key => [key, saved[key]]));
          return !attempted.has(JSON.stringify([before, cropMeasurementInputs(saved)]));
        });
        if (!entry || !ownsHit()) break;
        const before = Object.fromEntries(Object.keys(detection.whiteBalance).map(key => [key, entry.settings[key]]));
        const inputs = cropMeasurementInputs(entry.settings);
        attempted.add(JSON.stringify([before, inputs]));
        const historicalSettings = { ...settings, ...before, ...inputs, autoFrameMeta: context.meta };
        const recipe = measurement ? { ...measurement.settings, ...before, ...inputs }
          : provisionalUnits() ? whiteBalanceMeasurementSettings(historicalSettings) : null;
        const measured = measurement?.geometry ? { ...measurement, settings: recipe }
          : provisionalWhiteBalanceMeasurement(historicalSettings, recipe);
        const historicalResult = matchesCurrent(before, historicalSettings) ? result : await measureHistorical(historicalSettings);
        if (historicalResult && ownsHit()) (hit.whiteBalances ||= []).push({ before, inputs, result: historicalResult,
          ...(measured ? { measurement: measured } : {}) });
      }
    }
    // Measuring historical crops may have yielded to a change of colour
    // model. The current frame must still accept this automatic grey point.
    if (!result || !isCurrent() || !frameWantsAutoWhiteBalance(state)
      || filmInterpretationChanged(state, settings) || state.expiredEnabled !== settings.expiredEnabled
      || !cropMeasurementInputsMatch(state, settings)) return;
    if (provisionalUnits()) state.provisional.whiteBalanceMeasurement = measurement || provisionalWhiteBalanceMeasurement(settings);
    Object.assign(state, result);
    updateWBSliders();
    updateGrayPointGuideUI();
    if (result.wbAutoConfidence !== 'low') markCurrentFileDirty();
    return true;
  }

  function cropWhiteBalanceFor(settings, hit) {
    return [hit?.whiteBalance, ...(hit?.whiteBalances || [])].find(wb => wb
      && Object.keys(wb.before).every(key => settings[key] === wb.before[key])
      && (!wb.inputs || cropMeasurementInputsMatch(settings, wb.inputs)));
  }

  function cropMeasurementInputs(settings) {
    return Object.fromEntries(['filmBase', 'semanticMap', 'rollFrame'].map(key => [key, settings[key] ? structuredClone(settings[key]) : null]));
  }

  function cropMeasurementInputsMatch(a, b) {
    return ['filmBase', 'semanticMap', 'rollFrame'].every(key => JSON.stringify(a[key] || null) === JSON.stringify(b[key] || null));
  }

  // Auto WB runs on import/Apply, not core slider renders. Its recipe can
  // therefore differ from a history entry's: a late crop hit may measure
  // after an exposure edit, while a completed hit measured before it.
  // Keep that event's immutable recipe, geometry and frame intent, without
  // retaining any provisional pixels or recursively capturing history.
  function whiteBalanceMeasurementSettings(settings) {
    const recipe = extractCurrentSettings();
    if (settings !== state) for (const key of Object.keys(recipe)) {
      if (Object.hasOwn(settings, key)) recipe[key] = structuredClone(settings[key]);
    }
    if (provisionalUnits()) Object.assign(recipe, state.provisional.geometry.toExact({ ...liveGeometry(),
      ...Object.fromEntries(['rotationAngle', 'mirrored', 'cropRegion'].filter(key => Object.hasOwn(settings, key)).map(key => [key, settings[key]])) }));
    for (const key of ['wbR', 'wbG', 'wbB', 'wbAutoConfidence', 'filmType', 'positiveMode', 'positiveMonochrome', 'expiredEnabled',
      'grayPointSampled', 'wbUserOverride', 'wbSemanticApplied']) recipe[key] = settings[key];
    delete recipe.provisionalWhiteBalanceMeasurement;
    delete recipe.cropDetectionToken;
    delete recipe.fullBaseFrameEdit;
    return recipe;
  }

  function provisionalWhiteBalanceMeasurement(settings, capturedRecipe = null) {
    if (!provisionalUnits()) return null;
    const recipe = capturedRecipe || whiteBalanceMeasurementSettings(settings);
    return {
      settings: recipe, geometry: state.provisional.geometry.save(), live: liveGeometry(),
      intent: windowFrameIntent(state.provisional.settledSnapshot, recipe)
    };
  }

  function promoteWhiteBalanceMeasurement(measurement, provisional, base, settled) {
    if (!measurement) return null;
    if (measurement.pending) {
      if (measurement.measurement) return promoteWhiteBalanceMeasurement(measurement.measurement, provisional, base, settled);
      // Every matching live/history recipe shares the unresolved event.
      // The full-base hit supplies its actual recipe, even after a slider
      // edit; cancellation must not turn it into the preceding WB event.
      return measurement.fullBase ||= { pending: true, before: measurement.before, intent: measurement.intent, settled,
        previous: promoteWhiteBalanceMeasurement(measurement.previous, provisional, base, settled) };
    }
    const geometry = createExactGeometry({ size: provisional.size, fullSize: provisional.fullSize });
    geometry.restore(measurement.geometry, measurement.live);
    const edits = windowEdits(provisional.settledSnapshot, measurement.settings);
    if ('cropRegion' in edits) Object.assign(edits, geometry.rebase(base, measurement.live));
    // An event keeps the interpretation it measured, even when the full
    // import or a later window edit has chosen another one.
    const settings = overlayWindowEdits(settled, { ...edits,
      filmType: measurement.settings.filmType, positiveMode: measurement.settings.positiveMode,
      positiveMonochrome: isMonochromePositive(measurement.settings) });
    return { settings, intent: measurement.intent, settled };
  }

  // Reproduce the measurement on the full base without installing its
  // older controls or pixels. Usually its geometry is already installed;
  // another geometry is rendered off-state, with the same router/sample
  // path. The restore/swap barrier includes this work. User WB wins.
  async function restorePromotedWhiteBalance(measurement, isCurrent) {
    while (measurement?.pending) measurement = measurement.measurement || measurement.previous;
    if (!measurement) return;
    // Replay the saved event under its original interpretation. Eligibility
    // for installing a new grey point is checked separately on the live frame.
    const sameEvent = () => isCurrent() && !state.wbUserOverride && !state.grayPointSampled && !state.wbSemanticApplied
      && !filmInterpretationChanged(state, measurement.settings) && state.expiredEnabled === measurement.settings.expiredEnabled;
    if (!sameEvent()) return;
    // The event may precede this entry's controls. Its recipe stays its own;
    // adoption belongs to the entry that starts replay, unless its inputs
    // change during the off-state work and a newer measurement takes over.
    const inputs = cropMeasurementInputs(state);
    const liveLens = lensSignatureOf(state.lensCorrection);
    const ownsInputs = () => sameEvent() && cropMeasurementInputsMatch(state, inputs)
      && lensSignatureOf(state.lensCorrection) === liveLens;
    const base = state.loadedBaseImageData;
    if (!base) return;
    const sameFrame = effectiveGeometryAngle(state.rotationAngle) === effectiveGeometryAngle(measurement.settings.rotationAngle)
      && Boolean(state.mirrored) === Boolean(measurement.settings.mirrored)
      && sameCropRect(state.cropRegion, measurement.settings.cropRegion)
      && liveLens === lensSignatureOf(measurement.settings.lensCorrection);
    const settings = sameFrame ? { ...measurement.settings, autoFrameMeta: state.autoFrame.lastDiagnostics }
      : await resolvePendingFrameEdits({ settings: measurement.settings, pendingFrameEdit: { intent: measurement.intent } },
        measurement.settled, base, { isCurrent });
    if (!ownsInputs()) return;
    let processed, pixels, source;
    try {
      if (sameFrame) processed = await convertFromCurrentSource(settings, { preview: true, wbSample: true });
      else {
        pixels = await renderGeometryChain(base, settings, { isCurrent });
        if (!ownsInputs()) return;
        source = await applyLensCorrectionWithSettings(pixels, settings, { base, isCurrent: ownsInputs });
        if (!ownsInputs()) return;
        processed = await convertFrameOffMainThread({ imageData: source, settings: buildRouterSettings(settings, base),
          options: { preview: false, forceFullProcess: true, includeAnalysisPreview: true, analysisImageData: getColorAnalysisSample(settings, base) },
          wbSample: { fromSource: true, geometry: { sourceWidth: source.width, sourceHeight: source.height, k: 1 } } });
      }
      if (!ownsInputs() || !frameWantsAutoWhiteBalance(state)) return;
      const result = automaticWhiteBalanceResult(processed, settings, {
        meta: settings.autoFrameMeta, base, wbSample: processed?.__wbSample
      });
      if (!result) return;
      // A low estimate with no earlier auto estimate returns confidence
      // only. Retain this measurement's starting gains, not a newer auto
      // result the full swap may have measured at different core settings.
      Object.assign(state, { wbR: settings.wbR, wbG: settings.wbG, wbB: settings.wbB }, result);
      updateWBSliders();
      updateGrayPointGuideUI();
      updatePreview();
      scheduleFullUpdate();
    } finally {
      releaseOwnedPlanes(processed, processed?.__wbSample, processed?.__analysisPreview);
      if (source !== base) releaseOwnedPlanes(source);
      if (pixels !== base && pixels !== source) releaseOwnedPlanes(pixels);
    }
  }

  return {
    cropWhiteBalanceFor, cropMeasurementInputsMatch, restorePromotedWhiteBalance,
    whiteBalanceMeasurementSettings, provisionalWhiteBalanceMeasurement, maybeAutoWhiteBalance,
    cropMeasurementInputs, promoteWhiteBalanceMeasurement, automaticWhiteBalanceResult
  };
}
