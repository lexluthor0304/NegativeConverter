import { filmEvidence, judgeRoll, FILM_KINDS } from '../analysis/filmTypeEvidence.js';
import { filmTypeChoiceOf } from './filmTypeOverride.js';

// The film type of the frames of one import, judged together (#231). One frame alone often
// does not tell what film it is: a grey picture without its rebate, a colour negative whose
// mask the camera balanced away. Its neighbours on the roll do.
//
// Input frames, in import order: { id, verdict, locked, made }. `verdict` is the frame's own
// detection ({ choice, confidence, reason, evidence }) or null while it is still unknown;
// `locked` marks a manual choice, a roll override, saved or recovered settings and user
// edits. Locked frames are evidence but never change. `made`: the date of its file, in ms.

export const ROLL_REASON = 'roll';
// 'rollMonochrome': recipes saved before version 2, whose rolls were only judged for B&W.
export const ROLL_REASONS = new Set([ROLL_REASON, 'rollMonochrome']);

// A roll is scanned in one sitting. Files made longer apart may well be of different film.
const SITTING = 12 * 60 * 60 * 1000;
const judged = (known) => judgeRoll(known.map(({ verdict }) => verdict.evidence), known.map(({ made }, i) => i > 0 && Math.abs(made - known[i - 1].made) > SITTING));

// The frames whose type the roll settles, as id -> { choice, confidence, reason, retype }.
// `retype` frames change from their own type, to a guess (`low`) where the roll is not sure
// of it; the others were a guess that the roll confirms. While frames are still being read
// (`settled: false`) only what is certain is told, so that a frame does not go back and forth.
export function decideRollFilmType(frames, { minimum = 3, settled = true } = {}) {
  const typed = new Map(), known = (Array.isArray(frames) ? frames : []).filter((frame) => frame?.verdict);
  if (known.length < minimum) return typed;
  judged(known).forEach(({ kind, confidence }, i) => {
    const { id, verdict, locked } = known[i], choice = FILM_KINDS[kind], sure = confidence !== 'low';
    if (locked || (!sure && !settled)) return;
    const retype = choice !== verdict.choice;
    if (retype || (sure && verdict.confidence === 'low')) typed.set(id, { choice, confidence, reason: ROLL_REASON, retype });
  });
  return typed;
}

// The frames whose type the roll shares without being sure of it, as ids. Whoever is asked
// about the frames the roll could not settle is asked about these with them: it is one film.
export function framesInDoubt(frames) {
  const known = (Array.isArray(frames) ? frames : []).filter((frame) => frame?.verdict);
  return new Set(judged(known).flatMap(({ kind, confidence }, i) => {
    const { id, verdict, locked } = known[i];
    return !locked && confidence === 'low' && verdict.confidence !== 'high' && FILM_KINDS[kind] === verdict.choice ? [id] : [];
  }));
}

// A recipe's own verdict: automatic detection with its evidence, or the manual type. A roll
// retype is not a verdict; the caller keeps the earlier one.
export function ownFilmTypeVerdict(settings) {
  if (!settings?.filmType || ROLL_REASONS.has(settings.filmTypeReason)) return null;
  const { filmType, positiveMonochrome, filmTypeConfidence: confidence = null, filmTypeReason: reason = null } = settings;
  const manual = settings.filmTypeSource !== 'auto', read = { filmType, positiveMonochrome, confidence, reason, manual };
  // The film's own print, read after the picture was judged, settles it.
  const evidence = manual || confidence === 'high' || !settings.filmTypeEvidence ? filmEvidence(read) : settings.filmTypeEvidence;
  return { choice: filmTypeChoiceOf(settings), confidence, reason, evidence, manual };
}

// Decision input for one frame. A frame the user owns counts with the type it has now,
// which is the type the user accepted.
export function rollDecisionFrame(id, own, { locked = false, live = null } = {}) {
  const isLocked = Boolean(locked || own?.manual);
  if (!own || !isLocked || !live) return { id, verdict: own || null, locked: isLocked };
  const accepted = { filmType: live.filmType, positiveMonochrome: live.positiveMonochrome, manual: true };
  return { id, verdict: { ...own, choice: filmTypeChoiceOf(live), evidence: filmEvidence(accepted) }, locked: true };
}

// Until the import's first pass ends a decision only adds frames, so a frame does not flip
// back and forth while its neighbours are still being read. The final decision is
// authoritative.
export function mergeRollDecision(previous, next, { final = false } = {}) {
  const merged = new Map(next);
  if (!final && previous) for (const [key, target] of previous) if (!merged.has(key)) merged.set(key, target);
  return merged;
}

// The film type an automatic recipe should have now, or null when it already has it or is
// not the decision's to change: manual verdicts, and recipes whose reason is neither the
// frame's own verdict nor a roll's.
export function rollFilmTypeTarget({ own, live, typed = null, final = false }) {
  if (!own || own.manual || !live) return null;
  const target = typed || (final ? { choice: own.choice, confidence: own.confidence, reason: own.reason } : null);
  if (!target || (filmTypeChoiceOf(live) === target.choice && live.filmTypeConfidence === target.confidence
    && live.filmTypeReason === target.reason)) return null;
  return live.filmTypeReason === own.reason || ROLL_REASONS.has(live.filmTypeReason) ? target : null;
}
