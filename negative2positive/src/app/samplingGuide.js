import { isMonochromeFilm } from './filmTypeOverride.js';
import { loadFilmPresets } from '../silvercore/engine/filmPresetsLoader.js';

export function mountSamplingGuide({
  state, usesSilverCoreConversion, syncAllSelectsFromState, syncSliderFromState, getLocalizedText,
  getWorkspace, exitBeforeAfter, updateBeforeAfterButtonState, hideLoupe
}) {
  function isGrayPointGuideAvailable() {
    return state.currentStep >= 3
      && usesSilverCoreConversion(state)
      && !isMonochromeFilm(state);
  }

  async function applyFilmPresetSettingsToState(presetId) {
    const nextPresetId = String(presetId || 'none');
    state.coreFilmPreset = nextPresetId;
    if (nextPresetId === 'none') {
      syncAllSelectsFromState();
      return false;
    }

    const filmPresets = await loadFilmPresets();
    const preset = filmPresets[nextPresetId];
    if (!preset || !preset.settings) {
      syncAllSelectsFromState();
      return false;
    }

    const s = preset.settings;
    if (s.enhancedProfile) {
      state.coreEnhancedProfile = s.enhancedProfile;
    }
    if (s.saturation !== undefined) {
      state.coreSaturation = s.saturation;
    }
    if (s.glow !== undefined) {
      state.coreGlow = s.glow;
    }
    if (s.fade !== undefined) {
      state.coreFade = s.fade;
    }
    if (s.shadows !== undefined) {
      state.coreShadows = s.shadows;
    }
    if (s.highlights !== undefined) {
      state.coreHighlights = s.highlights;
    }
    if (s.blacks !== undefined) {
      state.coreBlacks = s.blacks;
    }
    if (s.whites !== undefined) {
      state.coreWhites = s.whites;
    }

    syncAllSelectsFromState();
    [
      'coreSaturation',
      'coreGlow',
      'coreFade',
      'coreShadows',
      'coreHighlights',
      'coreBlacks',
      'coreWhites'
    ].forEach(syncSliderFromState);
    return true;
  }

  function updateGrayPointGuideUI() {

    const show = isGrayPointGuideAvailable();
    const isActive = state.samplingMode === 'whiteBalance';
    const headerBtn = document.getElementById('headerGrayPointBtn');
    const sampleBtn = document.getElementById('sampleWBBtn');
    const guideSection = document.getElementById('grayPointGuideSection');
    const guideCard = document.getElementById('grayPointGuideCard');
    const guideTitle = document.getElementById('grayPointGuideTitle');
    const guideBody = document.getElementById('grayPointGuideBody');
    const guideHint = document.getElementById('grayPointGuideHint');

    if (headerBtn) {
      headerBtn.style.display = show ? 'inline-flex' : 'none';
      headerBtn.disabled = !state.processedImageData;
      headerBtn.classList.toggle('active', isActive);
      headerBtn.classList.toggle('done', !isActive && Boolean(state.grayPointSampled));
      const labelKey = isActive
        ? 'grayPointHeaderSampling'
        : (state.grayPointSampled ? 'grayPointHeaderResample' : 'sampleWB');
      headerBtn.textContent = getLocalizedText(labelKey, getLocalizedText('sampleWB', 'Sample Gray Point'));
    }

    if (sampleBtn) {
      sampleBtn.style.display = show ? 'inline-flex' : 'none';
      sampleBtn.classList.toggle('active', isActive);
    }

    if (guideSection) {
      guideSection.style.display = show ? 'block' : 'none';
    }
    if (!show) return;

    // Three resting states: auto WB applied (calm, info tone), manual sample
    // done, or the default nudge toward clicking a gray point. The active
    // sampling state overrides all of them.
    const autoApplied = !state.grayPointSampled && ['high', 'medium'].includes(state.wbAutoConfidence);
    if (guideCard) {
      guideCard.classList.toggle('is-active', isActive);
      guideCard.classList.toggle('is-auto', !isActive && autoApplied);
    }
    const stateKey = (suffix, fallbackKey) => {
      if (isActive) return `grayPointGuideActive${suffix}`;
      if (autoApplied) return `grayPointGuideAuto${suffix}`;
      return fallbackKey;
    };
    if (guideTitle) {
      guideTitle.textContent = getLocalizedText(
        stateKey('Title', 'grayPointGuideTitle'),
        'Find a neutral gray point'
      );
    }
    if (guideBody) {
      guideBody.textContent = getLocalizedText(
        stateKey('Body', 'grayPointGuideBody'),
        'Sample a neutral gray area to refine white balance.'
      );
    }
    if (guideHint) {
      guideHint.textContent = getLocalizedText(
        stateKey('Hint', 'grayPointGuideHint'),
        'Click the image directly after starting gray-point sampling.'
      );
    }
  }

  function updateSamplingModeUI() {
    const sampleBaseBtn = document.getElementById('sampleBaseBtn');
    if (sampleBaseBtn) {
      sampleBaseBtn.classList.toggle('active', state.samplingMode === 'filmBase');
    }

    const cursor = state.samplingMode ? 'crosshair' : '';
    const canvasEl = document.getElementById('canvas');
    const glCanvasEl = document.getElementById('glCanvas');
    if (canvasEl) canvasEl.style.cursor = cursor;
    if (glCanvasEl) glCanvasEl.style.cursor = cursor;
    if (!state.samplingMode) {
      hideLoupe();
    }
    updateGrayPointGuideUI();
    getWorkspace()?.sync();
  }

  function resetFrontierGuideImageState() {
    state.frontierGuideAutoAppliedForImage = false;
    state.frontierGuideStep2ChoiceTouched = false;
  }

  function startWhiteBalanceSampling() {
    if (!state.processedImageData) return;
    exitBeforeAfter();
    state.samplingMode = 'whiteBalance';
    updateSamplingModeUI();
    updateBeforeAfterButtonState();
  }

  document.getElementById('headerGrayPointBtn')?.addEventListener('click', startWhiteBalanceSampling);

  return {
    updateGrayPointGuideUI, resetFrontierGuideImageState, updateSamplingModeUI,
    startWhiteBalanceSampling, applyFilmPresetSettingsToState
  };
}
