import { writeDesktopBlob, pickWritableDestination } from './desktopExportWriter.js';
import { canUseBrowserZipStreaming } from './zipStoreWriter.js';

export function createExportDestinations({
  appAlert, platformInfo, getLocalizedText, isTauriRuntime
}) {
  function downloadBlobInBrowser(blob, fileName) {
    const link = document.createElement('a');
    link.download = fileName;
    link.href = URL.createObjectURL(blob);
    link.click();
    URL.revokeObjectURL(link.href);
  }


  function normalizeExportBlob(blob, mimeType = 'application/octet-stream') {
    if (!(blob instanceof Blob)) {
      throw new Error('Export payload is not a Blob.');
    }
    return blob.type ? blob : new Blob([blob], { type: mimeType });
  }

  function normalizeSaveResult(result) {
    return {
      saved: Boolean(result && result.saved),
      path: result && result.path ? result.path : null
    };
  }

  // Told before the picker reopens: Windows names its own setting, since
  // the refusal there is Controlled folder access far more often than a
  // read-only folder.
  function explainBlockedExportDestination() {
    return appAlert(platformInfo.os === 'windows'
      ? getLocalizedText('exportDestinationBlockedWindows', 'Windows blocked Negative Converter from saving to this folder. Choose another folder, or allow the app in Windows Security > Virus & threat protection > Ransomware protection > Allow an app through Controlled folder access.')
      : getLocalizedText('exportDestinationBlocked', 'Files cannot be saved to this folder. Choose another folder.'));
  }

  async function pickDesktopSavePath(fileName) {
    if (!isTauriRuntime()) return null;
    const { invoke } = window.__TAURI__.core;
    return pickWritableDestination(async () => {
      const path = await invoke('pick_export_file_path', { suggestedName: fileName });
      return typeof path === 'string' && path ? path : null;
    }, (path) => invoke('check_export_destination', { path }), explainBlockedExportDestination);
  }

  async function pickDesktopExportDirectory() {
    if (!isTauriRuntime()) return null;
    const { invoke } = window.__TAURI__.core;
    return pickWritableDestination(async () => {
      const path = await invoke('pick_export_directory');
      return typeof path === 'string' && path ? path : null;
    }, (directory) => invoke('check_export_destination', { directory }), explainBlockedExportDestination);
  }

  async function writeBlobToDesktopPath(blob, targetPath, mimeType = 'application/octet-stream', { onProgress = null, signal = null } = {}) {
    if (!isTauriRuntime()) {
      throw new Error('Desktop path writes require the Tauri runtime.');
    }

    const normalizedBlob = normalizeExportBlob(blob, mimeType);
    const result = await writeDesktopBlob(normalizedBlob, { path: targetPath }, window.__TAURI__.core.invoke, { onProgress, signal });
    return normalizeSaveResult(result);
  }

  async function writeBlobToDesktopDirectory(blob, directory, fileName, mimeType = 'application/octet-stream') {
    if (!isTauriRuntime()) {
      throw new Error('Desktop directory writes require the Tauri runtime.');
    }

    const normalizedBlob = normalizeExportBlob(blob, mimeType);
    const result = await writeDesktopBlob(normalizedBlob, { directory, suggestedName: fileName }, window.__TAURI__.core.invoke);
    return normalizeSaveResult(result);
  }

  async function saveBlob(blob, fileName, mimeType = 'application/octet-stream') {
    const normalizedBlob = normalizeExportBlob(blob, mimeType);
    if (isTauriRuntime()) {
      const path = await pickDesktopSavePath(fileName);
      if (!path) return { saved: false, path: null };
      return writeBlobToDesktopPath(normalizedBlob, path, mimeType);
    }

    downloadBlobInBrowser(normalizedBlob, fileName);
    // The browser takes the download from here: `name` is what it was offered as.
    return { saved: true, path: null, name: fileName };
  }

  function isBrowserSavePickerCancel(err) {
    return Boolean(err && (
      err.name === 'AbortError'
      || err.code === 20
    ));
  }

  async function createBrowserZipWritable(zipFileName) {
    if (!canUseBrowserZipStreaming(window)) {
      return null;
    }

    const handle = await window.showSaveFilePicker({
      suggestedName: zipFileName,
      types: [{
        description: 'ZIP archive',
        accept: { 'application/zip': ['.zip'] }
      }]
    });
    if (!handle || typeof handle.createWritable !== 'function') {
      return null;
    }

    return {
      fileName: handle.name || zipFileName,
      writable: await handle.createWritable()
    };
  }

  return {
    pickDesktopSavePath, writeBlobToDesktopPath, saveBlob, createBrowserZipWritable,
    isBrowserSavePickerCancel, pickDesktopExportDirectory, writeBlobToDesktopDirectory
  };
}
