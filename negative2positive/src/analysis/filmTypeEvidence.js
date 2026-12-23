// What is known about the kind of film, put together: what the rules of
// filmTypeDetection.js read off the film itself, what the picture looks like
// (filmTypeNetwork.js), and the frames before and after it on the roll.
//
// Evidence is counted in natural logarithms, one number for each of FILM_KINDS: how much
// less likely the scan is on that kind of film than on the likeliest one. Numbers of
// independent evidence add up.

export const FILM_KINDS = Object.freeze(['color', 'positive', 'bw', 'bwPositive']);
const COLOUR = [0, 1], GREY = [2, 3], NEGATIVE = [0, 2];
const together = (values) => { const most = Math.max(...values); return most + Math.log(values.reduce((sum, v) => sum + Math.exp(v - most), 0)); };
const sum = (values) => values.reduce((a, b) => a + b, 0);

// How often each kind is brought here: mostly negatives.
const PRIOR = ((usual) => usual.map((v) => v - together(usual)))([0, -1, -.5, -2.2]);
const COMMON = PRIOR.map(Math.exp);
// The most that the picture's looks are worth.
const LOOKS = 6;
// The frames of one roll are alike, and so are the mistakes made about them: there each counts
// for less than on its own.
const ON_A_ROLL = .7;
// How often the film changes from one frame to the next: seldom between files of one batch, as
// often as not between files of two.
const CHANGE = .015, CHANGE_APART = .5;
// How often an import is no roll at all but single frames from anywhere.
const ANYTHING = .05;
export const SURE_FRAME = .9, SURE_ROLL = .97;

// What a rule's verdict is worth against the kinds it rules out.
const FILM_ITSELF = { orangeRebate: 10, orangeMask: 6, magentaMask: 6, orangeUnderLight: 6, paleRebate: 6 };

// Clear film between two pictures (frameGap.js): seen in 12 % of simulated scans of negatives
// and in 0.8 % of positives, where something in the picture looked like it.
const CLEAR_GAP = 2.7;
// Several colours at one density (filmTypeDetection.js): in none of 1,932 black and white scans.
const COLOURED = 7;

const kindOf = (verdict) => (verdict.filmType === 'positive' && (verdict.monochrome || verdict.positiveMonochrome)
  ? 3 : FILM_KINDS.indexOf(verdict.filmType));

function gather(verdict) {
  const evidence = [0, 0, 0, 0];
  if (!verdict) return evidence;
  const only = (kinds, worth) => { for (let k = 0; k < 4; k++) if (!kinds.includes(k)) evidence[k] -= worth; };
  if (Array.isArray(verdict.odds)) {
    const likeliest = Math.max(...verdict.odds);
    verdict.odds.forEach((value, k) => { evidence[k] -= Math.min(LOOKS, likeliest - value); });
  }
  if (verdict.clearGap) only(NEGATIVE, CLEAR_GAP);
  if (verdict.coloured) only(COLOUR, COLOURED);
  const { reason, confidence } = verdict;
  if (verdict.manual) only([kindOf(verdict)], 40);
  else if (reason === 'dx' || reason === 'edge-text') only([kindOf(verdict)], 20);
  else if (FILM_ITSELF[reason]) only([0], FILM_ITSELF[reason] * (confidence === 'low' ? .5 : 1));
  else if (reason === 'monochrome') only(GREY, 6);
  else if (reason === 'clearRebate') { only(GREY, 6); only(NEGATIVE, 1); }
  else if (reason === 'nearMonochrome') only(GREY, 3);
  else if (reason === 'scannerNegative') only(NEGATIVE, 4);
  return evidence;
}

// What a frame brings to its roll. Kept with its recipe (`filmTypeEvidence`).
export const filmEvidence = (verdict) => gather(verdict).map((v) => Math.round(v * 100) / 100 + 0);

export function sanitizeFilmEvidence(value) {
  return Array.isArray(value) && value.length === 4 && value.every(Number.isFinite) ? value.map((v) => Math.min(0, Math.max(-40, v))) : null;
}

