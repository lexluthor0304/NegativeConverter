import { CLEAR_FILM, isMeasuredBase } from './clearFilmBase.js';
import { checkedPrint } from '../silvercore/print/printAnalysis.js';
import { isPrintModel } from '../silvercore/print/printLooks.js';
import { filmReading, filmsOf } from '../silvercore/print/printFilms.js';
import { rollPrintData } from '../silvercore/print/printRoll.js';
import { rollAxisLevels } from '../silvercore/analysis/neutralAxis.js';
import { checkedResponse } from '../silvercore/analysis/densityResponse.js';
// Whole-roll analysis: a minilab looks at the entire roll before printing and
// then varies only the exposure per frame. These helpers aggregate per-frame
// measurements (film base, histogram levels, negative density) into one roll
// film base and one shared channelData, flag frames that do not belong to the
// roll, and turn per-frame density differences into exposure offsets.
// Pure functions; no DOM, no engine imports.
import { sanitizeLayerCurves } from '../pipeline/layerCurves.js';

const ROLL_REASONS = Object.freeze(['base-colour', 'base-density', 'no-base', 'other-film']);
// So many frames of one film are matched to each other; fewer are treated on their own.
const MATCHED_FRAMES = 3;

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function weightedMedian(values, weights) {
  const pairs = values.map((value, i) => ({ value, weight: weights ? weights[i] : 1 })).filter((p) => Number.isFinite(p.value) && p.weight > 0);
  if (!pairs.length) return NaN;
  pairs.sort((a, b) => a.value - b.value);
  const total = pairs.reduce((s, p) => s + p.weight, 0);
  let acc = 0;
  for (const p of pairs) {
    acc += p.weight;
    if (acc >= total / 2) return p.value;
  }
  return pairs[pairs.length - 1].value;
}

function percentile(values, fraction) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return NaN;
  const index = clamp(Math.round((sorted.length - 1) * fraction), 0, sorted.length - 1);
  return sorted[index];
}

// Chromaticity of a film base: channel shares that do not change with the
// light-box brightness, plus the brightness itself.
export function baseChromaticity(base) {
  if (!base) return null;
  const r = Number(base.r); const g = Number(base.g); const b = Number(base.b);
  if (![r, g, b].every(Number.isFinite)) return null;
  const sum = r + g + b;
  if (sum <= 0) return null;
  return { r: r / sum, b: b / sum, luminance: sum / 3 };
}

function baseWeight(base) {
  if (!base) return 0;
  if (isMeasuredBase(base)) return 3;
  const confidence = Number(base.confidence);
  return 1 + (Number.isFinite(confidence) ? clamp(confidence, 0, 1) : 0.5);
}

// Mean linear luminance of the negative inside an inset region. Used for the
// per-frame exposure offset; relative between frames, so gamma only needs to
// be consistent (sRGB-ish 2.2 is assumed for 8-bit data).
export function measureNegativeMean(imageData, insetFraction = 0.1) {
  if (!imageData || !imageData.data) return NaN;
  const { width, height, data } = imageData;
  const inset = clamp(Number(insetFraction) || 0, 0, 0.45);
  const x0 = Math.floor(width * inset); const x1 = Math.ceil(width * (1 - inset));
  const y0 = Math.floor(height * inset); const y1 = Math.ceil(height * (1 - inset));
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 60000)));
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) lut[i] = Math.pow(i / 255, 2.2);
  let sum = 0; let count = 0;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      sum += 0.2126 * lut[data[i]] + 0.7152 * lut[data[i + 1]] + 0.0722 * lut[data[i + 2]];
      count++;
    }
  }
  return count ? sum / count : NaN;
}

// A film base sampled on the rebate or picked by the user (isMeasuredBase) is the
// film's own. Any other one was read off the picture area: it is the base plus
// whatever the picture put on it, so it is never thinner than the base, and it is
// usually denser and of another colour.

