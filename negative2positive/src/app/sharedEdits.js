// While a selection holds the open photo, an edit made to that photo is made to the others too:
// what the edit changed and nothing else. What a frame measured on itself, and what was painted
// on it, stays its own. The whole edit is one step of the open photo's history.
import { applyInterpretationPatch, sanitizeFilmTypeOverride, FILM_TYPE_ORIGIN, MANUAL_FILM_TYPE } from './filmTypeOverride.js';
import { STUDIO_COLOR_KEYS } from './studioSettings.js';
import { wholeScan } from './cropTurn.js';
import { uncutArea } from '../analysis/colourArea.js';

const PLACE = ['cropRegion', 'rotationAngle', 'mirrored'];
const FRAMING = [...PLACE, 'autoFrameMeta'];
const BALANCE = ['wbR', 'wbG', 'wbB', 'wbUserOverride', 'grayPointSampled', 'wbAutoConfidence', 'wbSemanticApplied'];
const TYPE = ['filmType', 'positiveMode', 'positiveMonochrome'];
// Set by a measurement until a person moves them.
const MEASURED = { expiredBrightness: 'expiredBrightnessUserOverride', expiredContrast: 'expiredContrastUserOverride' };
const OWN = new Set(['semanticMap', 'learnedDefaults', 'reviewed', 'localExposure', 'repairStrokes', 'expiredAnalysis',
  'frameMetadata', 'rollFrame', 'filmEdge',
  ...FILM_TYPE_ORIGIN, ...FRAMING, ...BALANCE, ...TYPE]);
// Steps that see to the roll themselves, or concern this frame alone.
const OWN_STEPS = new Set(['rollAnalysis', 'rollFilmType', 'expiredRoll', 'semanticColor', 'flatField',
  'dodgeBurn', 'dustBrushStroke', 'reviewed', 'autoFrame', 'expiredAnalyze', 'filmEdgeApply', 'filmEdgeBase']);
// The film base is read again by many steps. The one a person picks is for all; measuring it again
// is for this photo, and for those that hold a picked one: the others have measured their own.
const PICKED = new Set(['manual', 'picked']);
const COLOURS = new Set(STUDIO_COLOR_KEYS);

function same(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => same(a[key], b[key]));
}

/** What an edit changed, in the terms another photo can take it in, or null for nothing. */
export function changesBetween(before, after, label) {
  const differs = key => !same(before[key] ?? null, after[key] ?? null);
  const patch = {};
  for (const key of Object.keys(after)) {
    if (OWN.has(key) || !differs(key)) continue;
    if (key === 'filmBase' && label !== 'filmBase') continue;
    if (MEASURED[key] && !after[MEASURED[key]]) continue;
    patch[key] = after[key];
  }
  const changes = {};
  if (label === 'autoDetectBase') changes.measuredBase = after.filmBase;
  if (Object.hasOwn(patch, 'expiredEnabled')) {
    changes.corrected = Boolean(patch.expiredEnabled);
    delete patch.expiredEnabled;
  }
  if (TYPE.some(differs)) changes.filmType = sanitizeFilmTypeOverride(after);
  // A balance a person took, or took back; never the automatic one of this frame.
  if (BALANCE.some(differs) && ['wbUserOverride', 'grayPointSampled'].some(key => after[key] || before[key])) {
    for (const key of BALANCE) patch[key] = after[key];
  }
  if (label === 'rotation' && differs('rotationAngle')) {
    changes.turn = (after.rotationAngle - before.rotationAngle) * (before.mirrored ? -1 : 1);
  } else if (label === 'mirror' && differs('mirrored')) {
    changes.mirrored = Boolean(after.mirrored);
  } else if (label === 'restoreFullFrame') {
    changes.whole = true; // also where this photo showed all of its scan before
  } else if (PLACE.some(differs)) {
    for (const key of FRAMING) patch[key] = after[key] ?? null;
  }
  if (Object.keys(patch).length) changes.patch = patch;
  return Object.keys(changes).length ? changes : null;
}

/** The framing of a photo of `size` turned on screen by `degrees`, or mirrored. */
export function reframed(framing, { turn = 0, mirrored = null }, size, { frameOf, turnCrop }) {
  const next = { cropRegion: framing.cropRegion ? { ...framing.cropRegion } : null,
    rotationAngle: Number(framing.rotationAngle) || 0, mirrored: Boolean(framing.mirrored) };
  if (turn) {
    const from = size && frameOf(size, next.rotationAngle);
    let angle = next.rotationAngle + (next.mirrored ? -turn : turn);
    angle = ((angle + 180) % 360 + 360) % 360 - 180;
    next.rotationAngle = angle === -180 ? 180 : angle;
    if (next.cropRegion) next.cropRegion = from ? turnCrop(next.cropRegion, from, frameOf(size, next.rotationAngle), turn) : null;
  }
  if (mirrored !== null && mirrored !== next.mirrored) {
    next.mirrored = mirrored;
    if (next.cropRegion) {
      if (size) next.cropRegion.left = frameOf(size, next.rotationAngle).width - next.cropRegion.left - next.cropRegion.width;
      else next.cropRegion = null;
    }
  }
  return next;
}

/**
 * Puts an explicit patch on a photo that is not open: into its recipe, or, where it has none
 * yet, in wait for the one its import will measure. Colours wait where a saved project keeps
 * them, the rest with the edits made before the photo was fully open (provisionalPhoto.js).
 */
