import { yieldTaskForJob } from '../runtime/yieldToPaint.js';
import { detectFilmType } from '../analysis/filmTypeDetection.js';
import { showToast } from '../ui/toast.js';
import { pinRawColour, RAW_COLOUR_CAMERA, RAW_COLOUR_SRGB } from '../codecs/rawColour.js';
import { scanCellName } from '../analysis/scanCellPlanes.js';
import { cellCurvesRecord } from '../analysis/scanCellDevelop.js';
import { createScanClient } from './scanJobClient.js';
import { parentForCell, scanSource, virtualPicture } from './scanSources.js';
import { createMultiShotMergeJob, createMultiShotProgress, multiShotFitsBudget, estimateMultiShotWorkerBytes } from './multiShotWorkerClient.js';
import { MultiShotError, describeMultiShotError } from '../pipeline/multiShotErrors.js';
import { attachMetadataToBlob } from './exportMetadata.js';
import { imagePixelsForBatch } from '../codecs/imageDimensions.js';

export function createMultiShotControls({
  memoryBudget, memoryLedger, getInterpolatedText, mobileRecovery, imageDataToBlob, state,
  loadFileToImageData, addFilesToQueue, lowMemoryPhotoDevice, fieldTransferOf, queueItemHash,
  isDesktopBatchExportLocked, getStudioWorkspace, showBatchProgress, getLocalizedText,
  persistCurrentFileSettings, appAlert, scheduleAutomaticRollImport, switchToFile, ensureOpenCvReady,
  coveredMemoryClaim, setScanBusy
}) {
  // ===========================================
  // Multi-shot merge (camera scanning)
  // ===========================================
  const MULTI_SHOT_MAX = 5;

  // Space left for the complete merge, including planes held by its worker.
  function multiShotBudgetBytes() {
    return Math.max(0, memoryBudget.budget - memoryLedger.retained());
  }

  function setBatchProgressCancel(onCancel) {
    const button = document.getElementById('batchProgressCancel');
    if (!button) return;
    button.hidden = !onCancel;
    button.onclick = onCancel ? () => onCancel() : null;
  }

  function showMultiShotProgress(view, names) {
    document.getElementById('batchProgressFill').style.width = `${Math.round(view.fraction * 100)}%`;
    if (view.key) document.getElementById('batchProgressText').textContent = getInterpolatedText(view.key, view.params, view.fallback);
    document.getElementById('batchProgressCurrent').textContent = Number.isInteger(view.index) ? names[view.index] || '' : '';
  }

  const scanCellCurves = new Map();

  // Native mobile recovery saves a real PNG for each picture so the
  // existing binary checkpoint protocol can restore it independently.
  async function scanCellFile(client, hint, parent, { signal, skipEmpty = false } = {}) {
    const curves = scanCellCurves.get(hint.develop?.curves);
    if (hint.virtual && !mobileRecovery) {
      if (skipEmpty && !await client.run({ op: 'cut', hint, mode: 'probe' })) return null;
      return virtualPicture(parent, hint, curves);
    }
    const picture = await client.run({ op: 'cut', hint, curves, mode: skipEmpty ? 'split' : 'render' });
    if (!picture) return null;
    const frame = { width: picture.width, height: picture.height, data: new Uint8ClampedArray(0), __image16: picture };
    const blob = await attachMetadataToBlob(await imageDataToBlob(frame, 'png', null, 16, null, null, { signal }), 'png', null);
    return new File([blob], scanCellName(hint.parent.name, hint.index, hint.count), {
      type: 'image/png', lastModified: (Number(parent.lastModified) || 0) + hint.index
    });
  }

  // A queue item of a cut picture: a developed one is a positive to edit.
  function adoptScanCell(item, hint) {
    if (!hint) return;
    item.scanCell = hint;
    if (hint.develop) item.filmTypeOverride = { filmType: 'positive', positiveMode: 'edit', positiveMonochrome: hint.develop.monochrome === true };
  }

  async function restoreScanCells(project, hashes) {
    const queued = new Set(hashes.values());
    const wanted = new Map();
    for (const entry of project.files) {
      const cell = entry.scanCell;
      if (!cell || (entry.hash && queued.has(entry.hash))) continue;
      const parent = parentForCell(cell, project.files, state.fileQueue, hashes);
      if (!parent) continue;
      if (!wanted.has(parent)) wanted.set(parent, []);
      wanted.get(parent).push(cell);
    }
    if (!wanted.size) return;
    for (const value of Array.isArray(project.roll?.cellCurves) ? project.roll.cellCurves : []) {
      const curves = cellCurvesRecord(value);
      if (curves) scanCellCurves.set(curves.id, curves);
    }
    const files = []; const hints = new Map();
    for (const [parent, cells] of wanted) {
      const client = mobileRecovery || cells.some(cell => !cell.virtual) ? createScanClient() : null;
      try {
        const record = project.files.find(entry => !entry.scanCell && (entry.hash ? entry.hash === hashes.get(parent.file)
          : entry.name === parent.file.name && entry.size === parent.file.size));
        pinRawColour(parent.file, record?.rawColour === RAW_COLOUR_CAMERA ? RAW_COLOUR_CAMERA : RAW_COLOUR_SRGB);
        if (client) await client.run({ op: 'source', image: scanSource(await loadFileToImageData(parent.file, { rawChroma: true })) });
        for (const cell of cells) {
          const file = await scanCellFile(client, cell, parent.file);
          if (file) { files.push(file); hints.set(file, cell); }
        }
      } catch (error) {
        console.warn('The pictures of a scan could not be cut again:', parent.file.name, error);
      } finally { client?.dispose(); }
      await yieldTaskForJob();
    }
    for (const item of addFilesToQueue(files, { automaticRoll: false })) adoptScanCell(item, hints.get(item.file));
  }

  async function cutScans(scans, { client, abort, trim, develop, progress, files, hints }) {
    const types = [], sampled = [];
    const budgetBytes = (lowMemoryPhotoDevice() ? 96 : 192) * 1024 ** 2;
    for (const [index, item] of scans.entries()) {
      progress(0.4 * index / scans.length, item.file.name);
      let image;
      try {
        image = await loadFileToImageData(item.file, { halfSize: true, signal: abort.signal, rawChroma: true });
      } catch (error) {
        // In a headless batch, leave bad files unsplit for the per-file error report.
        if (state.headlessBatch && !abort.signal.aborted) continue;
        throw error;
      }
      sampled.push(item);
      types.push(item.settings?.filmType || item.filmTypeOverride?.filmType || detectFilmType(image).filmType);
      const options = { transfer: fieldTransferOf(item.file), count: scans.length, budgetBytes };
      await client.run({ op: 'sample', index: sampled.length - 1, image: image.__image16 || { width: image.width, height: image.height, data: image.data }, options });
      await yieldTaskForJob();
    }
    if (!sampled.length) return;
    const result = await client.run({ op: 'analyse', types });
    if (result) {
      const { found, pictures, film, rollType, curves, rollBase } = result;
      if (curves) scanCellCurves.set(curves.id, curves);
      let done = 0;
      for (const [i, item] of sampled.entries()) {
        const layout = found.scans[i];
        if (!layout.cells.length) continue;
        const hash = await queueItemHash(item);
        const image = await loadFileToImageData(item.file, { signal: abort.signal, rawChroma: true });
        const options = { layout, film: film[i], rollType: develop ? rollType : null, rollBase,
          transfer: fieldTransferOf(item.file), curveId: curves?.id || null };
        const cells = await client.run({ op: 'source', image: scanSource(image), options });
        for (const cell of cells) {
          progress(0.4 + 0.6 * done++ / pictures, item.file.name);
          const hint = { ...cell, trim, virtual: !mobileRecovery, parent: { name: item.file.name, size: item.file.size, hash } };
          const file = await scanCellFile(client, hint, item.file, { signal: abort.signal, skipEmpty: true });
          abort.signal.throwIfAborted();
          if (file) { files.push(file); hints.set(file, hint); }
        }
        await client.run({ op: 'source', image: null });
        await yieldTaskForJob();
      }
    }
    abort.signal.throwIfAborted();
  }

  async function agentSplit(scans) {
    const files = [], hints = new Map(), abort = new AbortController();
    const client = createScanClient(abort.signal);
    try {
      await cutScans(scans, { client, abort, trim: 0, develop: true, progress() {}, files, hints });
      return files.map(file => ({ file, hint: hints.get(file) }));
    } finally { client.dispose(); }
  }

  // Several pictures on one scan (scanCells.js, docs/scan-cells.md): the
  // selected scans are searched together for the lines that divide them,
  // and every picture gets its own editable recipe. Only native mobile
  // recovery needs a PNG. The scans stay in the queue, deselected.
  async function splitSelectedScans() {
    if (document.body.dataset.studioBusy || state.cropping || isDesktopBatchExportLocked()) return;
    const scans = state.fileQueue.filter((item) => item.selected && !item.scanCell);
    if (!scans.length) return;
    setScanBusy(true);
    document.body.dataset.studioBusy = 'true';
    getStudioWorkspace()?.sync();
    const abort = new AbortController();
    let uiOpen = true;
    const closeUi = () => {
      if (!uiOpen) return;
      uiOpen = false;
      abort.abort();
      setBatchProgressCancel(null);
      showBatchProgress(false);
      setScanBusy(false);
      delete document.body.dataset.studioBusy;
      getStudioWorkspace()?.sync();
    };
    setBatchProgressCancel(closeUi);
    showBatchProgress(true);
    const progress = (done, name) => {
      if (!uiOpen) return;
      document.getElementById('batchProgressFill').style.width = `${Math.round(done * 100)}%`;
      document.getElementById('batchProgressText').textContent = getLocalizedText('scanCellsProgress', 'Finding the pictures on each scan');
      document.getElementById('batchProgressCurrent').textContent = name || '';
    };
    const files = []; const hints = new Map();
    let failure = null;
    const client = createScanClient(abort.signal);
    const trim = Number(document.getElementById('studioSplitTrim').value) / 100;
    const develop = document.getElementById('studioSplitDevelop').checked;
    try {
      persistCurrentFileSettings({ silent: true, force: true });
      await cutScans(scans, { client, abort, trim, develop, progress, files, hints });
    } catch (error) {
      failure = error;
    } finally {
      closeUi();
    }
    if (failure) {
      if (failure.name === 'AbortError') return;
      console.error('Splitting the scans failed:', failure);
      void appAlert(getLocalizedText('scanCellsFailed', 'The scans could not be split into pictures.'));
      return;
    }
    if (!files.length) {
      void appAlert(getLocalizedText('scanCellsNone', 'No dividing lines were found on the selected scans, so nothing was split.'));
      return;
    }
    const imported = addFilesToQueue(files, { automaticRoll: false });
    if (imported.length) for (const item of scans) item.selected = false;
    for (const item of imported) adoptScanCell(item, hints.get(item.file));
    // Pictures cut from positives are a roll to analyse; developed ones are done.
    const undeveloped = imported.filter((item) => !item.scanCell?.develop);
    if (undeveloped.length >= 3) scheduleAutomaticRollImport(undeveloped);
    showToast(getInterpolatedText('scanCellsDone', { count: String(imported.length), scans: String(new Set(files.map((file) => hints.get(file).parent.name)).size) },
      `${imported.length} pictures cut from ${scans.length} scan(s)`), 3600);
    const index = state.fileQueue.findIndex((item) => item === imported[0]);
    if (index >= 0) await switchToFile(index);
  }

  // Aligns the selected shots to the first one, merges them in linear light
  // and adds the result to the queue as a 16-bit PNG, opened and selected in
  // place of its sources. Alignment, warps, merge and encoding run in a
  // disposable worker (multiShotWorkerClient.js); the page only decodes.
  async function mergeSelectedShots(mode = 'average') {
    if (document.body.dataset.studioBusy || state.cropping || isDesktopBatchExportLocked()) return;
    const selectedItems = state.fileQueue.filter((item) => item.selected);
    if (selectedItems.length < 2 || selectedItems.length > MULTI_SHOT_MAX) return;
    const memoryText = () => getLocalizedText('multiShotMemory', 'These shots are too large to merge with the memory available. Merge fewer shots or close other apps.');
    setScanBusy(true);
    document.body.dataset.studioBusy = 'true';
    getStudioWorkspace()?.sync();
    const abort = new AbortController();
    let job = null;
    let reservation = null;
    let pendingDecode = null;
    let uiOpen = true;
    const closeUi = () => {
      if (!uiOpen) return;
      uiOpen = false;
      abort.abort();
      setBatchProgressCancel(null);
      showBatchProgress(false);
      setScanBusy(false);
      delete document.body.dataset.studioBusy;
      getStudioWorkspace()?.sync();
    };
    // Cancel withdraws a queued reservation, aborts decoder workers and
    // prevents late native image decodes from copying pixels into a canvas.
    setBatchProgressCancel(() => { job?.cancel(); closeUi(); });
    showBatchProgress(true);
    let result = null; let decodeSkipped = 0; let failure = null;
    try {
      // Refuse before the first decode; keep one claim for all worker planes,
      // warps and encoding until disposal, even after each frame is posted.
      const pixels = await Promise.all(selectedItems.map((item) => imagePixelsForBatch(item.file)));
      abort.signal.throwIfAborted();
      if (!multiShotFitsBudget(pixels, multiShotBudgetBytes())) throw new MultiShotError('memory', memoryText());
      reservation = await memoryBudget.reserve(estimateMultiShotWorkerBytes(pixels), {
        priority: 'user', signal: abort.signal, label: 'multi-shot merge'
      });
      abort.signal.throwIfAborted();
      const names = selectedItems.map((item) => item.file.name);
      const progress = createMultiShotProgress(selectedItems.length);
      job = createMultiShotMergeJob({
        mode,
        onProgress: (event) => { if (uiOpen) showMultiShotProgress(progress.update(event), names); },
        // Only when the module worker cannot start: the same pipeline on
        // this thread, yielding between merge bands.
        createInlineProcessor: async ({ post, signal }) => {
          if (!(await ensureOpenCvReady())) return null;
          const { createMultiShotWorkerProcessor } = await import('../workers/multiShotWorkerProcessor.js');
          return createMultiShotWorkerProcessor({ post, signal, pause: () => new Promise((resolve) => setTimeout(resolve, 0)) });
        }
      });
      persistCurrentFileSettings({ silent: true, force: true });
      for (let i = 0; i < selectedItems.length; i++) {
        const item = selectedItems[i];
        if (uiOpen) showMultiShotProgress(progress.update({ stage: 'decode', index: i }), names);
        // The merge reservation covers the loader too; no nested claim may
        // wait on memory held by this same merge.
        const memoryClaim = coveredMemoryClaim();
        try {
          pendingDecode = loadFileToImageData(item.file, { claim: memoryClaim, signal: abort.signal })
            .then((imageData) => ({ imageData }), (error) => ({ error }));
          const decoded = await Promise.race([
            pendingDecode,
            job.failed
          ]);
          pendingDecode = null;
          if (decoded.error) {
            if (decoded.error.name === 'AbortError') throw decoded.error;
            console.warn('Multi-shot decode failed for', item.file.name, decoded.error);
            decodeSkipped++;
            continue;
          }
          let imageData = decoded.imageData;
          decoded.imageData = null;
          await job.addFrame(i, imageData);
          imageData = null;
        } finally {
          memoryClaim.release();
        }
      }
      if (job.framesPosted >= 2) result = await job.merge();
    } catch (error) {
      failure = error;
    } finally {
      job?.dispose();
      closeUi();
      // A native ImageBitmap decode cannot be interrupted. The UI closes
      // immediately, but its accounting must outlive a losing decode in
      // the race above until the loader closes/discards the late bitmap.
      const held = reservation;
      if (pendingDecode) void pendingDecode.then(() => held?.release(), () => held?.release());
      else held?.release();
    }
    if (failure) {
      const { code, message } = failure instanceof MultiShotError ? failure : describeMultiShotError(failure);
      if (code === 'cancelled' || failure.name === 'AbortError') return;
      if (code === 'memory') {
        console.warn('Multi-shot merge ran out of memory:', message);
        void appAlert(memoryText());
      } else if (code === 'opencv') {
        void appAlert(getLocalizedText('multiShotOpenCv', 'Alignment needs OpenCV, which could not be loaded.'));
      } else {
        console.error('Multi-shot merge failed:', failure);
        void appAlert(getLocalizedText('multiShotFailed', 'The selected shots could not be aligned, so nothing was merged.'));
      }
      return;
    }
    if (!result?.blob) {
      void appAlert(getLocalizedText('multiShotFailed', 'The selected shots could not be aligned, so nothing was merged.'));
      return;
    }
    // The worker encoded exactly what the 16-bit PNG export writes; the page
    // adds the sRGB iCCP chunk, as imageDataToBlob does.
    const blob = await attachMetadataToBlob(result.blob, 'png', null);
    const used = result.used;
    const skipped = decodeSkipped + result.skipped;
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
    const name = `merged-${mode}-${stamp}.png`;
    const file = new File([blob], name, { type: 'image/png', lastModified: Date.now() });
    for (const item of selectedItems) item.selected = false;
    addFilesToQueue([file]);
    let message = getInterpolatedText('multiShotDone', { count: String(used), name }, `Merged ${used} shots into ${name}`);
    if (skipped) message += ' · ' + getInterpolatedText('multiShotSkipped', { count: String(skipped) }, `${skipped} shot(s) could not be aligned and were skipped`);
    showToast(message, 3600);
    const index = state.fileQueue.findIndex((item) => item.file === file);
    if (index >= 0) await switchToFile(index);
  }

  return {
    scanCellCurves, restoreScanCells, splitSelectedScans, mergeSelectedShots, agentSplit, adoptScanCell
  };
}