const BASE_KEYS = Object.freeze(['r', 'g', 'b']);
const BASE_KEYS_16 = Object.freeze(['r16', 'g16', 'b16']);
// A frame counts as thinner than the middle of the roll from this margin on.
const THIN_MARGIN = 0.03;
// A channel within this much of the roll's base is neither thinner nor denser.
// A RAW decode scales every frame to its own brightest percent, so the
// brightest channel of a base reading sits near the top in every frame and
// moves by a few percent with what the frame shows.
const CHANNEL_TOLERANCE = 0.08;

// How a base read off the picture stands to the roll's base: 'denser' (the base
// under picture content; also when no channel differs), 'thinner' (the frame
// shows the film thinner than the roll's estimate), or 'mixed' (thinner in one
// channel and denser in another, which no picture content does to a base).
function baseRelation(base, reference) {
  let thinner = false; let denser = false;
  for (const key of BASE_KEYS) {
    const ratio = Number(base[key]) / reference[key];
    if (ratio > 1 + CHANNEL_TOLERANCE) thinner = true;
    else if (ratio < 1 / (1 + CHANNEL_TOLERANCE)) denser = true;
  }
  return thinner && denser ? 'mixed' : thinner ? 'thinner' : 'denser';
}

function middleValue(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const n = sorted.length;
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

// The thin frames are believed when they are at least three and this share of
// the roll: one or two frames can be another stock, or a scan made with more
// light.
const THIN_FRAMES_MIN = 3;
const THIN_FRAMES_MIN_SHARE = 0.15;

// The roll's base when no frame has a measured one. Every base was then read
// off a picture, and the frames that show the least density say the most about
// the film: the median of all frames sits in the picture and only starts the
// search. The frames thinner than it in every channel give the base, as the
// median of each channel. Null when they are too few, and the median of all
// frames is then the estimate.
function thinFramesBase(list, chroma, median) {
  const thin = [];
  let readings = 0;
  list.forEach((frame, i) => {
    const c = chroma[i];
    if (!c) return;
    readings++;
    if (c.luminance <= median.luminance * (1 + THIN_MARGIN)) return;
    if (!BASE_KEYS.every((key) => Number(frame.filmBase[key]) >= median[key] / (1 + THIN_MARGIN))) return;
    thin.push(frame.filmBase);
  });
  if (thin.length < Math.max(THIN_FRAMES_MIN, Math.ceil(readings * THIN_FRAMES_MIN_SHARE))) return null;
  const shared = {};
  for (const key of BASE_KEYS) shared[key] = middleValue(thin.map((base) => Number(base[key])));
  if (thin.every((base) => BASE_KEYS_16.every((key) => Number.isFinite(Number(base[key]))))) {
    for (const key of BASE_KEYS_16) shared[key] = middleValue(thin.map((base) => Number(base[key])));
  }
  return shared;
}

// Whether the roll's base was measured on bare film, and otherwise the clearest
// film any of its frames shows (filmBaseDetection.js): no frame may lie on the
// bright side of the reference its densities are read over.
function rollBaseEvidence(agreeing, all) {
  const primaries = agreeing.length && agreeing.every((base) => base?.primaries === 'camera') ? { primaries: 'camera' } : {};
  if (agreeing.filter((base) => base?.bare === true || base?.method === 'manual').length * 2 > agreeing.length) return { ...primaries, bare: true };
  const clearest = all.map((base) => base?.clearest).filter((values) => Array.isArray(values) && values.length === 3);
  return clearest.length ? { ...primaries, clearest: [0, 1, 2].map((c) => Math.max(...clearest.map((values) => values[c]))) } : primaries;
}

const stopsOff = (mean, rollMean) => (Number.isFinite(mean) && mean > 0 && Number.isFinite(rollMean) && rollMean > 0
  ? Number(clamp(Math.log2(mean / rollMean), -2, 2).toFixed(3)) : 0);
const middleMean = (means) => { const seen = means.map(Number).filter((v) => Number.isFinite(v) && v > 0); return seen.length ? percentile(seen, 0.5) : NaN; };

// The base record of a roll, or of one film in it, from the frames that show it.
function baseRecord(bases, { shared = null, evidence, confidence, samples, spread }) {
  const w = bases.map(baseWeight);
  const pick = (key) => (shared ? shared[key] : weightedMedian(bases.map((base) => Number(base[key])), w));
  const r = pick('r'); const g = pick('g'); const b = pick('b');
  const has16 = shared ? Number.isFinite(shared.r16) : bases.every((base) => Number.isFinite(Number(base.r16)));
  const r16 = has16 ? pick('r16') : Math.round(r * 257);
  const g16 = has16 ? pick('g16') : Math.round(g * 257);
  const b16 = has16 ? pick('b16') : Math.round(b * 257);
  return {
    r: Math.round(clamp(r, 1, 255)), g: Math.round(clamp(g, 1, 255)), b: Math.round(clamp(b, 1, 255)),
    r16: Math.round(clamp(r16, 1, 65535)), g16: Math.round(clamp(g16, 1, 65535)), b16: Math.round(clamp(b16, 1, 65535)),
    method: 'roll',
    ...evidence,
    precision: has16 ? 16 : 8,
    confidence: Number(clamp(confidence, 0, 0.98).toFixed(3)),
    samples,
    spread: Number(spread.toFixed(4))
  };
}

// The films of a print roll, the one with the most frames first, each with its frames and
// those of them whose base was read wrong. A frame that is on none is printed on its own.
function filmsOfRoll(list) {
  const known = list.filter((frame) => baseChromaticity(frame.filmBase));
  const readings = known.map((frame) => filmReading(frame.channelData, isMeasuredBase(frame.filmBase)));
  // Two frames cannot outvote each other, and a black and white film has no colour to tell it by.
  if (list.length < MATCHED_FRAMES || !readings.some(Boolean)) return known.length ? [{ frames: known, misread: [] }] : [];
  const read = known.filter((_, i) => readings[i]);
  const films = filmsOf(read.map((frame) => ({ ...readings[known.indexOf(frame)], picked: frame.filmBase.method !== CLEAR_FILM })), MATCHED_FRAMES);
  return films.map(({ frames, misread }) => ({ frames: frames.map((i) => read[i]), misread: misread.map((i) => read[i]) }));
}

// A film's base: what was measured on its frames, or the best guess of them all. It serves the
// frames that did not show theirs, and as a guess even where it was measured: how much light
// their scan had is not known (a RAW is decoded to the brightness of its own picture).
function baseOfFilm(bases) {
  const measured = bases.filter(isMeasuredBase);
  const seen = measured.length ? measured : bases;
  const median = Object.fromEntries(BASE_KEYS.map((key) => [key, weightedMedian(seen.map((base) => Number(base[key])))]));
  median.luminance = (median.r + median.g + median.b) / 3;
  const { bare, ...evidence } = rollBaseEvidence(seen, seen);
  return baseRecord(seen, {
    shared: measured.length ? null : thinFramesBase(seen.map((filmBase) => ({ filmBase })), seen.map(baseChromaticity), median),
    evidence, confidence: measured.length ? 0.95 : 0.6, samples: bases.length, spread: 0
  });
}

// A roll that is printed (silvercore/print): every frame keeps its exposure and its
// contrast, and what the frames of one film share is how the film's layers stand to
// each other. Frames that came in together need not be one film: each film is matched
// to itself. A frame whose base was measured is printed over it, the others over their film's.
function aggregatePrints(list) {
  const films = filmsOfRoll(list);
  const placed = new Map();
  const bases = films.map(({ frames, misread }, film) => {
    const own = frames.filter((frame) => isMeasuredBase(frame.filmBase) && !misread.includes(frame));
    const filmBase = baseOfFilm((own.length ? own : frames).map((frame) => frame.filmBase));
    const mean = middleMean(frames.map((frame) => frame.negativeMean));
    for (const frame of frames) placed.set(frame, { film, offsetStops: stopsOff(Number(frame.negativeMean), mean), filmBase: own.includes(frame) ? frame.filmBase : filmBase });
    return filmBase;
  });
  return rebalancePrints({
    count: list.length, usable: placed.size, outlierCount: list.length - placed.size, films: films.length, filmBase: bases[0] || null,
    frames: list.map((frame) => ({
      id: frame.id, film: null, outlier: !placed.has(frame), baseDelta: null, offsetStops: 0, filmBase: frame.filmBase || null,
      reasons: placed.has(frame) ? [] : [baseChromaticity(frame.filmBase) ? 'other-film' : 'no-base'], ...placed.get(frame)
    }))
  }, new Map(list.map((frame) => [frame.id, frame.channelData])));
}

/**
 * A print roll (aggregateRollAnalysis) with every film balanced by what its frames read:
 * `levels`, their channelData by id, each analysed over the base the roll gives it.
 */
export function rebalancePrints(roll, levels) {
  const balanced = new Map();
  for (let film = 0; film < roll.films; film++) {
    const ids = roll.frames.filter((frame) => frame.film === film && levels.get(frame.id)).map((frame) => frame.id);
    rollPrintData(ids.map((id) => levels.get(id)))?.forEach((channelData, i) => balanced.set(ids[i], channelData));
  }
  const frames = roll.frames.map(({ channelData, ...frame }) => (balanced.has(frame.id) ? { ...frame, channelData: balanced.get(frame.id) } : frame));
  return { ...roll, frames, channelData: frames.find((frame) => frame.film === 0 && frame.channelData)?.channelData || null };
}

// Aggregates per-frame measurements. Each frame: { id, filmBase, channelData,
// negativeMean }. channelData is the SilverCore analysis (3 channels with
// whitePointOrigin / blackPointOrigin in 16-bit units and meanPoint in 0..1).
// `options.print`: the frames are printed, see aggregatePrints. What follows is for
// the colour models that share a roll's levels.
export function aggregateRollAnalysis(frames, options = {}) {
  const baseTolerance = Number.isFinite(options.baseTolerance) ? options.baseTolerance : 0.03;
  const luminanceTolerance = Number.isFinite(options.luminanceTolerance) ? options.luminanceTolerance : 0.35;
  const list = Array.isArray(frames) ? frames.filter((f) => f && f.id !== undefined) : [];
  const result = { count: list.length, usable: 0, filmBase: null, channelData: null, frames: [], outlierCount: 0 };
  if (options.print) return aggregatePrints(list);
  if (!list.length) return result;

  const chroma = list.map((f) => baseChromaticity(f.filmBase));
  const weights = list.map((f) => baseWeight(f.filmBase));
  const medianOf = (key) => weightedMedian(list.map((f, i) => (chroma[i] ? Number(f.filmBase[key]) : NaN)), weights);
  const median = { r: medianOf('r'), g: medianOf('g'), b: medianOf('b') };
  median.luminance = (median.r + median.g + median.b) / 3;
  // Scans that show no rebate (a camera scan framed on the picture) have no
  // measured base on any frame.
  const shared = list.some((f) => isMeasuredBase(f.filmBase)) ? null : thinFramesBase(list, chroma, median);
  const reference = shared || median;
  const sharedChroma = shared ? baseChromaticity(shared) : null;
  const medR = sharedChroma ? sharedChroma.r : weightedMedian(chroma.map((c) => (c ? c.r : NaN)), weights);
  const medB = sharedChroma ? sharedChroma.b : weightedMedian(chroma.map((c) => (c ? c.b : NaN)), weights);
  const medLum = sharedChroma ? sharedChroma.luminance : weightedMedian(chroma.map((c) => (c ? c.luminance : NaN)), weights);

  const annotated = list.map((frame, i) => {
    const c = chroma[i];
    const reasons = [];
    // A base read off the picture whose colour differs from the roll's is
    // still the roll's film in two cases, and then says nothing about the
    // base itself. Denser: the base under picture content, as a sky or a wall
    // is. Thinner, in a roll that has no measured base: the frame shows the
    // film thinner than the roll's estimate, which only puts the true base
    // further out. That holds while no channel is past the brightness
    // tolerance: a frame further out (a night scene, a tunnel) is thinner
    // than the levels the roll's denser frames set, and they would clip it,
    // so it keeps its own analysis. Against a measured base a thinner reading
    // stays an outlier: no film is thinner than its own base.
    let content = false;
    if (!c) reasons.push('no-base');
    else {
      const colourOff = Math.abs(c.r - medR) > baseTolerance || Math.abs(c.b - medB) > baseTolerance;
      const ratio = medLum > 0 ? c.luminance / medLum : 1;
      const densityOff = ratio < 1 - luminanceTolerance || ratio > 1 / (1 - luminanceTolerance);
      if (colourOff && !isMeasuredBase(frame.filmBase)) {
        const relation = baseRelation(frame.filmBase, reference);
        const withinReach = BASE_KEYS.every((key) => Number(frame.filmBase[key]) <= reference[key] / (1 - luminanceTolerance));
        content = relation === 'denser' || (relation === 'thinner' && shared !== null && withinReach);
      }
      if (colourOff && !content) reasons.push('base-colour');
      if (densityOff && !content) reasons.push('base-density');
    }
    const baseDelta = c ? Math.max(Math.abs(c.r - medR), Math.abs(c.b - medB)) : null;
    return { frame, reasons, outlier: reasons.length > 0, baseDelta, content };
  });
  // A roll of two frames cannot outvote itself: with fewer than three frames only
  // the missing-base case counts as an outlier.
  if (list.length < 3) {
    for (const entry of annotated) {
      entry.reasons = entry.reasons.filter((r) => r === 'no-base');
      entry.outlier = entry.reasons.length > 0;
    }
  }
  const inliers = annotated.filter((e) => !e.outlier);
  result.usable = inliers.length;
  result.outlierCount = annotated.length - inliers.length;

  // The frames whose own base agrees with the roll's give the roll base; a
  // frame that joined as picture content or as a thinner reading takes it
  // and adds nothing.
  const agreeing = inliers.some((e) => !e.content) ? inliers.filter((e) => !e.content) : inliers;
  if (inliers.length) {
    const spread = Math.max(0, ...agreeing.map((e) => e.baseDelta || 0));
    result.filmBase = baseRecord(agreeing.map((e) => e.frame.filmBase), {
      shared, spread, samples: inliers.length,
      evidence: rollBaseEvidence(agreeing.map((e) => e.frame.filmBase), inliers.map((e) => e.frame.filmBase)),
      confidence: 0.6 + 0.35 * clamp(1 - spread / baseTolerance, 0, 1)
    });
  }

  const withChannels = inliers.filter((e) => Array.isArray(e.frame.channelData) && e.frame.channelData.length === 3);
  if (withChannels.length) {
    // Only pool observations from compatible colour negatives. Mixed or
    // weak rolls retain the previous robust per-channel levels.
    result.channelData = rollAxisLevels(withChannels.map(e => e.frame.axis)) ?? [0, 1, 2].map((ch) => {
      const whites = withChannels.map((e) => Number(e.frame.channelData[ch].whitePointOrigin));
      const blacks = withChannels.map((e) => Number(e.frame.channelData[ch].blackPointOrigin));
      const means = withChannels.map((e) => Number(e.frame.channelData[ch].meanPoint));
      return {
        // Robust roll-wide range: the 20th percentile of the dark ends and the
        // 80th percentile of the bright ends, so one odd frame cannot flatten the roll.
        whitePointOrigin: Math.round(percentile(whites, 0.2)),
        blackPointOrigin: Math.round(percentile(blacks, 0.8)),
        meanPoint: Number(percentile(means, 0.5).toFixed(4)),
        settingName: withChannels[0].frame.channelData[ch].settingName || ['ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue'][ch]
      };
    });
  }

  const rollMean = middleMean(inliers.map((e) => e.frame.negativeMean));
  // A thinner (brighter) negative is underexposed: the positive needs more exposure.
  result.frames = annotated.map((e) => ({
    id: e.frame.id, outlier: e.outlier, reasons: e.reasons, baseDelta: e.baseDelta === null ? null : Number(e.baseDelta.toFixed(4)),
    offsetStops: stopsOff(Number(e.frame.negativeMean), rollMean), filmBase: result.filmBase
  }));
  return result;
}

// --- exposure mapping -----------------------------------------------------------------

// CurveEngine's exposure layer (slider units -300..300): positive values apply
// 1 - (1 - x)^(1 + 0.02e), negative values scale by
// 1 - 0.008u / (1 - 0.02u) up to u = 20 and an exponential tail beyond. This
// inverts the response at mid-grey so an offset in stops maps to slider units.
const TAIL_START = 20;
const TAIL_SCALE = 1 - (0.008 * TAIL_START) / (1 - 0.02 * TAIL_START);
const TAIL_DECAY = (0.008 / Math.pow(1 - 0.02 * TAIL_START, 2)) / TAIL_SCALE;

export function exposureMidGreyResponse(units) {
  if (!units) return 0.5;
  if (units > 0) return 1 - Math.pow(0.5, 1 + units * 0.02);
  const u = -units;
  const scale = u <= TAIL_START ? 1 - (0.008 * u) / (1 - 0.02 * u) : TAIL_SCALE * Math.exp(-TAIL_DECAY * (u - TAIL_START));
  return 0.5 * scale;
}

export function exposureUnitsForStops(stops) {
  const s = clamp(Number(stops) || 0, -2, 0.95);
  if (Math.abs(s) < 1e-4) return 0;
  const target = 0.5 * Math.pow(2, s);
  if (s > 0) {
    const power = Math.log(1 - target) / Math.log(0.5);
    return Math.round(clamp((power - 1) / 0.02, 0, 300));
  }
  let lo = 0; let hi = 300;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (exposureMidGreyResponse(-mid) > target) lo = mid; else hi = mid;
  }
  return -Math.round((lo + hi) / 2);
}

