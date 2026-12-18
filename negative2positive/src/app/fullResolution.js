import { loadRawImageData } from '../codecs/imageFileLoaders.js';
import { rememberImageDimensions } from '../codecs/imageDimensions.js';
import { sharedPlanesAvailable } from '../runtime/crossOriginIsolation.js';
import { showToast } from '../ui/toast.js';
import { TWO_STAGE_MIN_MP_DEFAULT, twoStageMinPixels, stageTwoStartMode, createExactGeometry } from './provisionalPhoto.js';

// One controller per editor. The controller owns admission, attempts,
// cancellation and the wait for exact pixels. The caller owns installing
// the full photo, replaying edits and refreshing the view.
export function createFullResolutionController({
  state, safeStorageGet, createPerfTrace, DEBUG_UI, getLocalizedText,
  isCurrentLoad, settleProvisionalPhoto, acceptFullMetadata,
  memory: { memoryBudget, createFrameClaim, decodeReservationBytes, memoryRuntime }
}) {
  // Two-stage RAW imports (#255)
  // ===========================================
  // A RAW the decode plan (rawDecodePlan) sends to two stages opens from a
  // reduced 16-bit LibRaw decode without the sensor-defect pass (stage 1)
  // while the exact full decode runs behind it (stage 2): together with
  // stage 1 where two LibRaw heaps fit (Chromium reporting 8 GB and 6
  // threads), otherwise as soon as stage 1's LibRaw worker is gone. Until
  // settleProvisionalPhoto has installed the full decode, the photo is
  // provisional:
  // - live geometry is in the stand-in's units and every settings object in
  //   full-resolution units: restoreSettings, extractCurrentSettings and the
  //   history convert at that boundary (state.provisional.geometry,
  //   provisionalPhoto.js);
  // - the stand-in's automatic analyses are held back (never persisted,
  //   learned or voted into the roll; no roll date, no semantic colour) and
  //   computed again on the full decode, where what the user changed in the
  //   window wins and everything else takes the full decode's values;
  // - exact consumers (exports, repairs, the flat field, roll analysis,
  //   settings sync) await ensureFullDecode(), which never hands them the
  //   stand-in; sessions and roll samples refuse it.
  // Leaving the photo aborts stage 2 with the activation (#243).
  const TWO_STAGE_MIN_MP_KEY = 'nc_two_stage_min_mp';
  const twoStageDiagnostics = { plans: [], stage1: [], stage2: [], swaps: 0, failures: 0, retries: 0, abandoned: 0, leftEarly: 0 };
  // ?debug=1 only (smoke): hold full decodes before they read the file, and
  // fail the next N of them.
  let fullDecodeHold = null;
  let failNextFullDecodes = 0;

  function twoStageMinPixelsSetting() {
    const params = new URLSearchParams(window.location.search);
    if (params.has('twoStageMinMp')) return twoStageMinPixels(params.get('twoStageMinMp'));
    return twoStageMinPixels(safeStorageGet(TWO_STAGE_MIN_MP_KEY) ?? TWO_STAGE_MIN_MP_DEFAULT);
  }

  function stageTwoMode(plan, fileBytes) {
    return stageTwoStartMode({
      plan, fileBytes, memory: memoryBudget.snapshot(),
      deviceMemory: navigator.deviceMemory,
      hardwareConcurrency: navigator.hardwareConcurrency,
      override: new URLSearchParams(window.location.search).get('twoStageMode')
    });
  }

  function noteTwoStagePlan(file, plan) {
    twoStageDiagnostics.plans.push({ file: file.name, ...plan });
    if (twoStageDiagnostics.plans.length > 64) twoStageDiagnostics.plans.shift();
    // A perf mark (?perf=1) per RAW open: which files take two stages.
    createPerfTrace('rawDecodePlan', { file: file.name, width: plan.width || 0, height: plan.height || 0 }).end({ stages: plan.stages });
    if (DEBUG_UI) console.info('[RAW] decode plan', file.name, plan);
  }

  function noteTwoStageEvent(list, entry) {
    list.push(entry);
    if (list.length > 64) list.shift();
    return entry;
  }

  // The exact decode of a two-stage import. `start()` begins it once (at
  // once where both stages fit, else on stage 1's LibRaw release);
  // `decoded()` is the current attempt. Its controller follows the
  // activation, so leaving the photo, or abandoning the record, disposes
  // its LibRaw and post-decode workers.
  function createFullDecode({ file, fileName, generation, signal, filmStats, plan }) {
    const abort = new AbortController();
    if (signal?.aborted) abort.abort(signal.reason);
    else signal?.addEventListener?.('abort', () => abort.abort(signal.reason), { once: true });
    const record = {
      file, fileName, generation, plan, filmStats, abort, mode: stageTwoMode(plan, file.size),
      status: 'waiting', started: false, attempt: null, error: null, rawMetadata: null,
      // The decoded full base from its return to the swap: no plane holds
      // it yet, so the memory ledger counts it with the open photo (#258).
      decodedImage: null,
      settle: null, exactPending: null, urgent: false, wake: null, waiters: []
    };
    abort.signal.addEventListener('abort', () => noteFullDecodeChange(record), { once: true });
    record.start = () => {
      if (record.started || abort.signal.aborted) return;
      record.started = true;
      beginFullDecodeAttempt(record);
    };
    record.decoded = () => {
      record.start();
      return record.attempt || Promise.reject(abort.signal.reason || new DOMException('The full decode was abandoned', 'AbortError'));
    };
    return record;
  }

  function beginFullDecodeAttempt(record) {
    record.status = 'running';
    record.error = null;
    record.decodedImage = null;
    const started = performance.now();
    const entry = noteTwoStageEvent(twoStageDiagnostics.stage2, { file: record.file.name, mode: record.mode, ms: null, failed: false });
    const attempt = (async () => {
      const signal = record.abort.signal;
      if (DEBUG_UI && fullDecodeHold) await fullDecodeHold.promise;
      if (signal.aborted) throw signal.reason;
      if (DEBUG_UI && failNextFullDecodes > 0) {
        failNextFullDecodes--;
        await new Promise(resolve => setTimeout(resolve, 50));
        throw new Error('Full decode failed (debug)');
      }
      // A second read of the file: nothing is copied on the main thread and
      // no buffer stays pinned in state.
      const buffer = await record.file.arrayBuffer();
      if (signal.aborted) throw signal.reason;
      // A foreground reservation of its own (#258), until the decode returns.
      const memoryClaim = createFrameClaim(record.file, {
        priority: 'foreground', signal, label: `full-resolution ${record.fileName}`, bytesFor: decodeReservationBytes
      });
      let image;
      try {
        image = await loadRawImageData(buffer, record.fileName, {
          sourceBlob: record.file,
          // A confirmed large mosaic must not silently promote the camera
          // JPEG to a 16-bit source if the full worker fails.
          requireSensor: Boolean(record.plan?.photometric),
          filmStats: record.filmStats,
          signal,
          sharedPlanes: sharedPlanesAvailable(),
          reserveDecode: size => memoryClaim.atDecode(size),
          ramBytes: memoryRuntime.ramBytes,
          onMetadata(meta) {
            record.rawMetadata = meta;
            acceptFullMetadata(record, meta);
          }
        });
        // The ledger counts the full base from its return, before this
        // reservation goes: releasing it admits the requests waiting in the
        // budget at once, against the ledger as it is then (#255 review
        // R2-057).
        if (image && record.attempt === attempt && record.status === 'running' && !signal.aborted) record.decodedImage = image;
      } finally {
        memoryClaim.release();
      }
      if (!image) throw new Error('The full decode returned no pixels');
      // Its decoded size seeds roll-analysis planning for header-less RAWs
      // of the same import (#252).
      rememberImageDimensions(record.file, image);
      return image;
    })();
    record.attempt = attempt;
    attempt.then(image => {
      if (record.attempt !== attempt || record.status !== 'running') return;
      entry.ms = Math.round(performance.now() - started);
      record.status = 'decoded';
      record.decodedImage = image;
      noteFullDecodeChange(record);
    }, error => {
      if (record.attempt !== attempt) return;
      entry.failed = true;
      if (record.abort.signal.aborted) return;
      failFullDecode(record, error, attempt);
    });
    return attempt;
  }

  function noteFullDecodeChange(record) {
    for (const resolve of record.waiters.splice(0)) resolve();
  }

  function nextFullDecodeChange(record) {
    return new Promise(resolve => record.waiters.push(resolve));
  }

  // Stage 2 failed (or its settings could not be installed): the photo stays
  // provisional, and the next exact consumer decodes again (ensureFullDecode).
  // `attempt` is the decode the failure belongs to; a newer one wins. A
  // concurrent stage 2 can fail before its stand-in is on screen (the
  // record is not state.fullDecode yet): the record keeps the failure and
  // beginProvisionalPhoto reports it. Dropped, it left the photo 'running'
  // for good, and an export waited forever.
  function failFullDecode(record, error, attempt = record.attempt) {
    if (record.attempt !== attempt || record.abort.signal.aborted) return;
    if (['abandoned', 'installed', 'failed'].includes(record.status)) return;
    record.status = 'failed';
    record.error = error;
    twoStageDiagnostics.failures++;
    console.warn('[RAW] full-resolution decode failed; the photo stays provisional:', error?.message || error);
    if (state.fullDecode === record) reportFullDecodeFailure();
    noteFullDecodeChange(record);
  }

  function reportFullDecodeFailure() {
    showToast(getLocalizedText('fullResolutionFailed', 'Full resolution could not be loaded; export will retry'), 6000);
  }

  function retryFullDecode(record) {
    twoStageDiagnostics.retries++;
    record.started = true;
    beginFullDecodeAttempt(record);
    startProvisionalSettle(record);
  }

  // loadFile, once the stand-in (or a single-stage decode, record null) is
  // the loaded base.
  function beginProvisionalPhoto(record, stageOne, generation, item) {
    state.fullDecode = record;
    state.rawDecodePending = Boolean(record);
    state.provisional = null;
    if (!record) return;
    const size = { width: stageOne.width, height: stageOne.height };
    // The loader has proved these units against an earlier full decode or
    // independent raw evidence. The planning header must not infer them
    // again. An unshrunk stand-in still needs stage 2's defect pass.
    const fullSize = stageOne.__fullSize ? { ...stageOne.__fullSize } : size;
    if (!stageOne.__decodeScale) console.info('[RAW] the stand-in came back at full size; the full decode still runs:', record.fileName);
    noteTwoStageEvent(twoStageDiagnostics.stage1, { file: record.file.name, width: size.width, height: size.height, scale: stageOne.__decodeScale || 1, mode: record.mode });
    const geometry = createExactGeometry({ size, fullSize });
    geometry.installed({ cropRegion: null, rotationAngle: 0, mirrored: false });
    state.provisional = {
      generation, item, record, size, fullSize, geometry,
      // The provisional pass's inputs and result (prepareStudioPhoto).
      start: null, settledSnapshot: null, passDone: null,
      // After the swap, until the conversion of the full decode lands.
      swapped: false, swapEdits: null, swapBaseline: null
    };
    // A concurrent stage 2 that failed while the stand-in decoded.
    if (record.status === 'failed') reportFullDecodeFailure();
  }

  // The photo is left (invalidatePhotoActivation) or replaced: its stage 2
  // is aborted and anyone waiting for it is released.
  function abandonFullDecode() {
    const record = state.fullDecode;
    state.fullDecode = null;
    state.provisional = null;
    state.rawDecodePending = false;
    if (!record || record.status === 'installed') return;
    record.status = 'abandoned';
    record.decodedImage = null;
    twoStageDiagnostics.abandoned++;
    record.abort.abort(new DOMException('The photo was left', 'AbortError'));
    noteFullDecodeChange(record);
  }

  // The photo on screen is exact: no stand-in, or its full decode installed
  // and converted.
  function currentPhotoExact() {
    return !state.fullDecode || state.fullDecode.status === 'installed';
  }

  /**
   * The barrier of every exact consumer: resolves true once the photo on
   * screen is its exact full decode, converted; false when the photo was
   * left meanwhile. A failed stage 2 is decoded once more (in the
   * foreground, behind the caller's overlay); a second failure throws. The
   * stand-in is never handed out.
   */
  async function ensureFullDecode({ reason = 'export' } = {}) {
    const record = state.fullDecode;
    if (!record || record.status === 'installed') return true;
    // A roll operation, an export and a tool can request the same source
    // while its retry is running. They must share the retry *and* failure.
    // A later user action may start a new group after this one finishes.
    if (record.exactPending) return record.exactPending;
    record.exactPending = waitForFullDecode(record, reason);
    try { return await record.exactPending; }
    finally { record.exactPending = null; }
  }

  async function waitForFullDecode(record, reason) {
    let retried = false;
    for (;;) {
      if (state.fullDecode !== record || record.status === 'abandoned' || record.abort.signal.aborted) return false;
      if (record.status === 'installed') return true;
      if (record.status === 'failed') {
        if (retried) {
          const error = new Error(getLocalizedText('fullResolutionFailed', 'Full resolution could not be loaded; export will retry'));
          error.code = 'FULL_DECODE_FAILED';
          error.cause = record.error;
          throw error;
        }
        retried = true;
        retryFullDecode(record);
      }
      if (DEBUG_UI) console.info('[RAW] waiting for the full decode:', reason);
      // Someone waits: the swap no longer waits for the input to go quiet.
      record.urgent = true;
      record.wake?.();
      record.start();
      startProvisionalSettle(record);
      await nextFullDecodeChange(record);
    }
  }

  // Exact consumers that act on the photo directly (brushes, flat field)
  // say why they wait.
  async function ensureFullDecodeWithNotice(reason) {
    if (currentPhotoExact()) return true;
    showToast(getLocalizedText('preparingFullResolution', 'Preparing full resolution…'), 2500);
    try {
      return await ensureFullDecode({ reason });
    } catch (error) {
      showToast(error?.message || String(error), 4000);
      return false;
    }
  }

  function startProvisionalSettle(record) {
    if (!record || state.fullDecode !== record || !state.provisional || state.provisional.record !== record) return null;
    if (record.settle) return record.settle;
    const generation = record.generation;
    const settle = settleProvisionalPhoto(record, generation).catch(error => {
      if (error?.name === 'AbortError' || state.fullDecode !== record || !isCurrentLoad(generation)) return;
      console.error('[RAW] could not install the full decode:', error);
      failFullDecode(record, error);
    }).finally(() => {
      if (record.settle === settle && record.status !== 'installed') record.settle = null;
    });
    record.settle = settle;
    return settle;
  }

  const rawDecodeControls = DEBUG_UI ? {
    failNextFullDecodes: (count = 1) => { failNextFullDecodes = Math.max(0, count | 0); },
    holdFullDecodes: () => {
      if (fullDecodeHold) return;
      let release;
      fullDecodeHold = { promise: new Promise(resolve => { release = resolve; }), release: () => release() };
    },
    releaseFullDecodes: () => {
      const hold = fullDecodeHold;
      fullDecodeHold = null;
      hold?.release();
    }
  } : {};

  return {
    twoStageDiagnostics, twoStageMinPixelsSetting, noteTwoStagePlan, createFullDecode, noteFullDecodeChange,
    beginProvisionalPhoto, abandonFullDecode, currentPhotoExact, ensureFullDecode, ensureFullDecodeWithNotice,
    startProvisionalSettle, rawDecodeControls
  };
}
