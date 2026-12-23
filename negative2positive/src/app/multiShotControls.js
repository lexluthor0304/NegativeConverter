import { yieldTaskForJob } from '../runtime/yieldToPaint.js';
import { detectFilmType } from '../analysis/filmTypeDetection.js';
import { cutsOfPictures, picturesOf } from '../analysis/pictureCuts.js';
import { showToast } from '../ui/toast.js';
import { pinRawColour } from '../codecs/rawColour.js';
import { levelsInCut, scanCellName } from '../analysis/scanCellPlanes.js';
import { cellCurvesRecord } from '../analysis/scanCellDevelop.js';
import { createScanClient } from './scanJobClient.js';
import { keepScanColour, parentForCell, scanSource, virtualPicture } from './scanSources.js';
import { createMultiShotMergeJob, createMultiShotProgress, multiShotFitsBudget, estimateMultiShotWorkerBytes } from './multiShotWorkerClient.js';
import { MultiShotError, describeMultiShotError } from '../pipeline/multiShotErrors.js';
import { attachMetadataToBlob } from './exportMetadata.js';
import { imagePixelsForBatch, knownImageDimensions } from '../codecs/imageDimensions.js';
import { sanitizeFilmTypeOverride } from './filmTypeOverride.js';
import { sentences } from './wording.js';