// --- settings -----------------------------------------------------------------------------

function sanitizeChannelData(input) {
  if (!Array.isArray(input) || input.length !== 3) return null;
  const names = ['ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue'];
  const channels = input.map((ch, i) => {
    if (!ch || typeof ch !== 'object') return null;
    const response = checkedResponse(ch.densityResponse);
    const print = checkedPrint(ch.print);
    const white = Number(ch.whitePointOrigin); const black = Number(ch.blackPointOrigin); const mean = Number(ch.meanPoint);
    if (![white, black, mean].every(Number.isFinite)) return null;
    return {
      whitePointOrigin: Math.round(clamp(white, 0, 65535)),
      blackPointOrigin: Math.round(clamp(black, 0, 65535)),
      meanPoint: Number(clamp(mean, 0, 1).toFixed(4)),
      ...(response ? { densityResponse: response } : {}),
      ...(print ? { print } : {}),
      settingName: typeof ch.settingName === 'string' ? ch.settingName.slice(0, 40) : names[i]
    };
  });
  return channels.every(Boolean) ? channels : null;
}

// Per-file record persisted as settings.rollFrame.
export function sanitizeRollFrameForSettings(input) {
  if (!input || typeof input !== 'object') return null;
  const channelData = sanitizeChannelData(input.channelData);
  const offset = Number(input.offsetStops);
  const reasons = Array.isArray(input.reasons) ? input.reasons.filter((r) => ROLL_REASONS.includes(r)).slice(0, 4) : [];
  const record = {
    rollId: typeof input.rollId === 'string' ? input.rollId.slice(0, 40) : null,
    locked: Boolean(input.locked) && channelData !== null,
    channelData,
    offsetStops: Number.isFinite(offset) ? Number(clamp(offset, -3, 3).toFixed(3)) : 0,
    equalize: Boolean(input.equalize),
    outlier: Boolean(input.outlier),
    reasons
  };
  // The roll's layer curves and the roll's levels measured under them
  // (layerCurves.js): a locked frame of an aged colour roll only, so every
  // other record is what it was.
  const layers = record.locked ? sanitizeRollLayers(input.layers) : null;
  if (layers) record.layers = layers;
  return record;
}

