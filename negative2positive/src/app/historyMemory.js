import { backingBuffers } from './photoSessionCache.js';
import { isLargeImage } from '../runtime/imageMemoryBudget.js';
import { yieldTaskForJob } from '../runtime/yieldToPaint.js';
import { compactDustSteps, runSteps } from './dustColdState.js';

export function createHistoryMemory({
  SNAPSHOT_REF_KEYS, state, undoStack, redoStack, repairStamps, getRestoredDust, getColdRestoredDust,
  getLoadGeneration, heldJobFrames, isCurrentLoad, memoryBudget, isAiBrushEnabled
}) {
  // Compactions of cold entries' dust states in progress, by the pixel
  // record they fill (startColdDustJob), and the digests of clean sources.
  const coldDustJobs = new Map();
  const cleanSourceDigests = new WeakMap();
  // A record larger than this is not kept: that entry detects again.
  const COLD_DUST_MAX_BYTES = 96 * 1024 * 1024;
  // Compactions that filled a record or ended without one, and cold undos
  // or redos that kept their dust state (?debug=1: __ncMemory.coldDust()).
  const coldDustDiagnostics = { compacted: 0, failed: 0, kept: 0 };

  // Slider moves share them, but every rotate/crop/dust operation makes new
  // ones, so a handful of transforms on a large scan can pin gigabytes.
  // History budgets only the bytes it holds exclusively: buffers live state
  // holds anyway do not count (#244). Over budget, the oldest entries lose
  // their pixel references and become cold instead of being dropped; a cold
  // entry restores its exact scalars and rebuilds its pixels from the base.
  // The most recent geometry entry stays hot, so undoing the last geometry
  // edit remains an instant reference swap, and so does redoing the one
  // just undone.
  const HISTORY_MEMORY_BUDGET_BYTES = 768 * 1024 * 1024;
  const GEOMETRY_UNDO_LABELS = new Set(['crop', 'rotation', 'mirror', 'autoFrame', 'restoreFullFrame']);

  function liveHistoryRoots() {
    return [
      ...SNAPSHOT_REF_KEYS.map(key => state[key]), state.loadedBaseImageData, state.displayImageData,
      state.dustRemoval.mask, state.dustRemoval.inpaintedImageData, state.dustRemoval.cleanSource, state.dustRemoval._state
    ];
  }

  // Every entry an edit, Undo or Redo pushes is numbered, so history knows
  // which one holds the state the user left last.
  function pushHistoryEntry(stack, entry) {
    let newest = 0;
    for (const other of undoStack) newest = Math.max(newest, other.pushed || 0);
    for (const other of redoStack) newest = Math.max(newest, other.pushed || 0);
    entry.pushed = newest + 1;
    stack.push(entry);
    return entry;
  }

  // The geometry entry pushed last, on either stack: the geometry the last
  // edit, Undo or Redo left (R1-064). After an edit it is the newest
  // geometry entry of the undo stack; after an Undo of a geometry edit, the
  // redo entry of the state just left. Null when it is cold. Entries pushed
  // without a number tie, and the later one (redo over undo, top over
  // bottom) wins.
  function hotGeometrySnapshot() {
    let hot = null;
    for (const entry of [...undoStack, ...redoStack]) {
      if (GEOMETRY_UNDO_LABELS.has(entry.label) && (!hot || (entry.pushed || 0) >= (hot.pushed || 0))) hot = entry;
    }
    return hot && !hot.refs.cold ? hot : null;
  }

  // Bytes reachable only through history, once per ArrayBuffer. `spared`
  // entries count as owned elsewhere (the hot geometry snapshot).
  function historyExclusiveBytes(spared = null) {
    const owned = backingBuffers([liveHistoryRoots(), spared?.refs || null]);
    let bytes = 0;
    // A dust-stroke entry (#259) holds its changed bytes and the objects it
    // patches; live state usually owns the latter.
    for (const buffer of backingBuffers([...undoStack, ...redoStack].map(entry => entry.dustDelta || entry.refs))) {
      if (!owned.has(buffer)) bytes += buffer.byteLength;
    }
    return bytes;
  }

  // `limit`: the memory budget's pressure (#258) strips below the history
  // budget; `stripOnly` keeps every step (no dust-stroke entry is dropped).
  function pruneHistoryForMemory({ limit = HISTORY_MEMORY_BUDGET_BYTES, stripOnly = false } = {}) {
    const hot = hotGeometrySnapshot();
    // An entry that holds nothing but what live state and the hot entry
    // hold anyway frees nothing when stripped (R1-066): a slider step on
    // the planes on screen stays hot.
    const owned = backingBuffers([liveHistoryRoots(), hot?.refs || null]);
    // Oldest first: the bottom of the undo stack, then the far end of redo
    // (redoStack[0]; the next redo is its last entry).
    for (const snapshot of [...undoStack, ...redoStack]) {
      if (historyExclusiveBytes(hot) <= limit) return;
      if (snapshot === hot || snapshot.dustDelta) continue;
      if (!snapshot.refs.cold) {
        if (![...backingBuffers(snapshot.refs)].some(buffer => !owned.has(buffer))) continue;
        // Only references are dropped; buffers are never detached, so the
        // session cache and live state keep theirs. The dust state the
        // entry settled stays with it (#281).
        snapshot.refs = coldRefsFor(snapshot.refs);
      }
      compactColdDust(snapshot);
    }
    if (stripOnly) return;
    // A dust-stroke entry (#259) patches the objects it holds and cannot go
    // cold. One that still pins objects live state has let go of is dropped
    // with everything older on its stack, so undo and redo stay LIFO.
    for (const stack of [undoStack, redoStack]) {
      for (let i = 0; i < stack.length; i++) {
        if (historyExclusiveBytes(hot) <= limit) return;
        if (!stack[i].dustDelta) continue;
        stack.splice(0, i + 1);
        i = -1;
      }
    }
    // The strokes that held a cold entry's mask and repaired image may be
    // gone now: compact them. Past that, the oldest records go, and their
    // entries detect dust again as before.
    for (const snapshot of [...undoStack, ...redoStack]) {
      if (historyExclusiveBytes(hot) <= limit) return;
      if (snapshot.refs?.cold) compactColdDust(snapshot);
    }
    for (const snapshot of [...undoStack, ...redoStack]) {
      if (historyExclusiveBytes(hot) <= limit) return;
      if (snapshot.refs?.cold && snapshot.refs.dust?.pixels?.record) snapshot.refs = { cold: true };
    }
  }

  // What a stripped entry keeps (#281): its scalars, and the dust state it
  // had settled (refs.dustSettled), first by reference. compactColdDust
  // compacts that once nothing else holds its mask and repaired image.
  // `stamp` is the committed repair's recipe (#246) without identities, so
  // the rebuilt image can carry it as a session restore's does; only one
  // without a lens mapping, whose object a rebuild does not bring back.
  function coldRefsFor(refs) {
    if (!refs?.dustSettled || !refs.dustCleanSource || !refs.dustMask) return { cold: true };
    const recipe = repairStamps.recipeOf(refs.dustInpaintedImageData);
    const stamp = recipe && recipe.source === refs.dustCleanSource && recipe.lensMapping === null
      && (!recipe.dustEnabled || recipe.dustMask === refs.dustMask)
      ? { dustEnabled: recipe.dustEnabled, dustUsedAi: recipe.dustUsedAi, revision: recipe.revision, strokes: recipe.strokes } : null;
    return { cold: true, dust: { kind: 'objects', cleanSource: refs.dustCleanSource, mask: refs.dustMask,
      inpaintedImageData: refs.dustInpaintedImageData || null, maskTag: refs.dustMaskTag ?? null,
      particleCount: refs.dustParticleCount, settled: refs.dustSettled, stamp } };
  }

  // The masks and repaired images held outside cold entries: by live state,
  // a restore in progress, a stroke entry or an entry that keeps its
  // pixels. A cold entry's dust state that names one stays by reference:
  // its bytes are held anyway, and only the history position that matches
  // their content (LIFO, as for hot entries) may read them, since strokes
  // and their undo write into them.
  function heldDustObjects() {
    const dust = state.dustRemoval;
    const held = new Set([dust.mask, dust.inpaintedImageData, state.processedImageData,
      getRestoredDust()?.mask, getRestoredDust()?.inpaintedImageData]);
    const restoring = getColdRestoredDust()?.dust;
    if (restoring?.kind === 'objects') held.add(restoring.mask).add(restoring.inpaintedImageData);
    for (const entry of [...undoStack, ...redoStack]) {
      if (entry.dustDelta) held.add(entry.dustDelta.target).add(entry.dustDelta.mask);
      else if (!entry.refs?.cold) held.add(entry.refs.dustMask).add(entry.refs.dustInpaintedImageData).add(entry.refs.processedImageData);
    }
    held.delete(null);
    held.delete(undefined);
    return held;
  }

  // A cold entry's dust state kept by reference is compacted (#281) once
  // nothing else holds its mask or repaired image. Then nothing can write
  // into them any more: every cold entry that names them is compacted here
  // too (each keeps its own count and inpainter, all share one pixel
  // record), no stroke or hot entry names them, and only live state can
  // give them to a stroke. So their content is these entries' and stays so
  // while the record is filled, off the edit's task.
  function compactColdDust(entry) {
    const dust = entry.refs?.dust;
    if (dust?.kind !== 'objects') return;
    const held = heldDustObjects();
    if (held.has(dust.mask) || held.has(dust.inpaintedImageData)) return;
    const pixels = { pending: true, record: null };
    for (const other of [...undoStack, ...redoStack]) {
      const kept = other.refs?.dust;
      if (kept?.kind === 'objects' && kept.mask === dust.mask && kept.inpaintedImageData === dust.inpaintedImageData
        && kept.cleanSource === dust.cleanSource) {
        other.refs.dust = { kind: 'compact', particleCount: kept.particleCount, settled: kept.settled, stamp: kept.stamp, pixels };
      }
    }
    startColdDustJob(pixels, dust);
  }

  // Fills `pixels.record` from `objects` across tasks (dustColdState.js):
  // the clean source's digest (once per source), the mask's runs and bytes,
  // the repaired pixels that differ from the clean source. About 0.5 s of
  // slices of a few ms at 60 MP; the ledger counts what it holds until it
  // ends. It stops when no entry (nor a restore in progress) wants the
  // record any more, or with the photo: `record` stays null, and an undo of
  // such an entry detects dust again.
  function startColdDustJob(pixels, { cleanSource, mask, inpaintedImageData }) {
    const objects = { cleanSource, mask, inpaintedImageData };
    const job = { pixels, objects, generation: getLoadGeneration(),
      steps: compactDustSteps(objects, { digest: cleanSourceDigests.get(cleanSource) || null, maxBytes: COLD_DUST_MAX_BYTES }) };
    coldDustJobs.set(pixels, job);
    heldJobFrames.add(objects);
    job.done = (async () => {
      try {
        for (;;) {
          await yieldTaskForJob();
          if (coldDustJobs.get(pixels) !== job) return;
          if (!isCurrentLoad(job.generation) || !coldDustWanted(pixels)) { endColdDustJob(job, null); return; }
          const { done, value } = job.steps.next();
          if (done) { endColdDustJob(job, value); return; }
        }
      } catch (error) {
        console.warn('Compacting the dust state of a history step failed:', error);
        endColdDustJob(job, null);
      }
    })();
  }

  function endColdDustJob(job, record) {
    if (coldDustJobs.get(job.pixels) !== job) return;
    coldDustJobs.delete(job.pixels);
    if (heldJobFrames.delete(job.objects)) memoryBudget.poke();
    if (record) cleanSourceDigests.set(job.objects.cleanSource, record.digest);
    coldDustDiagnostics[record ? 'compacted' : 'failed']++;
    job.pixels.pending = false;
    job.pixels.record = record || null;
    job.objects = job.steps = null;
  }

  function coldDustWanted(pixels) {
    const wants = entry => entry.refs?.dust?.pixels === pixels;
    return getColdRestoredDust()?.dust?.pixels === pixels || undoStack.some(wants) || redoStack.some(wants);
  }

  // Runs compactions to their end in this task, before history goes into a
  // photo session or the parking archive (which end them with the photo).
  function finishColdDustJobs() {
    for (const job of [...coldDustJobs.values()]) {
      let record = null;
      try { record = runSteps(job.steps); }
      catch (error) { console.warn('Compacting the dust state of a history step failed:', error); }
      endColdDustJob(job, record);
    }
  }

  // Above 16 MP, a restored step without repairs or the AI brush converts
  // the display preview and drops any full-resolution plane (#237). History
  // keeps the display plane in its place, so no undo or redo step pins a
  // 60 MP plane that nothing would read. Repairs keep theirs: the dust mask
  // and the brushes work on that plane.
  function trimHistorySnapshot(snapshot) {
    const refs = snapshot?.refs;
    if (!refs || !snapshot.frame || snapshot.frame.previewOnly) return snapshot;
    const settings = snapshot.settings || {};
    const repairs = Boolean(settings.dustRemoval?.enabled || settings.repairStrokes?.length);
    if (!isLargeImage(refs.conversionSourceImageData) || repairs || isAiBrushEnabled()) return snapshot;
    const preview = refs.previewSourceImageData;
    if (!preview || !refs.processedImageData || preview === refs.processedImageData) return snapshot;
    refs.processedImageData = preview;
    snapshot.frame = { previewOnly: true, fullResolutionPending: true };
    return snapshot;
  }

  return {
    trimHistorySnapshot, pushHistoryEntry, pruneHistoryForMemory, coldDustJobs, cleanSourceDigests,
    coldDustDiagnostics, finishColdDustJobs, liveHistoryRoots, historyExclusiveBytes,
    hotGeometrySnapshot
  };
}