export function givePatch(item, patch, { filmType = null } = {}) {
  const put = (target, part) => applyInterpretationPatch(target || {}, structuredClone(part));
  if (item.settings) item.settings = put(item.settings, patch);
  else {
    const colours = {}, rest = {};
    for (const [key, value] of Object.entries(patch)) {
      if (COLOURS.has(key)) colours[key] = value;
      if (!COLOURS.has(key) || Object.hasOwn(item.pendingEdits || {}, key)) rest[key] = value;
    }
    if (Object.keys(colours).length) item.studioColors = { ...(item.studioColors || {}), ...structuredClone(colours) };
    if (Object.keys(rest).length) item.pendingEdits = put(item.pendingEdits, rest);
  }
  if (item.pendingFrameEdit) {
    item.pendingFrameEdit = { ...item.pendingFrameEdit, baseline: put(item.pendingFrameEdit.baseline, patch) };
    item.pendingEdits = put(item.pendingEdits, patch);
  }
  if (filmType) item.filmTypeOverride = { ...filmType };
  item.isDirty = false;
  if (!item.unreadable) item.status = 'pending';
}

/**
 * scope: createEditScope's. current(): the open photo's queue item. read(source): the recipe in a
 * history entry's settings or, without one, in the live state. framing(): the open photo's
 * framing in full-resolution units. sizeOf(item), frameOf(size, angle), turnCrop(crop, from, to,
 * degrees): the geometry of a photo that is not open. correct(item, on): its colour correction.
 * adapt(item, patch): what a value has to be on that photo.
 * capture(items) and restore(kept): how they were before the edit; keep(entry, kept) puts that
 * into the history entry, so that Undo restores it.
 */
export function createSharedEdits({ scope, current, read, framing = () => null, sizeOf = () => null, frameOf, turnCrop,
  correct, adapt = () => {}, capture, restore, keep, onShared = () => {}, wait = 180 }) {
  let edit = null, timer = null;

  function give(item, changes) {
    const patch = { ...changes.patch };
    if (changes.filmType) Object.assign(patch, changes.filmType, MANUAL_FILM_TYPE);
    const held = item.settings || item.pendingEdits || {};
    if (changes.turn || Object.hasOwn(changes, 'mirrored')) Object.assign(patch, reframed(held, changes, sizeOf(item), { frameOf, turnCrop }));
    if (changes.measuredBase && PICKED.has(held.filmBase?.method)) patch.filmBase = changes.measuredBase;
    if (changes.whole) { Object.assign(patch, wholeScan(held)); delete patch.autoFrameMeta; }
    // Measurements belong to the frame they were taken from.
    if (item.settings && PLACE.some(key => Object.hasOwn(patch, key) && !same(patch[key] ?? null, item.settings[key] ?? null))) {
      patch.semanticMap = patch.expiredAnalysis = null;
    }
    // Which pictures a scan shows, and where on it colours are read, is its own, however it is framed.
    if (patch.autoFrameMeta) {
      const meta = { ...patch.autoFrameMeta }, own = held.autoFrameMeta;
      for (const key of ['pictures', 'analysisArea']) {
        if (own?.[key]) meta[key] = own[key];
        else delete meta[key];
      }
      patch.autoFrameMeta = meta;
    }
    if (changes.whole && held.autoFrameMeta) patch.autoFrameMeta = uncutArea(held.autoFrameMeta);
    adapt(item, patch);
    if (Object.keys(patch).length) givePatch(item, patch, { filmType: changes.filmType });
    if (Object.hasOwn(changes, 'corrected')) correct(item, changes.corrected);
  }

  const shared = {
    /** A step of the open photo's history was taken; its settings are how the photo was. */
    begin(entry) {
      shared.settle();
      if (!scope.active || !entry?.settings || OWN_STEPS.has(entry.label)) return;
      edit = { entry, item: current(), before: read(entry.settings), given: null, also: null };
      shared.changed();
    },
    /** What the step says beside what it changes on the open photo: a choice it already had. */
    include(changes) {
      if (!edit) return;
      edit.also = { ...edit.also, ...changes };
      shared.changed();
    },
    /** The open photo changed. The others follow once it holds still. */
    changed() {
      if (!edit) return;
      clearTimeout(timer);
      timer = setTimeout(shared.share, wait);
    },
    share() {
      clearTimeout(timer);
      timer = null;
      if (!edit) return 0;
      if (edit.item !== current()) { edit = null; return 0; }
      const found = changesBetween(edit.before, read(), edit.entry.label);
      const changes = found || edit.also ? { ...found, ...edit.also } : null;
      if (changes && (found?.patch || edit.also?.patch)) {
        changes.patch = { ...found?.patch, ...edit.also?.patch };
        if (Object.hasOwn(changes.patch, 'cropRegion')) Object.assign(changes.patch, framing());
      }
      if (!changes && !edit.given) return 0;
      const items = edit.given ? edit.given.items : scope.others();
      if (!items.length) return 0;
      // Always from where the photos were before this edit: a slider that came back leaves them
      // as they were, and Undo takes the whole edit back.
      if (edit.given) restore(edit.given.kept);
      else {
        edit.given = { items, kept: capture(items) };
        keep(edit.entry, edit.given.kept);
      }
      if (changes) for (const item of items) give(item, changes);
      onShared(items, changes || {});
      return items.length;
    },
    /** The edit is over: another begins, the photo changes, an export or an undo needs the roll. */
    settle() {
      if (timer) shared.share();
      edit = null;
    },
  };
  return shared;
}