function sanitizeRollLayers(input) {
  if (!input || typeof input !== 'object') return null;
  const curves = sanitizeLayerCurves(input.curves);
  const channelData = sanitizeChannelData(input.channelData);
  return curves && channelData ? { curves, channelData } : null;
}

// The layer curves a frame converts with: the roll's, while the frame is
// locked to the roll and its colour correction is on. Null otherwise.
export function rollFrameLayers(rollFrame, colorCorrected) {
  return colorCorrected && rollFrame && rollFrame.locked && !rollFrame.outlier && rollFrame.layers ? rollFrame.layers : null;
}

// A thin (bright) negative inverts to a dark positive, so a positive offset
// (frame brighter than the roll) is brightened in the positive.
export function rollFrameExposureUnits(rollFrame) {
  if (!rollFrame || !rollFrame.equalize || rollFrame.outlier) return 0;
  // The print model exposes every frame by its own greys (rollFrameLevels).
  if (rollFrame.channelData?.[0]?.print) return 0;
  return exposureUnitsForStops(rollFrame.offsetStops);
}

/**
 * What the roll measured, for a photo that converts with the kind of model it was measured
 * for: the levels of a print are other numbers than those of the earlier models. A photo
 * whose look goes from one kind to the other is measured on its own.
 */
export function rollFrameFor({ rollFrame, coreColorModel }) {
  return rollFrame && Boolean(rollFrame.channelData?.[0]?.print) === isPrintModel(coreColorModel) ? rollFrame : null;
}

