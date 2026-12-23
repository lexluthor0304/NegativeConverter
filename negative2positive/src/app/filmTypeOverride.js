import { defaultExpiredRescueParams, EXPIRED_RESCUE_DEFAULTS } from '../pipeline/expiredRescue.js';

export function sanitizeFilmTypeOverride(value) {
  if (!value || !['color', 'bw', 'positive'].includes(value.filmType)) return null;
  const choice = { filmType: value.filmType, positiveMode: value.positiveMode === 'edit' ? 'edit' : 'correct' };
  // A positive choice says which kind, so applying it clears the other.
  if (value.filmType === 'positive') choice.positiveMonochrome = isMonochromePositive(value);
  return choice;
}

// A black-and-white positive (B&W reversal film, a monochrome print): film
// type 'positive' with `positiveMonochrome`, so everything that asks whether
// a frame is a positive (no inversion, no film base, positive processing)
// keeps its answer, and the conversion mixes the channels to one grey first.
// A recipe without the flag (every recipe saved before it existed) is a
// colour positive, as it was.
export function isMonochromePositive(settings) {
  return settings?.filmType === 'positive' && settings.positiveMonochrome === true;
}

// Monochrome film of either polarity: its conversion is grey (R = G = B).
export function isMonochromeFilm(settings) {
  return settings?.filmType === 'bw' || isMonochromePositive(settings);
}

// The type as the film-type buttons name it: 'color', 'bw', 'positive' or
// 'bwPositive'.
export function filmTypeChoiceOf(settings) {
  if (isMonochromePositive(settings)) return 'bwPositive';
  return ['color', 'bw', 'positive'].includes(settings?.filmType) ? settings.filmType : 'color';
}

// The type a film-edge read names: B&W film read with clear marks on a dense
// rebate (its edge print after reversal processing) was developed as a slide.
export function filmEdgeChoice(edge) {
  if (!edge?.filmKind) return null;
  return edge.polarity === 'light' && edge.filmKind === 'bw' ? 'bwPositive' : edge.filmKind;
}

// How a recipe says where its film type comes from: found on import ('auto', with its
// confidence, the reason and the evidence for the roll), or chosen by the user.
export const FILM_TYPE_ORIGIN = Object.freeze(['filmTypeSource', 'filmTypeConfidence', 'filmTypeReason', 'filmTypeEvidence']);
export const MANUAL_FILM_TYPE = Object.freeze({ filmTypeSource: 'manual', filmTypeConfidence: null, filmTypeReason: null, filmTypeEvidence: null });

// The recipe fields of a film-type button's choice.
export function filmTypeFieldsOfChoice(choice) {
  if (choice === 'bwPositive') return { filmType: 'positive', positiveMonochrome: true };
  return { filmType: ['color', 'bw', 'positive'].includes(choice) ? choice : 'color', positiveMonochrome: false };
}

// Change only the interpretation of the source, retaining each frame's edits.
// Analysis shared with another film type and automatic WB are no longer valid.
export function applyFilmTypeOverride(settings, override) {
  const choice = sanitizeFilmTypeOverride(override);
  if (!choice) return settings;
  return applyInterpretationPatch(settings, { ...choice, ...MANUAL_FILM_TYPE });
}

// An automatic retype (the roll decision of #231) changes the type the same
// way but stays automatic, so later detection and the review queue still see
// it as a suggestion. Only the confidence changes when the type is the same.
// The frame keeps its own evidence.
export function applyAutomaticFilmType(settings, { choice, confidence, reason }) {
  return applyInterpretationPatch(settings, { ...filmTypeFieldsOfChoice(choice), filmTypeSource: 'auto', filmTypeConfidence: confidence, filmTypeReason: reason });
}

// The interpretation the expired rescue measures, as main.js keys it
// (expiredSourceKey): the film type and the positive mode.
function interpretationOf(settings) {
  return `${settings.filmType || 'color'}|${settings.positiveMode === 'edit' ? 'edit' : 'correct'}${isMonochromePositive(settings) ? '|mono' : ''}`;
}

export function filmInterpretationChanged(previous, next) {
  return interpretationOf(previous) !== interpretationOf(next);
}

// A patch reinterprets this frame's existing pixels, rather than restoring a
// stored frame and its matching analysis. Invalidate before applying explicit
// WB or strength values: those edits must win over automatic-value resets.
export function applyInterpretationPatch(settings, patch) {
  const choice = { ...settings };
  for (const key of ['filmType', 'positiveMode', 'positiveMonochrome']) if (Object.hasOwn(patch, key)) choice[key] = patch[key];
  const changed = filmInterpretationChanged(settings, choice);
  const next = changed ? withoutFilmTypeAnalysis(settings, choice) : { ...settings };
  const result = { ...next, ...patch };
  if (result.filmType === 'positive' || Object.hasOwn(result, 'positiveMonochrome')) result.positiveMonochrome = isMonochromePositive(result);
  // Window overlays may contain the old snapshot's analysis as well as the
  // user's edits. Only a paired restore can adopt those measurements.
  if (changed) result.rollFrame = result.semanticMap = result.expiredAnalysis = null;
  return result;
}

export function withoutFilmTypeAnalysis(previous, next) {
  if (!filmInterpretationChanged(previous, next)) return next;
  next.rollFrame = null;
  // Semantic anchors were measured on the old interpretation's positive too.
  next.semanticMap = null;
  if (next.wbAutoConfidence && !next.wbUserOverride && !next.grayPointSampled) {
    next.wbR = next.wbG = next.wbB = 1;
    next.wbAutoConfidence = null; next.wbSemanticApplied = false;
  }
  // The expired rescue's measurement was taken on the old interpretation's
  // positive: drop it, so the frame is measured again in its new mode (when
  // it is opened or converted, or in its export), as on a first measurement.
  // Brightness and contrast still holding the values that measurement set go
  // back to the defaults for the new one to fill; values the user moved stay
  // (#229 review R1-017).
  dropExpiredMeasurement(next);
  return next;
}

// Drops the rescue's measurement of `settings` (in place) with the
// brightness and contrast it set; values the user moved stay. Also for a
// frame whose roll layer curves changed (layerCurves.js): the positive it
// was measured on is no longer the frame's.
export function dropExpiredMeasurement(settings) {
  if (!settings.expiredAnalysis) return settings;
  const measured = defaultExpiredRescueParams(settings.expiredAnalysis);
  for (const key of ['expiredBrightness', 'expiredContrast']) {
    if (!settings[`${key}UserOverride`] && settings[key] === measured[key]) settings[key] = EXPIRED_RESCUE_DEFAULTS[key];
  }
  settings.expiredAnalysis = null;
  return settings;
}