// A photo in colour taken for a grey one loses its colours. A grey one taken for one in colour
// loses nothing as a positive, and as a negative no more than the evenness of its grey. So a
// photo is called grey only when that is this many times as likely as the same in colour.
const GREY_NEGATIVE = 2, GREY_POSITIVE = 20;

function verdictOf(evidence, sure) {
  const all = together(evidence), probabilities = evidence.map((v) => Math.exp(v - all));
  let kind = probabilities.indexOf(Math.max(...probabilities));
  if (kind > 1 && probabilities[kind - 2] * (kind === 2 ? GREY_NEGATIVE : GREY_POSITIVE) > probabilities[kind]) kind -= 2;
  return {
    kind, filmType: kind === 3 ? 'positive' : FILM_KINDS[kind], monochrome: kind === 3,
    probability: probabilities[kind], confidence: probabilities[kind] >= sure ? 'medium' : 'low'
  };
}

// One frame on its own.
export function judgeFrame(verdict) {
  return verdictOf(gather(verdict).map((v, k) => v + PRIOR[k]), SURE_FRAME);
}

// How likely film of kind j is followed by film of kind k: [j][k], in logarithms.
const following = (change) => PRIOR.map((_, j) => COMMON.map((share, k) => Math.log(change * share + (j === k ? 1 - change : 0))));
const NEXT = following(CHANGE), NEXT_APART = following(CHANGE_APART);
// What single frames from anywhere are made of: mostly of one kind, or of all of them.
const MIXTURES = [...COMMON.map((weight, kind) => ({ weight: weight / 2, of: COMMON.map((share, k) => .5 * share + (k === kind ? .5 : 0)) })), { weight: .5, of: COMMON }]
  .map(({ weight, of }) => ({ weight: Math.log(weight), of: of.map(Math.log) }));

// The frames of an import in their order (filmEvidence of each). It is told in two ways, and
// each counts for as much as it explains: as rolls, where a frame is judged with all the
// others, forward and backward along them, and a change of film on the way has to be worth it;
// and as single frames from anywhere, where each speaks for itself. `apart[i]`: the file of
// frame i is of another batch than the one before it.
export function judgeRoll(evidence, apart = []) {
  const last = evidence.length - 1;
  if (last < 0) return [];
  const lone = evidence.map((_, i) => last > 0 && (i === 0 || Boolean(apart[i])) && (i === last || Boolean(apart[i + 1])));
  const heard = evidence.map((own, i) => own.map((v) => v * (lone[i] ? 1 : ON_A_ROLL)));
  const next = (i) => (apart[i] ? NEXT_APART : NEXT);
  const before = [], after = [];
  heard.forEach((own, i) => before.push(own.map((v, k) => v + (i ? together(before[i - 1].map((w, j) => w + next(i)[j][k])) : PRIOR[k]))));
  for (let i = last; i >= 0; i--) {
    after[i] = i === last ? [0, 0, 0, 0] : FILM_KINDS.map((_, k) => together(heard[i + 1].map((v, j) => v + after[i + 1][j] + next(i + 1)[k][j])));
  }
  const rolls = Math.log(1 - ANYTHING), mixtures = MIXTURES.map(({ weight, of }) => {
    const frames = evidence.map((own) => own.map((v, k) => v + of[k])), known = frames.map(together);
    return { frames, known, worth: Math.log(ANYTHING) + weight + sum(known) };
  });
  const single = together(mixtures.map(({ worth }) => worth)), all = together([rolls + together(before[last]), single]);
  // What tells the frames apart is then each frame's own word, as it is for one alone.
  const sure = lone.map((own) => (own ? SURE_FRAME : SURE_ROLL + (SURE_FRAME - SURE_ROLL) * Math.exp(single - all)));
  return evidence.map((_, i) => verdictOf(FILM_KINDS.map((_, k) => together([
    rolls + before[i][k] + after[i][k], ...mixtures.map(({ frames, known, worth }) => frames[i][k] + worth - known[i])
  ])), sure[i]));
}
