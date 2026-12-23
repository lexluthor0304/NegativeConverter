import { writeDesktopBlob, pickWritableDestination } from './desktopExportWriter.js';
import { canUseBrowserZipStreaming, ZipDownloads, ZipStoreWriter } from './zipStoreWriter.js';

// Safari and Firefox read a download from its URL after the click has returned.
const DOWNLOAD_READ_MS = 40_000;
// What an archive gathered in memory may hold before it is handed over and the next one starts.
const ARCHIVE_BYTES = 1024 ** 3;
const PHONE_ARCHIVE_BYTES = 256 * 1024 ** 2;

export function createExportDestinations({
  appAlert, platformInfo, getLocalizedText, isTauriRuntime
}) {
  function downloadBlobInBrowser(blob, fileName) {
    const link = document.createElement('a');
    link.download = fileName;
    link.href = URL.createObjectURL(blob);
    link.click();
    // Chrome has taken the download by now; its files can be large and many.
    if (canUseBrowserZipStreaming(window)) URL.revokeObjectURL(link.href);
    else setTimeout(() => URL.revokeObjectURL(link.href), DOWNLOAD_READ_MS);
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

  /**
   * One archive for a whole roll in a browser: a file the person chose, written as the photos are ready,
   * or where a page cannot do that, a download. `picked` tells which. Closing the dialog throws AbortError.
   */
  async function openBrowserZip(zipFileName) {
    const stream = await createBrowserZipWritable(zipFileName);
    if (stream) return { picked: true, fileName: stream.fileName, writer: new ZipStoreWriter(stream.writable) };
    const phone = navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 700;
    return { picked: false, fileName: zipFileName, writer: new ZipDownloads(zipFileName, {
      limit: phone ? PHONE_ARCHIVE_BYTES : ARCHIVE_BYTES, save: downloadBlobInBrowser
    }) };
  }

  return {
    pickDesktopSavePath, writeBlobToDesktopPath, saveBlob, createBrowserZipWritable, openBrowserZip,
    isBrowserSavePickerCancel, pickDesktopExportDirectory, writeBlobToDesktopDirectory
  };
}
