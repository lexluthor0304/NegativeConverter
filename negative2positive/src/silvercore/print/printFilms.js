// Which photos of an import are one film.
//
// Photos that come in together are usually one roll. Two rolls come in together
// as well, and so do favourites from ten of them, and balanced as one roll each
// of those takes on the colour of the others' film. What a frame's analysis read
// tells them apart: the colour of its film base, where the scan showed it, and
// the colour its greys have in the scan. One film under one scan light repeats
// both; another film, camera or light moves them, mostly by stops.
//
// Whether two groups of frames are one film is a question of odds: how much
// likelier their readings are if one film made them than if two did. Groups are
// joined while that is likelier than not, the likeliest pair first. What the odds
// need is how films differ, and how the frames of one roll do; both were measured
// on simulated scans (docs/print-model.md).

import { layerLevel } from './filmLayers.js';

// Every reading is a pair: stops of the red layer over the green one, and of the blue.
//
// Films, each as its camera and scan light show it: the pair of the base, then
// that of the greys. Mean and covariance over 164 scans of twenty films.
const FILMS = [1.53, -0.08, -1.07, -0.82];
const FILMS_SPREAD = [
  3.45, -0.48, -4.41, 0.81,
  -0.48, 0.27, 0.67, -0.24,
  -4.41, 0.67, 6.82, -1.65,
  0.81, -0.24, -1.65, 0.92
];
// Frames of one roll: the light of their scenes differs, along the line from warm to cool
// and across it, ...
const LIGHT = [-0.41, 0.912];
const LIGHT_ALONG = 0.42;
const LIGHT_ACROSS = 0.16;
// ... a brighter scan (automatic exposure, a RAW decoded to its own white) moves base and
// greys together, for the layers' contrasts differ, ...
const EXPOSURE = [0.803, -0.596];
const EXPOSURE_SPREAD = 0.35;
// ... and the base is read to this.
const BASE_ERROR = 0.08;
const LEAST_ERROR = 0.1;
// Two frames alone are rather not one film, and the more frames are, the likelier the next one is.
const TOGETHER = -1.5;
const PER_SIZE = 0.5;
// A frame that fits a film by its greys, but for its base, joins it on odds from here.
const DESPITE_BASE = 1;
// Pairs are compared within blocks of this many frames first: rolls lie together in an import.
const BLOCK = 120;

const N = 4;

// A small symmetric positive matrix inverted, row by row in one array.
function inverse(matrix, n) {
  const a = Array.from(matrix);
  const b = Array.from({ length: n * n }, (_, i) => (i % (n + 1) === 0 ? 1 : 0));
  for (let i = 0; i < n; i++) {
    const pivot = a[i * n + i];
    for (let j = 0; j < n; j++) { a[i * n + j] /= pivot; b[i * n + j] /= pivot; }
    for (let k = 0; k < n; k++) {
      const factor = a[k * n + i];
      if (k === i || !factor) continue;
      for (let j = 0; j < n; j++) { a[k * n + j] -= factor * a[i * n + j]; b[k * n + j] -= factor * b[i * n + j]; }
    }
  }
  return b;
}

const times = (matrix, vector) => vector.map((_, i) => vector.reduce((sum, value, j) => sum + matrix[i * vector.length + j] * value, 0));

// The film a group of frames shows, as what is known of it: a 4 × 4 `weight` and the
// `pull` of its readings. Two groups that are one film simply add up.
const PRIOR = (() => { const weight = inverse(FILMS_SPREAD, N); return { weight, pull: times(weight, FILMS) }; })();

const root = new Float64Array(N * N);
const solved = new Float64Array(N);

// How likely the readings behind these sums are, for one film; the parts that do
// not depend on how frames are grouped are left out.
function likelihood(...groups) {
  let score = 0;
  for (let i = 0; i < N; i++) {
    let rest = PRIOR.pull[i];
    for (const { pull } of groups) rest += pull[i];
    for (let j = 0; j <= i; j++) {
      let sum = PRIOR.weight[i * N + j];
      for (const { weight } of groups) sum += weight[i * N + j];
      for (let k = 0; k < j; k++) sum -= root[i * N + k] * root[j * N + k];
      root[i * N + j] = i === j ? Math.sqrt(sum) : sum / root[j * N + j];
    }
    for (let k = 0; k < i; k++) rest -= root[i * N + k] * solved[k];
    solved[i] = rest / root[i * N + i];
    score += solved[i] * solved[i] / 2 - Math.log(root[i * N + i]);
  }
  return score;
}

const ALONE = likelihood();
const scored = (group) => ({ ...group, score: likelihood(group) });

