import { isMonochromeFilm } from './filmTypeOverride.js';

export function mountSamplingGuide({
  state, usesSilverCoreConversion, getWorkspace, exitBeforeAfter, updateBeforeAfterButtonState, hideLoupe
}) {
  // Picking a grey only means something for a colour photo the engine balances.
  function updateGrayPointGuideUI() {
    const show = state.currentStep >= 3 && usesSilverCoreConversion(state) && !isMonochromeFilm(state);
    const button = document.getElementById('sampleWBBtn');
    if (!button) return;
    button.style.display = show ? '' : 'none';
    showPressed(button, 'whiteBalance');
  }

  function showPressed(button, mode) {
    if (!button) return;
    const on = state.samplingMode === mode;
    button.classList.toggle('active', on);
    button.setAttribute('aria-pressed', String(on));
  }

  function updateSamplingModeUI() {
    showPressed(document.getElementById('sampleBaseBtn'), 'filmBase');
    const cursor = state.samplingMode ? 'crosshair' : '';
    for (const id of ['canvas', 'glCanvas']) {
      const canvas = document.getElementById(id);
      if (canvas) canvas.style.cursor = cursor;
    }
    if (!state.samplingMode) hideLoupe();
    updateGrayPointGuideUI();
    getWorkspace()?.sync();
  }

  function resetFrontierGuideImageState() {
    state.frontierGuideAutoAppliedForImage = false;
    state.frontierGuideStep2ChoiceTouched = false;
  }

  // Pressed again, the button gives up: a phone has no Esc.
  function toggleSampling(mode) {
    exitBeforeAfter();
    state.samplingMode = state.samplingMode === mode ? null : mode;
    updateSamplingModeUI();
    updateBeforeAfterButtonState();
  }

  function startWhiteBalanceSampling() {
    if (state.processedImageData) toggleSampling('whiteBalance');
  }

  document.getElementById('stageHintCancel')?.addEventListener('click', () => { if (state.samplingMode) toggleSampling(state.samplingMode); });

  return { updateGrayPointGuideUI, resetFrontierGuideImageState, updateSamplingModeUI, toggleSampling, startWhiteBalanceSampling };
}
