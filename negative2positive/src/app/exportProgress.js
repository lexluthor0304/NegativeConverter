import { summarizePathForUi } from './textUtils.js';
import { showToast } from '../ui/toast.js';

export function createExportProgress({
  isTauriRuntime, getInterpolatedText, hiddenJobs, hiddenJobPausedText, updateExportButtons, state,
  applyFolderPickerAvailability, getLocalizedText, appAlert
}) {
  const desktopBatchExportState = {
    active: false,
    current: 0,
    total: 0,
    percent: 0,
    fileName: '',
    targetDirectory: ''
  };

  function updateDesktopBatchExportUI() {
    const container = document.getElementById('headerExportProgress');
    const label = document.getElementById('headerExportProgressLabel');
    const file = document.getElementById('headerExportProgressFile');
    const fill = document.getElementById('headerExportProgressFill');
    if (!container || !label || !file || !fill) return;

    const show = isTauriRuntime() && desktopBatchExportState.active;
    container.classList.toggle('visible', show);
    container.setAttribute('aria-hidden', show ? 'false' : 'true');

    if (!show) {
      fill.style.width = '0%';
      file.textContent = '';
      label.textContent = getInterpolatedText(
        'desktopBatchExportProgress',
        { current: 0, total: 0 },
        'Exporting 0 / 0'
      );
      return;
    }

    label.textContent = hiddenJobs.paused ? hiddenJobPausedText() : getInterpolatedText(
      'desktopBatchExportProgress',
      {
        current: desktopBatchExportState.current,
        total: desktopBatchExportState.total
      },
      `Exporting ${desktopBatchExportState.current} / ${desktopBatchExportState.total}`
    );
    file.textContent = desktopBatchExportState.fileName || summarizePathForUi(desktopBatchExportState.targetDirectory);
    fill.style.width = `${Math.max(0, Math.min(100, desktopBatchExportState.percent || 0))}%`;
  }

  function setDesktopBatchExportState(patch = {}) {
    const wasActive = desktopBatchExportState.active;
    Object.assign(desktopBatchExportState, patch);
    updateDesktopBatchExportUI();
    if (wasActive !== desktopBatchExportState.active) {
      updateDesktopBatchExportControlLock();
    }
    if (wasActive !== desktopBatchExportState.active) {
      updateExportButtons();
    }
  }

  function resetDesktopBatchExportState() {
    setDesktopBatchExportState({
      active: false,
      current: 0,
      total: 0,
      percent: 0,
      fileName: '',
      targetDirectory: ''
    });
  }

  function setUploadLabelDisabled(label, disabled, inputId) {
    if (!label) return;
    label.classList.toggle('is-disabled', Boolean(disabled));
    label.setAttribute('aria-disabled', disabled ? 'true' : 'false');
    if (disabled) {
      label.removeAttribute('for');
      label.tabIndex = -1;
      return;
    }
    label.setAttribute('for', inputId);
    label.tabIndex = 0;
  }

  function isDesktopBatchExportLocked() {
    return (isTauriRuntime() && desktopBatchExportState.active) || Boolean(state.mobileRecoveryRestoring);
  }

  function updateDesktopBatchExportControlLock() {
    const locked = isDesktopBatchExportLocked();
    [
      'studioNewSession',
      'studioRestart',
      'selectAllBtn',
      'selectNoneBtn',
      'addMoreFilesBtn',
      'addFilesToolbarBtn',
      'clearFileListBtn',
      'saveSettingsBtn',
      'applyToSelectedBtn'
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.disabled = locked;
    });

    setUploadLabelDisabled(document.getElementById('uploadBtn'), locked, 'fileInput');
    if (locked) {
      setUploadLabelDisabled(document.getElementById('uploadFolderBtn'), true, 'folderInput');
    } else if (typeof applyFolderPickerAvailability === 'function') {
      applyFolderPickerAvailability();
    }
  }

  function handleSaveResult(result, {
    cancelledKey,
    cancelledFallback,
    savedPathKey,
    savedPathFallback,
    savedFileKey,
    savedFileFallback,
    browserSuccessKey,
    browserSuccessFallback,
    downloadKey,
    downloadFallback,
    toastDurationMs = 3500
  } = {}) {
    if (!result || !result.saved) {
      showToast(getLocalizedText(cancelledKey, cancelledFallback), toastDurationMs);
      return false;
    }

    if (result.path && savedFileKey) {
      const name = String(result.path).split(/[\\/]/).pop() || String(result.path);
      showToast(getInterpolatedText(savedFileKey, { name }, savedFileFallback), toastDurationMs);
    } else if (result.path && savedPathKey) {
      void appAlert(getInterpolatedText(savedPathKey, { path: result.path }, savedPathFallback));
    } else if (result.name && downloadKey) {
      showToast(getInterpolatedText(downloadKey, { name: result.name }, downloadFallback), toastDurationMs);
    } else if (browserSuccessKey) {
      showToast(getLocalizedText(browserSuccessKey, browserSuccessFallback), toastDurationMs);
    }

    return true;
  }

  return {
    updateDesktopBatchExportUI, isDesktopBatchExportLocked, handleSaveResult, setDesktopBatchExportState,
    desktopBatchExportState, resetDesktopBatchExportState, updateDesktopBatchExportControlLock
  };
}
