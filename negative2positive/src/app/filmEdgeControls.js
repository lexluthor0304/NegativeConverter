import { applyInterpretationPatch, filmEdgeChoice, filmTypeChoiceOf, filmTypeFieldsOfChoice } from './filmTypeOverride.js';
import { showToast } from '../ui/toast.js';
import { rotatedDimensions } from '../pipeline/imageGeometry.js';
import { sanitizeFilmEdgeForSettings, formatFilmEdgeFrames } from '../analysis/filmEdgeReader.js';
import { loadDxFilmTable, describeDxFilm, shortFilmName } from '../analysis/dxFilmDatabase.js';
import { sanitizeFilmBaseForSettings } from '../analysis/filmBaseDetection.js';
import { loadFilmPresets } from '../silvercore/engine/filmPresetsLoader.js';

export function mountFilmEdgeControls({
  state, updateMetadataUI, getInterpolatedText, getLocalizedText, syncSprocketEdgeSettingsUI,
  requiresFilmBase, pushUndo, setFilmTypeButtons, setStep2Mode, suggestStep2Mode, updateFilmModeUI,
  applyFilmPresetSettingsToState, markCurrentFileDirty, updateSlidersFromState,
  remeasureExpiredAfterRetype, usesSilverCoreConversion, scheduleSilverSourceRefresh,
  schedulePreviewUpdate, updateFilmBasePreview
}) {
  // ===========================================
  // Film edge: perforation lanes, DX edge barcode, rebate film base
  // ===========================================
  // Mirrors applyFilmPresetSettingsToState for a detached settings object.
  async function applyFilmPresetToSettings(settings, presetId) {
    const filmPresets = await loadFilmPresets();
    const preset = filmPresets[presetId];
    if (!preset || !preset.settings) return false;
    const s = preset.settings;
    settings.coreFilmPreset = presetId;
    if (s.enhancedProfile) settings.coreEnhancedProfile = s.enhancedProfile;
    const fields = { saturation: 'coreSaturation', glow: 'coreGlow', fade: 'coreFade', shadows: 'coreShadows', highlights: 'coreHighlights', blacks: 'coreBlacks', whites: 'coreWhites' };
    for (const [from, to] of Object.entries(fields)) if (s[from] !== undefined) settings[to] = s[from];
    return true;
  }

  function rebateFilmBaseForSettings(filmBase) {
    return sanitizeFilmBaseForSettings({ ...filmBase, method: 'rebate', confidence: 0.92, precision: 8 });
  }

  // Mirroring flips the crop box across the rotated frame. Only the frame's
  // width is needed, so no pixels are rotated for it.
  function mirrorCropForRotatedFrame(source, next) {
    if (!next.cropRegion) return;
    const frame = Math.abs(next.rotationAngle || 0) > 0.001
      ? rotatedDimensions(source.width, source.height, next.rotationAngle) : source;
    next.cropRegion = { ...next.cropRegion, left: frame.width - next.cropRegion.left - next.cropRegion.width };
  }

  // Folds a read of the rebate (runImportDetections: { result }, or null
  // when the reader failed) into `settings`, after any auto-frame result,
  // whose geometry the mirror flip follows. Returns { settings, toast } or
  // null when there was nothing to read. Sets the roll date as a side
  // effect (unless `rollDate` is false: a stand-in's read, #255). With
  // applyDefaults the detected stock also sets the film type
  // (B&W or slide film from the database). The matched preset and the
  // rebate film base are only offered, through the Film edge buttons:
  // applying both on import cost 0.7 stop and cooled the render on a real
  // Ultra Max strip against the border auto-detect with no preset.
  async function mergeImportFilmEdge(source, settings, read, { applyDefaults = true, rollDate = true } = {}) {
    if (!source || settings.filmEdge?.checked || !read) return null;
    applyDefaults = applyDefaults && settings.filmTypeSource !== 'manual';
    const result = read.result;
    if (result?.text && !result.dx) {
      const text = result.text;
      const next = { ...settings, filmEdge: sanitizeFilmEdgeForSettings({ ...text, found: true, shortName: text.filmName, text: text.text }) };
      if (rollDate && applyDefaults && text.year && !state.rollMetadata.date) { state.rollMetadata.date = String(text.year); updateMetadataUI(); }
      if (applyDefaults && text.filmKind) {
        Object.assign(next, applyInterpretationPatch(next, { filmType: text.filmKind,
          filmTypeSource: 'auto', filmTypeConfidence: 'high', filmTypeReason: 'edge-text' }));
      }
      if (!next.frameMetadata?.frameNumber && text.frameNumber) next.frameMetadata = { ...next.frameMetadata, frameNumber: text.frameNumber };
      if (applyDefaults && text.mirrorDetected && !settings.mirrored) {
        next.mirrored = true;
        mirrorCropForRotatedFrame(source, next);
      }
      return { settings: next, toast: getInterpolatedText('filmEdgeTextDetected', { text: text.text, frame: text.frameNumber || '' }, `Film edge: ${text.text} ${text.frameNumber || ''}`) };
    }
    if (!result?.found || !result.dx) {
      return { settings: { ...settings, filmEdge: sanitizeFilmEdgeForSettings({ found: false }) }, toast: null };
    }
    let table = null;
    try { table = await loadDxFilmTable(); }
    catch (error) { console.warn('DX film table unavailable:', error); }
    const description = describeDxFilm(result.dx.dx1, result.dx.dx2, table);
    const record = {
      found: true,
      text: result.text?.text, frameNumber: result.text?.frameNumber, mirrorDetected: result.text?.mirrorDetected,
      dx1: result.dx.dx1,
      dx2: result.dx.dx2,
      votes: result.dx.votes,
      total: result.dx.total,
      filmName: description?.primaryName || null,
      shortName: description?.primaryName ? shortFilmName(description.primaryName) : null,
      names: description?.names || [],
      filmKind: description?.filmKind || null,
      presetId: description?.presetId || null,
      frames: result.dx.frames,
      filmBase: result.filmBase,
      pxPerMm: result.geometry?.pxPerMm,
      angleDeg: result.geometry?.angleDeg,
      axis: result.geometry?.axis,
      polarity: result.polarity
    };
    const next = { ...settings };
    // Clear marks on a dense rebate belong to slide film (or to a border the
    // app rendered itself); a colour-negative DX number read that way is
    // contradictory, so it is shown but not applied automatically.
    // On B&W film they are its edge print after reversal processing: the
    // frame is a B&W positive (filmTypeOverride.js isMonochromePositive).
    const reversal = filmEdgeChoice(record) === 'bwPositive';
    const contradictory = record.polarity === 'light' && record.filmKind !== 'positive' && !reversal;
    if (applyDefaults && !contradictory && record.filmKind) {
      const fields = filmTypeFieldsOfChoice(filmEdgeChoice(record));
      record.appliedFilmType = filmTypeChoiceOf(fields) !== filmTypeChoiceOf(next);
      Object.assign(next, applyInterpretationPatch(settings, { ...fields,
        filmTypeSource: 'auto', filmTypeConfidence: 'high', filmTypeReason: 'dx' }));
    }
    if (applyDefaults && result.text?.mirrorDetected && !settings.mirrored) {
      next.mirrored = true;
      mirrorCropForRotatedFrame(source, next);
    }
    next.filmEdge = sanitizeFilmEdgeForSettings(record);
    if (!next.frameMetadata?.frameNumber && record.frameNumber) next.frameMetadata = { ...next.frameMetadata, frameNumber: record.frameNumber };
    const dx = `${record.dx1}-${record.dx2}`;
    const name = record.shortName || record.filmName;
    let toast = name
      ? getInterpolatedText('filmEdgeToastDetected', { name, dx }, `Detected ${name} (DX ${dx})`)
      : getInterpolatedText('filmEdgeToastUnknown', { dx }, `Read DX ${dx}; no matching film in the database`);
    if (!contradictory && !reversal && (record.presetId || record.filmBase)) toast += getLocalizedText('filmEdgeToastSuggest', '; its preset and rebate film base are under Film edge');
    return { settings: next, toast };
  }

  function updateFilmEdgeUI() {
    // "Auto" in the edge-style list names the film this photo was found to be.
    syncSprocketEdgeSettingsUI();
    const group = document.getElementById('filmEdgeGroup');
    const status = document.getElementById('filmEdgeStatus');
    const applyBtn = document.getElementById('applyFilmEdgePresetBtn');
    const baseBtn = document.getElementById('useFilmEdgeBaseBtn');
    if (!group || !status || !applyBtn || !baseBtn) return;
    const edge = state.filmEdge;
    if (!edge?.checked || !state.originalImageData) {
      group.style.display = 'none';
      return;
    }
    group.style.display = '';
    if (!edge.found) {
      status.textContent = getLocalizedText('filmEdgeStatusNone', 'No DX edge code found on the rebate.');
      applyBtn.style.display = 'none';
      baseBtn.style.display = 'none';
      return;
    }
    const dx = edge.dxNumber || (edge.dx1 !== null && edge.dx2 !== null ? `${edge.dx1}-${edge.dx2}` : '');
    const name = edge.filmName || edge.shortName;
    const parts = [
      edge.text && !dx ? edge.text : name
        ? getInterpolatedText('filmEdgeStatusDetected', { dx, name }, `DX ${dx} · ${name}`)
        : getInterpolatedText('filmEdgeStatusUnknown', { dx }, `DX ${dx} (not in the film database)`)
    ];
    if (edge.frameNumber) parts.push(edge.frameNumber);
    if (edge.year) parts.push(String(edge.year));
    if (edge.frames?.length) {
      parts.push(getInterpolatedText('filmEdgeStatusFrames', { frames: formatFilmEdgeFrames(edge.frames) }, `frames ${formatFilmEdgeFrames(edge.frames)}`));
    }
    if (edge.total > 1) {
      parts.push(getInterpolatedText('filmEdgeStatusVotes', { votes: String(edge.votes), total: String(edge.total) }, `${edge.votes}/${edge.total} codes agree`));
    }
    status.textContent = parts.join(' · ');
    const canApply = Boolean(edge.presetId) || Boolean(edge.filmKind && filmEdgeChoice(edge) !== filmTypeChoiceOf(state));
    applyBtn.style.display = canApply ? '' : 'none';
    baseBtn.style.display = edge.filmBase && requiresFilmBase() ? '' : 'none';
  }

  async function applyDetectedFilmToCurrent() {
    const edge = state.filmEdge;
    if (!edge?.found || !state.originalImageData) return;
    pushUndo('filmEdgeApply');
    const target = filmEdgeChoice(edge);
    const filmTypeChanged = Boolean(target) && target !== filmTypeChoiceOf(state);
    if (filmTypeChanged) {
      Object.assign(state, applyInterpretationPatch(state, filmTypeFieldsOfChoice(target)));
      setFilmTypeButtons(state.filmType);
      if (requiresFilmBase()) setStep2Mode(suggestStep2Mode());
      else updateFilmModeUI();
    }
    if (edge.presetId && (!edge.filmKind || edge.filmKind === state.filmType)) {
      state.frontierGuideStep2ChoiceTouched = true;
      await applyFilmPresetSettingsToState(edge.presetId);
    }
    state.filmEdge = { ...edge, appliedPreset: Boolean(edge.presetId), appliedFilmType: true };
    markCurrentFileDirty();
    updateSlidersFromState();
    updateFilmEdgeUI();
    const label = edge.shortName || edge.filmName || edge.dxNumber;
    showToast(getInterpolatedText('filmEdgeAppliedPreset', { name: label }, `Applied the ${label} preset.`));
    if (filmTypeChanged) remeasureExpiredAfterRetype();
    if (usesSilverCoreConversion(state)) scheduleSilverSourceRefresh({ commit: true });
    else schedulePreviewUpdate();
  }

  function useFilmEdgeBaseForCurrent() {
    const edge = state.filmEdge;
    if (!edge?.found || !edge.filmBase || !requiresFilmBase()) return;
    pushUndo('filmEdgeBase');
    state.filmBase = rebateFilmBaseForSettings(edge.filmBase);
    state.filmBaseSet = true;
    state.filmEdge = { ...edge, appliedFilmBase: true };
    updateFilmBasePreview();
    markCurrentFileDirty();
    updateFilmEdgeUI();
    showToast(getLocalizedText('filmEdgeAppliedBase', 'Film base taken from the unexposed rebate.'));
    scheduleSilverSourceRefresh({ immediate: true });
  }

  document.getElementById('applyFilmEdgePresetBtn')?.addEventListener('click', () => { void applyDetectedFilmToCurrent(); });
  document.getElementById('useFilmEdgeBaseBtn')?.addEventListener('click', useFilmEdgeBaseForCurrent);

  return {
    updateFilmEdgeUI, mergeImportFilmEdge
  };
}