export function createMultiShotControls({
  memoryBudget, memoryLedger, getInterpolatedText, mobileRecovery, imageDataToBlob, state,
  loadFileToImageData, addFilesToQueue, lowMemoryPhotoDevice, fieldTransferOf, queueItemHash,
  isDesktopBatchExportLocked, getStudioWorkspace, showBatchProgress, getLocalizedText, getLanguage,
  persistCurrentFileSettings, appAlert, scheduleAutomaticRollImport, switchToFile, ensureOpenCvReady,
  coveredMemoryClaim, setScanBusy, leaveOut, runImportDetections, getCurrentQueueItem, removeQueueItems, scheduleProjectRecovery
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
    return keepScanColour(new File([blob], scanCellName(hint.parent.name, hint.index, hint.count), {
      type: 'image/png', lastModified: (Number(parent.lastModified) || 0) + hint.index
    }), parent, hint);
  }

  // A queue item of a cut picture: a developed one is a positive to edit, any other is on the
  // film a person said its scan is.
  function adoptScanCell(item, hint, scan = null) {
    if (!hint) return;
    item.scanCell = hint;
    const said = sanitizeFilmTypeOverride(scan?.settings?.filmTypeSource === 'manual' ? scan.settings : scan?.filmTypeOverride);
    if (hint.develop) item.filmTypeOverride = { filmType: 'positive', positiveMode: 'edit', positiveMonochrome: hint.develop.monochrome === true };
    else if (said) item.filmTypeOverride = said;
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
        pinRawColour(parent.file, record?.rawColour, record?.rawColourPending, record?.scanChannels);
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

  // What each scan is cut into: a map to its `{ file, hint }`. The pictures of a strip
  // (stripPictures.js) were seen when the scan was read, or are looked for now. With `grid`, the
  // scans that are no strip are searched together for the lines between pictures that touch
  // (scanCells.js), and their pictures are cut `trim` inside those and developed.
  async function cutScans(scans, { client, abort, trim = 0, develop = true, grid = false, progress = () => {} }) {
    const signal = abort.signal, cut = new Map(scans.map(item => [item, []])), sampled = [], types = [];
    const budgetBytes = (lowMemoryPhotoDevice() ? 96 : 192) * 1024 ** 2;
    const decode = (item, options) => loadFileToImageData(item.file, { ...options, signal, rawChroma: true });
    const make = async (item, cells, options, made = () => {}) => {
      const parent = { name: item.file.name, size: item.file.size, hash: await queueItemHash(item) };
      for (const cell of cells) {
        made();
        const hint = { ...cell, virtual: !mobileRecovery, parent }, file = await scanCellFile(client, hint, item.file, { signal, ...options });
        signal.throwIfAborted();
        if (file) cut.get(item).push({ file, hint });
      }
    };
    for (const [index, item] of scans.entries()) {
      progress((grid ? 0.4 : 1) * index / scans.length, item.file.name);
      const transfer = fieldTransferOf(item.file);
      const read = item.settings?.autoFrameMeta;
      let pictures = picturesOf(read), size = pictures && knownImageDimensions(item.file), image = null;
      if (!size) {
        try {
          image = await decode(item, { halfSize: true });
        } catch (error) {
          // In a headless batch, leave bad files unsplit for the per-file error report.
          if (state.headlessBatch && !signal.aborted) continue;
          throw error;
        }
        size = image.__fullSize || image;
        if (!read) pictures = (await runImportDetections(image, { silent: true, signal })).detection?.result?.pictures ?? null;
      }
      if (pictures) {
        if (mobileRecovery) await client.run({ op: 'source', image: scanSource(await decode(item)) });
        await make(item, cutsOfPictures(pictures, size).map(({ rect, corners }, at) => ({ rect, transfer, trim: 0,
          picture: { corners, clear: pictures[at].clear && levelsInCut(pictures[at].clear, transfer) }, index: at + 1, count: pictures.length })));
        if (mobileRecovery) await client.run({ op: 'source', image: null });
      } else if (grid) {
        sampled.push(item);
        types.push(item.settings?.filmType || item.filmTypeOverride?.filmType || detectFilmType(image).filmType);
        await client.run({ op: 'sample', index: sampled.length - 1, image: image.__image16 || { width: image.width, height: image.height, data: image.data },
          options: { transfer, count: scans.length, budgetBytes } });
      }
      await yieldTaskForJob();
    }
    const result = sampled.length ? await client.run({ op: 'analyse', types }) : null;
    if (result) {
      const { found, pictures, film, rollType, curves, rollBase } = result;
      if (curves) scanCellCurves.set(curves.id, curves);
      let done = 0;
      for (const [i, item] of sampled.entries()) {
        const layout = found.scans[i];
        if (!layout.cells.length) continue;
        const options = { layout, film: film[i], rollType: develop ? rollType : null, rollBase,
          transfer: fieldTransferOf(item.file), curveId: curves?.id || null };
        const cells = await client.run({ op: 'source', image: scanSource(await decode(item)), options });
        await make(item, cells.map(cell => ({ ...cell, trim })), { skipEmpty: true }, () => progress(0.4 + 0.6 * done++ / pictures, item.file.name));
        await client.run({ op: 'source', image: null });
        await yieldTaskForJob();
      }
    }
    signal.throwIfAborted();
    return cut;
  }

  async function agentSplit(scans) {
    const abort = new AbortController(), client = createScanClient(abort.signal);
    try {
      return [...(await cutScans(scans, { client, abort, grid: true })).values()].flat();
    } finally { client.dispose(); }
  }

  /**
   * Makes a photo of each picture on these scans (docs/scan-cells.md), as recipes: only native
   * mobile recovery needs a file. The scans stay in the list, left out of the roll, and the note
   * takes it all back. `grid`, `trim`, `develop`: see cutScans.
   */
  async function splitScans(scans, options = {}) {
    if (!scans.length || document.body.dataset.studioBusy || state.cropping || isDesktopBatchExportLocked()) return;
    const shown = getCurrentQueueItem(), abort = new AbortController();
    setScanBusy(true);
    document.body.dataset.studioBusy = 'true';
    getStudioWorkspace()?.sync();
    let uiOpen = true;
    // A strip that was read is cut at once: no panel comes and goes for it.
    const slow = setTimeout(() => showBatchProgress(true), 250);
    const closeUi = () => {
      if (!uiOpen) return;
      uiOpen = false;
      abort.abort();
      clearTimeout(slow);
      setBatchProgressCancel(null);
      showBatchProgress(false);
      setScanBusy(false);
      delete document.body.dataset.studioBusy;
      getStudioWorkspace()?.sync();
    };
    setBatchProgressCancel(closeUi);
    const progress = (done, name) => {
      if (!uiOpen) return;
      document.getElementById('batchProgressFill').style.width = `${Math.round(done * 100)}%`;
      document.getElementById('batchProgressText').textContent = getLocalizedText('scanCellsProgress', 'Finding the pictures on each scan');
      document.getElementById('batchProgressCurrent').textContent = name || '';
    };
    let cut = null;
    try {
      persistCurrentFileSettings({ silent: true, force: true });
      cut = await cutScans(scans, { ...options, client: createScanClient(abort.signal), abort, progress });
    } catch (error) {
      if (error.name === 'AbortError') return;
      console.error('Splitting the scans failed:', error);
      void appAlert(getLocalizedText('scanCellsFailed', 'The scans could not be split into pictures.'));
      return;
    } finally {
      closeUi();
    }
    const found = scans.filter(scan => cut.get(scan).length);
    if (!found.length) {
      showToast(getLocalizedText('scanCellsNone', 'No gaps between pictures were found, so nothing was split.'));
      return;
    }
    const from = new Map(found.flatMap(scan => cut.get(scan).map(({ file, hint }) => [file, { hint, scan }])));
    const photos = addFilesToQueue([...from.keys()], { automaticRoll: false });
    if (!photos.length) return;
    for (const item of photos) adoptScanCell(item, from.get(item.file).hint, from.get(item.file).scan);
    leaveOut(found);
    // Pictures as the scan has them are a roll to analyse; developed ones are done.
    const undeveloped = photos.filter(item => !item.scanCell.develop);
    if (undeveloped.length >= 3) scheduleAutomaticRollImport(undeveloped);
    showToast(getInterpolatedText('scanCellsDone', { count: photos.length, scans: found.length }, `${photos.length} pictures cut from ${found.length} scan(s)`), 8000, {
      kind: 'split', action: { id: 'undoSplit', label: getLocalizedText('undo', 'Undo'), onClick: async () => {
        if (isDesktopBatchExportLocked()) return;
        leaveOut(found, false);
        await removeQueueItems(photos, shown);
        scheduleProjectRecovery();
      } }
    });
    const index = state.fileQueue.indexOf(photos[0]);
    if (index >= 0) await switchToFile(index);
    return photos;
  }

  // Aligns the selected shots to the first one, merges them in linear light
  // and adds the result to the queue as a 16-bit PNG, opened in place of its
  // sources, which are left out of the roll. Alignment, warps, merge and encoding run in a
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
    leaveOut(selectedItems);
    addFilesToQueue([file]);
    showToast(sentences([
      getInterpolatedText('multiShotDone', { count: String(used), name }, `${used} shots became ${name}.`),
      skipped && getInterpolatedText('multiShotSkipped', { count: String(skipped) }, `${skipped} did not line up and were left out.`),
    ], getLanguage()), 3600);
    const index = state.fileQueue.findIndex((item) => item.file === file);
    if (index >= 0) await switchToFile(index);
  }

  return {
    scanCellCurves, restoreScanCells, splitScans, mergeSelectedShots, agentSplit, adoptScanCell
  };
}
