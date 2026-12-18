import { i18n } from './i18n.js';
import { AUTO_FRAME_FORMAT_RATIOS, AUTO_FRAME_DEFAULT_120_FORMATS } from '../analysis/autoFrameFormats.js';

export function createDetectionControls({
  state, getLocalizedText, getLanguage, getWorkspace, isDesktopBatchExportLocked, updateRollAnalysisUI,
  updateFlatFieldUI, updateLabMatchUI
}) {
  function normalizeAutoFrame120Options() {
    const map = state.autoFrame.allowed120Formats || {};
    const anyEnabled = AUTO_FRAME_DEFAULT_120_FORMATS.some(fmt => map[fmt] !== false);
    if (!anyEnabled) {
      map['6x6'] = true;
    }
    AUTO_FRAME_DEFAULT_120_FORMATS.forEach(fmt => {
      if (typeof map[fmt] !== 'boolean') {
        map[fmt] = true;
      }
    });
    state.autoFrame.allowed120Formats = map;
  }

  function updateAutoFrameConfigUI() {
    const enabledInput = document.getElementById('autoFrameEnabledInput');
    const autoApplyInput = document.getElementById('autoFrameAutoApplyInput');
    const formatSelect = document.getElementById('autoFrameFormatSelect');
    const lowSelect = document.getElementById('autoFrameLowConfidenceSelect');
    const optionsContainer = document.getElementById('autoFrame120Options');
    if (!enabledInput || !autoApplyInput || !formatSelect || !lowSelect) return;

    normalizeAutoFrame120Options();
    enabledInput.checked = Boolean(state.autoFrame.enabled);
    autoApplyInput.checked = Boolean(state.autoFrame.autoApplyHighConfidence);
    const rotate180Input = document.getElementById('autoFrameRotate180Input');
    if (rotate180Input) rotate180Input.checked = Boolean(state.autoFrame.rotate180Default);
    formatSelect.value = state.autoFrame.formatPreference || 'auto';
    lowSelect.value = state.autoFrame.lowConfidenceBehavior || 'suggest';
    AUTO_FRAME_DEFAULT_120_FORMATS.forEach(format => {
      const option = document.getElementById('autoFrame120_' + format.replace(/\D/g, ''));
      if (option) option.checked = state.autoFrame.allowed120Formats[format] !== false;
    });
    if (optionsContainer) {
      optionsContainer.style.opacity = formatSelect.value === '135' ? '0.55' : '1';
    }
  }

  function formatDetectedFormatLabel(formatKey) {
    if (!formatKey || formatKey === 'unknown') return 'unknown';
    if (formatKey === '135') return '135';
    if (String(formatKey).startsWith('120-')) return formatKey.replace('120-', '120 ');
    return String(formatKey);
  }

  function formatAppliedModeLabel(mode) {
    const normalized = mode === 'crop' || mode === 'rotateOnly' ? mode : 'none';
    if (normalized === 'crop') {
      return getLocalizedText('autoFrameModeCrop', 'Crop');
    }
    if (normalized === 'rotateOnly') {
      return getLocalizedText('autoFrameModeRotateOnly', 'Rotate only');
    }
    return getLocalizedText('autoFrameModeNone', 'None');
  }

  function updateAutoFrameDiagnosticsUI() {
    const box = document.getElementById('autoFrameDiagnosticsBox');
    if (!box) return;
    const diag = state.autoFrame.lastDiagnostics;
    if (!diag) {
      box.style.display = 'none';
      box.textContent = '';
      return;
    }
    const template = i18n[getLanguage()].autoFrameDiagnostics
      || 'Detection: method {method} | format {format} | confidence {confidence}';
    const appliedMode = diag.appliedMode || (diag.rotateOnly ? 'rotateOnly' : 'none');
    box.textContent = template
      .replace('{method}', String(diag.method || 'unknown'))
      .replace('{format}', formatDetectedFormatLabel(diag.detectedFormat))
      .replace('{confidence}', Number.isFinite(diag.confidence) ? diag.confidence.toFixed(2) : '0.00')
      .replace('{mode}', formatAppliedModeLabel(appliedMode));
    box.style.display = 'block';
    box.dataset.angle = String(state.rotationAngle || 0);
  }

  function applyAutoFrameConfigFromUI() {
    const enabledInput = document.getElementById('autoFrameEnabledInput');
    const autoApplyInput = document.getElementById('autoFrameAutoApplyInput');
    const formatSelect = document.getElementById('autoFrameFormatSelect');
    const lowSelect = document.getElementById('autoFrameLowConfidenceSelect');

    if (enabledInput) state.autoFrame.enabled = Boolean(enabledInput.checked);
    if (autoApplyInput) state.autoFrame.autoApplyHighConfidence = Boolean(autoApplyInput.checked);
    const rotate180Input = document.getElementById('autoFrameRotate180Input');
    if (rotate180Input) state.autoFrame.rotate180Default = Boolean(rotate180Input.checked);
    if (formatSelect) state.autoFrame.formatPreference = ['135', '120', '135-standard'].includes(formatSelect.value) || Object.hasOwn(AUTO_FRAME_FORMAT_RATIOS, formatSelect.value) ? formatSelect.value : 'auto';
    if (lowSelect) {
      const value = lowSelect.value;
      state.autoFrame.lowConfidenceBehavior = (value === 'rotateOnly' || value === 'ignore') ? value : 'suggest';
    }

    state.autoFrame.allowed120Formats = Object.fromEntries(AUTO_FRAME_DEFAULT_120_FORMATS.map(format => [
      format, document.getElementById('autoFrame120_' + format.replace(/\D/g, ''))?.checked !== false
    ]));
    normalizeAutoFrame120Options();
    updateAutoFrameConfigUI();
    updateAutoFrameButtons();
    getWorkspace()?.sync();
  }

  function updateAutoFrameButtons() {
    const currentBtn = document.getElementById('autoFrameBtn');
    const selectedBtn = document.getElementById('autoFrameSelectedBtn');
    if (!currentBtn || !selectedBtn) return;

    const stepReady = !state.cropping && !document.body.dataset.studioBusy && !isDesktopBatchExportLocked();
    currentBtn.disabled = !state.originalImageData || !state.autoFrame.enabled || !stepReady;
    const selectedCount = state.fileQueue.filter(f => f.selected).length;
    selectedBtn.disabled = !state.autoFrame.enabled || selectedCount < 1 || !stepReady;
    updateAutoFrameConfigUI();
    updateRollAnalysisUI();
    updateFlatFieldUI();
    updateLabMatchUI();
  }

  return {
    updateAutoFrameConfigUI, updateAutoFrameDiagnosticsUI, updateAutoFrameButtons,
    applyAutoFrameConfigFromUI
  };
}