// One frame's reading as such sums.
function groupOf({ base, greys, error }, frame) {
  const across = [LIGHT[1], -LIGHT[0]];
  const cell = (i, j) => {
    const exposure = EXPOSURE_SPREAD ** 2 * EXPOSURE[i % 2] * EXPOSURE[j % 2];
    if (i < 2 || j < 2) return exposure + (i === j ? BASE_ERROR ** 2 : 0);
    return exposure + LIGHT_ALONG ** 2 * LIGHT[i - 2] * LIGHT[j - 2] + LIGHT_ACROSS ** 2 * across[i - 2] * across[j - 2] + (i === j ? error ** 2 : 0);
  };
  const seen = base ? [0, 1, 2, 3] : [2, 3];
  const weights = inverse(seen.flatMap((i) => seen.map((j) => cell(i, j))), seen.length);
  const values = seen.map((i) => (i < 2 ? base[i] : greys[i - 2]));
  const weight = new Float64Array(N * N), pull = new Float64Array(N);
  seen.forEach((i, a) => seen.forEach((j, b) => {
    weight[i * N + j] = weights[a * seen.length + b];
    pull[i] += weights[a * seen.length + b] * values[b];
  }));
  return scored({ frames: [frame], weight, pull });
}

// How much likelier two groups are one film than two, and the group they make.
const odds = (a, b) => likelihood(a, b) - a.score - b.score + ALONE + TOGETHER + PER_SIZE * Math.log(Math.max(a.frames.length, b.frames.length));
const added = (a, b) => scored({ frames: [...a.frames, ...b.frames], weight: a.weight.map((w, k) => w + b.weight[k]), pull: a.pull.map((p, k) => p + b.pull[k]) });

// Joins groups while two of them are likelier one film than two.
function join(given) {
  const groups = [...given];
  const left = new Set(groups.keys());
  const table = groups.map((a, i) => groups.map((b, j) => (j > i ? odds(a, b) : 0)));
  for (;;) {
    let best = 0, one = -1, other = -1;
    for (const i of left) for (const j of left) if (j > i && table[i][j] > best) { best = table[i][j]; one = i; other = j; }
    if (one < 0) return [...left].map((i) => groups[i]);
    groups[one] = added(groups[one], groups[other]);
    left.delete(other);
    for (const k of left) if (k !== one) table[Math.min(one, k)][Math.max(one, k)] = odds(groups[one], groups[k]);
  }
}

/**
 * What a colour frame's analysis (channelData of printAnalysis.js) says of its film:
 * `base`, the colour of its film base, null unless it was `measured`; `greys`, that of
 * its greys; `error`, how far they may be off. Null where there is nothing to read.
 */
export function filmReading(channels, measured) {
  const prints = Array.isArray(channels) ? channels.map((channel) => channel?.print) : [];
  if (prints.length !== 3 || !prints.every((print) => print && Number.isFinite(print.at) && !print.grey)) return null;
  // The deep shadow is left out: it tells the film's fog more than its colour.
  const greys = prints[0].luma.map((_, k) => k).slice(1);
  const level = prints.map((print, c) => greys.reduce((sum, k) => sum + layerLevel(print.luma[k] + print.cast[k], c, print.bare), 0) / greys.length - print.at);
  return {
    base: measured ? [prints[0].at - prints[1].at, prints[2].at - prints[1].at] : null,
    greys: [level[0] - level[1], level[2] - level[1]],
    error: Math.max(LEAST_ERROR, prints[0].spread)
  };
}

/**
 * The films that at least `least` of the readings are on, the one with the most frames
 * first: `frames` by their index in `readings`, and those among them whose base was read
 * wrong (`misread`): the picture is this film's and the base is not, as when a crop missed
 * the picture's edge. A reading whose base a person `picked` is taken at its word.
 */
export function filmsOf(readings, least = 1) {
  let groups = readings.map(groupOf);
  if (groups.length > BLOCK) {
    const blocks = [];
    for (let at = 0; at < groups.length; at += BLOCK) blocks.push(...join(groups.slice(at, at + BLOCK)));
    groups = blocks;
  }
  groups = join(groups);
  const films = groups.filter(({ frames }) => frames.length >= least).map((group) => ({ group, misread: [] }));
  if (films.length) for (const frame of groups.filter(({ frames }) => frames.length < least).flatMap(({ frames }) => frames)) {
    if (!readings[frame].base || readings[frame].picked) continue;
    const picture = groupOf({ ...readings[frame], base: null }, frame);
    const [best] = films.map((film) => ({ film, by: odds(film.group, picture) })).sort((a, b) => b.by - a.by);
    if (best.by > DESPITE_BASE) best.film.misread.push(frame);
  }
  const inOrder = (a, b) => a - b;
  return films.map(({ group, misread }) => ({ frames: [...group.frames, ...misread].sort(inOrder), misread: misread.sort(inOrder) }))
    .sort((a, b) => b.frames.length - a.frames.length || a.frames[0] - b.frames[0]);
}
