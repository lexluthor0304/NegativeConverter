import { summarizePathForUi } from './textUtils.js';
import { sentences } from './wording.js';
import { showToast } from '../ui/toast.js';

export function createExportProgress({
  isTauriRuntime, getInterpolatedText, hiddenJobs, hiddenJobPausedText, updateExportButtons, state,
  applyFolderPickerAvailability, getLocalizedText, getLanguage, toCheck, showToCheck, lensMissing = () => false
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
      'studioAdd'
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

  /** One photo: the file it made, or the download the browser took. A dialog that was closed says nothing. */
  function reportSaved(result, file = null) {
    const name = result?.path ? String(result.path).split(/[\\/]/).pop() || String(result.path) : result?.name;
    if (result?.saved && name) {
      const plain = lensMissing(file);
      showToast(plain ? getInterpolatedText('exportSavedWithoutLens', { name }, '{name} was exported, but without lens correction.')
        : getInterpolatedText(result.path ? 'exportSavedFile' : 'exportDownloadStarted', { name }, result.path ? 'Saved {name}' : 'Download started: {name}'), plain ? 8000 : 0, { kind: 'export' });
    } else if (result?.stopped) {
      showToast(getLocalizedText('exportSaveCancelled', 'Save canceled. No file was written.'), 0, { kind: 'export' });
    }
  }

  /** A roll, in one notice: how many photos went where, how many did not, how many nobody has looked at yet. */
  function reportRoll({ successCount = 0, failCount = 0, cancelled = false }, { items, place, name = '' }) {
    if (items.length === 1 && successCount === 1 && name) {
      reportSaved({ saved: true, name }, items[0].file);
      return;
    }
    const plain = items.filter(item => lensMissing(item.file)).length;
    const review = items.length > 1 && successCount ? toCheck(items) : 0;
    showToast(sentences([
      cancelled && getLocalizedText('exportStopped', 'Export canceled.'),
      successCount && getInterpolatedText('exportedTo', { count: successCount, place }, '{count} {photo|photos} exported to {place}.'),
      failCount && getInterpolatedText('exportedFailed', { count: failCount }, '{count} could not be exported.'),
      plain && getInterpolatedText('exportedWithoutLens', { count: plain }, '{count} {was|were} exported without lens correction.'),
      review && getInterpolatedText('exportedToCheck', { count: review }, '{count} of them {is|are} still to check.')
    ].filter(Boolean), getLanguage()), failCount || review || plain ? 8000 : 0, {
      kind: 'export',
      action: review ? { id: 'review', label: getLocalizedText('reviewShow', 'Show them'), onClick: showToCheck } : null
    });
  }

  return {
    updateDesktopBatchExportUI, isDesktopBatchExportLocked, reportSaved, reportRoll, setDesktopBatchExportState,
    desktopBatchExportState, resetDesktopBatchExportState, updateDesktopBatchExportControlLock
  };
}
