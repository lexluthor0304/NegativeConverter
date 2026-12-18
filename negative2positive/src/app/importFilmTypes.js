import { applyAutomaticFilmType, applyFilmTypeOverride, sanitizeFilmTypeOverride } from './filmTypeOverride.js';
import { decideRollFilmType, mergeRollDecision, ownFilmTypeVerdict, rollDecisionFrame, rollFilmTypeTarget, ROLL_MONOCHROME } from './rollFilmType.js';
import { learnedDefaultsKey, applyLearnedDefaults, withoutLearnedDefaults } from './learnedDefaults.js';
import { i18n } from './i18n.js';
import { showToast } from '../ui/toast.js';
import { invalidateSilverCoreCache } from '../pipeline/silverAdapter.js';

export function createImportFilmTypes({
  state,
  queue: {
    getRollRevision, getCurrentQueueItem, automaticRollItemKey, getLoadGeneration, isCurrentLoad,
    studioBackgroundReady
  },
  learning: { importUserEdited, snapLearned, learnedRecords },
  photo: {
    persistCurrentFileSettings, conversionKey, applyImportMetaToState, restoreSettings, pushUndo,
    scheduleProjectRecovery
  },
  preview: {
    usesSilverCoreConversion, processNegative, scheduleSilverSourceRefresh, schedulePreviewUpdate,
    updateStudioThumbnail
  },
  ui: { getInterpolatedText, getLocalizedText, getLanguage, updateFileListUI, updateRollAnalysisUI }
}) {
  // Roll-level film type (#231). One record per import transaction of at
  // least three frames (with automatic roll import on) keeps each frame's
  // own verdict in import order; decideRollFilmType turns B&W majorities
  // into segments. Retypes stay automatic (filmTypeSource 'auto'), never
  // touch manual, overridden, saved or edited frames, and change only
  // film-type fields, so roll-analysis samples remain valid.
  const importFilmTypeRolls = new Map();
  function importFilmTypeRoll(item) {
    return item?.importId ? importFilmTypeRolls.get(item.importId) || null : null;
  }
  function importFilmTypeActive(record) {
    return Boolean(record && !record.corrected && record.revision === getRollRevision() && importFilmTypeRolls.get(record.id) === record);
  }
  function createImportFilmTypeRoll(items) {
    const importId = items[0]?.importId;
    if (!importId || !state.importFilmTypeAuto) return null;
    for (const [id, record] of importFilmTypeRolls) {
      if (!record.items.some(item => state.fileQueue.includes(item))) importFilmTypeRolls.delete(id);
    }
    let record = importFilmTypeRolls.get(importId);
    if (!record) {
      record = { id: importId, items: [], verdicts: new Map(), typed: new Map(), revision: getRollRevision(), final: false,
        corrected: false, toastShown: false, deferredToast: null, timer: null, flipping: false, rechecks: 0, rekeys: new Set() };
      importFilmTypeRolls.set(importId, record);
    }
    record.revision = getRollRevision();
    record.final = false;
    for (const item of items) {
      if (item.importId !== importId || record.items.includes(item)) continue;
      record.items.push(item);
      // Watch-folder frames are prepared before their batch is known.
      const own = ownFilmTypeVerdict(item.settings);
      if (own) record.verdicts.set(item, own);
    }
    return record;
  }
  function liveImportSettings(item) {
    return item && item === getCurrentQueueItem() && state.originalImageData ? state : item?.settings || null;
  }
  function importFilmTypeLocked(item, { userEdited = item.userEdited } = {}) {
    const settings = liveImportSettings(item);
    return Boolean(item.savedSettings || userEdited || sanitizeFilmTypeOverride(item.filmTypeOverride)
      || (settings && settings.filmTypeSource !== 'auto'));
  }
  // `voter` ({ item, userEdited }): the frame whose recipe is being settled
  // is locked as that recipe decides (settleImportFilmType), not by edits
  // made since (#255: a two-stage window's).
  function refreshImportFilmTypeDecision(record, voter = null) {
    const { typed } = decideRollFilmType(record.items.map(item => {
      const own = state.fileQueue.includes(item) ? record.verdicts.get(item) || null : null;
      const locked = importFilmTypeLocked(item, voter?.item === item ? { userEdited: voter.userEdited } : undefined);
      return rollDecisionFrame(item.id, own, { locked, live: liveImportSettings(item) });
    }));
    const next = new Map();
    for (const item of record.items) {
      const entry = typed.get(item.id);
      if (entry) next.set(item, { filmType: entry.filmType, confidence: entry.confidence, reason: entry.reason });
    }
    record.typed = mergeRollDecision(record.typed, next, { final: record.final });
  }
  function importFilmTypeTarget(record, item) {
    if (!state.fileQueue.includes(item) || importFilmTypeLocked(item)) return null;
    return rollFilmTypeTarget({ own: record.verdicts.get(item), live: liveImportSettings(item), typed: record.typed.get(item), final: record.final });
  }
  // Records a fresh recipe's own verdict, after DX and edge text, and
  // returns it with the import's decision applied. Frames that get settings
  // outside pass 1 (batch export, batch auto-frame, the thumbnail lane) take
  // the same decision.
  // `record: false` (a two-stage import's stand-in, #255) applies the
  // decision as it stands without voting: the full decode's verdict votes.
  function settleImportFilmType(item, settings, { record: vote = true, userEdited = importUserEdited(item) } = {}) {
    const record = importFilmTypeRoll(item);
    if (!record || !settings || !record.items.includes(item)) return settings;
    const own = ownFilmTypeVerdict(settings);
    if (!vote) {
      const target = !record.corrected && own && !own.manual && !importFilmTypeLocked(item, { userEdited }) ? record.typed.get(item) : null;
      return target ? applyAutomaticFilmType(settings, target) : settings;
    }
    if (own) record.verdicts.set(item, own);
    if (record.corrected) return settings;
    refreshImportFilmTypeDecision(record, { item, userEdited });
    if (importFilmTypeActive(record)) scheduleImportFilmTypeUpdate(record);
    const target = own && !own.manual && !importFilmTypeLocked(item, { userEdited }) ? record.typed.get(item) : null;
    return target ? applyAutomaticFilmType(settings, target) : settings;
  }
  function scheduleImportFilmTypeUpdate(record, delay = 0) {
    if (!importFilmTypeActive(record) || record.timer !== null) return;
    record.timer = setTimeout(() => {
      record.timer = null;
      if (!importFilmTypeActive(record)) return;
      refreshImportFilmTypeDecision(record);
      applyImportFilmTypeDecision(record);
    }, delay);
  }
  function relearnImportSettings(settings, item) {
    if (!item.automaticDefaults || item.savedSettings || item.userEdited || state.rollReference.applyLock) return settings;
    return snapLearned(applyLearnedDefaults(settings, learnedRecords.get(learnedDefaultsKey(settings, state.rollMetadata))));
  }
  // Applied the way a film-type change is: automatic WB and analysis of the
  // old type are reset, and learned defaults follow the new type's key.
  function retypeImportItem(record, item, target) {
    const before = automaticRollItemKey(item);
    const base = applyAutomaticFilmType(withoutLearnedDefaults(item.settings, item.automaticDefaults), target);
    if (item.automaticDefaults) item.automaticDefaults = applyAutomaticFilmType(item.automaticDefaults, target);
    item.settings = relearnImportSettings(base, item);
    for (const rekey of record.rekeys) rekey(item, before);
  }
  function applyImportFilmTypeDecision(record) {
    let changed = false, loading = false;
    for (const item of record.items) {
      const target = importFilmTypeTarget(record, item);
      if (!target) continue;
      if (item === getCurrentQueueItem()) { void flipImportPhoto(record); continue; }
      // A photo still being opened adopts the decision once it is current.
      if (item === state.fileQueue[state.currentFileIndex] || item === state.photoSwitchTarget) { loading = true; continue; }
      retypeImportItem(record, item, target);
      changed = true;
    }
    if (changed) { record.rechecks = 0; updateFileListUI(); scheduleProjectRecovery(); }
    if (loading && record.rechecks++ < 120) scheduleImportFilmTypeUpdate(record, 500);
  }
  // The open photo follows the decision only while untouched, from its
  // loaded base: no decode and no undo entry. A newer load, a roll revision
  // or an edit wins. A decision that arrives while another flip holds the
  // photo is applied again once that flip is done (#229 review R1-016).
  async function flipImportPhoto(record, { wait = false, isValid = () => true } = {}) {
    if (record.flipping) { scheduleImportFilmTypeUpdate(record, 250); return false; }
    const item = getCurrentQueueItem();
    const generation = getLoadGeneration();
    const current = () => isValid() && importFilmTypeActive(record) && isCurrentLoad(generation)
      && item === getCurrentQueueItem() && Boolean(importFilmTypeTarget(record, item));
    record.flipping = true;
    try {
      while (current() && (!studioBackgroundReady({ exact: true }) || state.cropping)) {
        if (!wait) { scheduleImportFilmTypeUpdate(record, 250); return false; }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      if (!current()) return false;
      const persisted = persistCurrentFileSettings({ silent: true, force: true });
      const target = importFilmTypeTarget(record, item);
      if (!target || !item.settings) return false;
      const shown = persisted ? conversionKey(item.settings) : null;
      retypeImportItem(record, item, target);
      if (shown !== null && conversionKey(item.settings) === shown) {
        // A confirmation (bw/low -> bw/medium) changes only what the
        // detection describes: the photo converts to the same pixels, so
        // only its status follows, as in prepareStudioPhoto's meta-only
        // settle (#229 review R1-015). Its tile takes the new recipe's key.
        applyImportMetaToState(item.settings);
        updateStudioThumbnail();
        updateFileListUI();
        return true;
      }
      restoreSettings(item.settings, { refreshDisplay: false });
      updateFileListUI();
      await processNegative({ quiet: true });
      return true;
    } finally { record.flipping = false; }
  }
  // Pass 1 has read every frame: the decision becomes authoritative and is
  // applied before roll grouping, so the shared analysis runs once in the
  // settled mode from the samples pass 1 kept.
  async function finalizeImportFilmType(record, isValid) {
    if (!importFilmTypeActive(record)) return;
    record.final = true;
    refreshImportFilmTypeDecision(record);
    applyImportFilmTypeDecision(record);
    const current = getCurrentQueueItem();
    if (current && record.items.includes(current) && importFilmTypeTarget(record, current)
      && !await flipImportPhoto(record, { wait: true, isValid }) && isValid() && importFilmTypeActive(record)) {
      // The photo was left while its flip waited (crop mode, then a
      // switch): it is retyped now as a background frame, before grouping,
      // so it joins its roll (#229 review R1-016).
      applyImportFilmTypeDecision(record);
    }
    if (isValid() && importFilmTypeActive(record)) showImportFilmTypeToast(record);
  }
  // In a roll import the roll's toast replaces the per-frame monochrome
  // prompt; it is shown later only when no B&W segment formed.
  function deferImportFilmTypeToast(item, settings) {
    const record = importFilmTypeRoll(item);
    if (!importFilmTypeActive(record) || record.final || !record.items.includes(item) || settings.filmTypeReason !== 'monochrome') return false;
    record.deferredToast = item;
    return true;
  }
  function showImportFilmTypeToast(record) {
    const typed = [...record.typed.keys()].filter(item => state.fileQueue.includes(item) && !importFilmTypeLocked(item));
    if (!record.toastShown && typed.length) {
      record.toastShown = true;
      record.deferredToast = null;
      showToast(getInterpolatedText('filmTypeRollMonochromeToast', { count: String(typed.length) }, `${typed.length} photos treated as B&W negatives.`), 12000, {
        action: { id: 'rollPositives', label: getLocalizedText('filmTypeRollPositives', 'These are positives'), onClick: () => applyImportPositives(record) }
      });
      return;
    }
    const deferred = record.deferredToast;
    record.deferredToast = null;
    if (deferred && deferred === getCurrentQueueItem() && state.filmTypeSource === 'auto'
      && state.filmTypeConfidence === 'low' && state.filmTypeReason === 'monochrome') {
      showToast(i18n[getLanguage()].filmTypeMonochrome, 6500);
    }
  }
  // "These are positives": the existing roll override, on exactly the frames
  // the decision typed, as one undo step. A colour roll in the same import
  // is left alone: the import's other group analyses go on (only the
  // typed frames' recipes change, and their own group is regrouped
  // without them), and an open photo that is not one of the frames is not
  // counted as edited (#229 review R1-014).
  function applyImportPositives(record) {
    if (record.corrected) return;
    if (!state.originalImageData || !studioBackgroundReady({ exact: true }) || state.cropping) {
      if (state.fileQueue.some(item => record.items.includes(item))) setTimeout(() => applyImportPositives(record), 250);
      return;
    }
    persistCurrentFileSettings({ silent: true, force: true });
    const targets = record.items.filter(item => state.fileQueue.includes(item) && !sanitizeFilmTypeOverride(item.filmTypeOverride)
      && (item.settings ? item.settings.filmTypeSource === 'auto' && item.settings.filmTypeReason === ROLL_MONOCHROME.reason : record.typed.has(item)));
    if (!targets.length) return;
    const current = getCurrentQueueItem();
    pushUndo('rollFilmType', { manualEdit: Boolean(current && targets.includes(current)) });
    record.corrected = true;
    clearTimeout(record.timer); record.timer = null;
    // The toast's frames are the ones the roll found monochrome: B&W positives.
    const choice = { filmType: 'positive', positiveMode: state.positiveMode, positiveMonochrome: true };
    const analysed = targets.some(item => item.settings?.rollFrame?.rollId && item.settings.rollFrame.rollId === state.rollAnalysis.id);
    for (const item of targets) {
      item.filmTypeOverride = { ...choice };
      if (item.settings) item.settings = applyFilmTypeOverride(item.settings, choice);
      item.thumbnailKey = null; item.thumbnailAttempted = false;
      item.status = 'pending'; item.isDirty = false;
    }
    if (analysed) state.rollAnalysis = { equalize: Boolean(state.rollAnalysis.equalize) };
    if (current && targets.includes(current)) {
      restoreSettings(current.settings, { refreshDisplay: state.currentStep < 3 });
      invalidateSilverCoreCache();
      if (usesSilverCoreConversion(state)) scheduleSilverSourceRefresh({ immediate: true });
      else schedulePreviewUpdate();
    }
    updateFileListUI(); updateRollAnalysisUI();
    scheduleProjectRecovery();
    showToast(getInterpolatedText('filmTypeAppliedRoll', { count: String(targets.length) }, `Film type applied to ${targets.length} photos`));
  }

  return {
    settleImportFilmType, importFilmTypeLocked, importFilmTypeRoll, deferImportFilmTypeToast,
    createImportFilmTypeRoll, scheduleImportFilmTypeUpdate, finalizeImportFilmType
  };
}