/**
 * The levels a locked frame converts with. In the print model a frame prints at
 * its own exposure; with `equalize` off, all of them at the roll's, as a contact
 * sheet shows them.
 */
export function rollFrameLevels(rollFrame) {
  const levels = rollFrame?.channelData;
  if (!levels?.[0]?.print?.rollLuma || rollFrame.equalize) return levels || null;
  return levels.map((channel) => ({ ...channel, print: { ...channel.print, luma: channel.print.rollLuma } }));
}

// Input is restricted to one import transaction by the caller. Mixed named
// stocks and colour/B&W must never acquire each other's base or channel data.
// `again`: the roll has grown. Frames that are matched already count as well,
// and are matched once more where others have joined them.
export function groupAutomaticRollFrames(items, { again = false } = {}) {
  const kindOf = ({ importId, settings }) => JSON.stringify([importId || '', settings.filmType]);
  const stockOf = ({ settings }) => String(settings.filmEdge?.filmName || '').trim().toUpperCase();
  const frames = items.filter(({ settings: s, savedSettings, isDirty, userEdited }) => s && !savedSettings && !isDirty && !userEdited
    && (again || !s.rollFrame) && s.filmBase?.method !== 'manual' && ['color', 'bw'].includes(s.filmType));
  const stocks = new Map();
  for (const item of frames) if (stockOf(item)) stocks.set(kindOf(item), (stocks.get(kindOf(item)) || new Set()).add(stockOf(item)));
  const groups = new Map();
  for (const item of frames) {
    // A frame whose edge could not be read is on the film that the others name, unless they name several.
    const key = stocks.get(kindOf(item))?.size > 1 ? kindOf(item) + stockOf(item) : kindOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.values()].filter(group => group.length >= 3 && group.some(item => !item.settings.rollFrame));
}
