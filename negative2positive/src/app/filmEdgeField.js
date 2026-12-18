// The light's field read off the film's edge (docs/camera-scanning.md,
// "Film edge"). A camera scan that shows the perforations shows unexposed
// film on every frame, whatever the picture is: the rebate beside the
// perforations. Where the roll's own estimate (rollFlatField.js) finds too
// little unexposed film inside the pictures, and the light through the
// perforations (bareLightField.js) is clipped, as it is whenever the exposure
// was set for the film, the rebate still carries the field: the same film
// base everywhere, under the light of each place.
//
// Per frame, on the same cells as the other two (sampleFieldCells):
//
//   - Bare light. Cells at the clipping point, or far above the film, are
//     the light through a perforation. A frame has to show a row of them on
//     each side to be read at all: without perforations the brightest film
//     may be picture.
//   - The film. The least dense film is the brightest thing on the frame
//     that is not bare light; its colour is that of the quiet cells up there.
//     A cell of that colour, quiet, and within the light's reach of that
//     level may be unexposed film. Cells beside bare light or the holder are
//     the rebate and count in full, the others (the gaps between pictures,
//     deep shadows) half.
//   - The surface. A quadratic in log light is fitted to those cells as an
//     upper envelope: a cell below the surface has some density and is let
//     go, a cell on it is film. The two rebates hold the surface along the
//     film and its slope across; its curvature across leans on the curvature
//     along (a light's hot spot is round) unless cells between them say
//     otherwise.
//   - Not taken on trust. The rebate has to be found along most of the film
//     on both sides, the supported cells have to lie on the surface, and a
//     surface flatter than the other estimates' threshold is no field.
//
// The field is achromatic, like the roll's: thin exposure tints the film.
import { rollFlatFieldInternals } from '../pipeline/rollFlatField.js';

const VALUE_MIN = 0.002;
const VALUE_MAX = 0.985;
// Bare light is at least this far above the film (log): film base holds back
// more than half of it in every channel.
const BARE_ABOVE = 0.45;
// Share of the frame that may be bare light: more is a leader or the end of
// a strip, where the film is not the frame.
const BARE_SHARE_MAX = 0.12;
const BARE_CELLS_MIN = 6;
const CEILING_QUANTILE = 0.97;
// How far below its brightest film a frame's unexposed film may sit because
// the light falls off (log).
const REACH = 0.9;
const CHROMA_SIGMA = 0.045;
// Texture a cell may have, as a multiple of the frame's quietest film.
const TEXTURE_FACTOR = 2.5;
const QUIET_QUANTILE = 0.2;
// Cells within this distance of bare light or the holder are the rebate.
const EDGE_REACH = 2;
const EDGE_WEIGHT = 1;
const INNER_WEIGHT = 0.5;
// Residual scale of the envelope never goes below this (cell noise).
const SCALE_FLOOR = 0.015;
// Curvature across the film leans on the curvature along it this much.
const ROUND_PRIOR = 3;
const TWIST_PRIOR = 1;
const SUPPORTED = 0.5;
const SUPPORT_CELLS_MIN = 30;
// Share of the film's length the rebate has to be found along, on each side.
const SIDE_SPAN_MIN = 0.55;
const RESIDUAL_MAX = 0.045;
// A field flatter than this is left alone (log range, 2nd to 98th percentile).
const FIELD_RANGE_MIN = 0.06;
// A light does not fall off by more than this across one frame (log).
const FIELD_RANGE_MAX = 1.6;

function percentile(values, fraction) {
  if (!values.length) return 0;
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor(sorted.length * fraction)))];
}

function median(values) {
  return percentile(values, 0.5);
}

// Solves the symmetric system a·x = b (n unknowns) by Gaussian elimination
// with partial pivoting; null when it is singular.
function solve(a, b, n) {
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let row = col + 1; row < n; row++) {
      const factor = m[row][col] / m[col][col];
      if (factor === 0) continue;
      for (let k = col; k <= n; k++) m[row][k] -= factor * m[col][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = m[row][n];
    for (let k = row + 1; k < n; k++) sum -= m[row][k] * x[k];
    x[row] = sum / m[row][row];
  }
  return x;
}

// Cells within `radius` (Chebyshev) of a marked one.
function near(mask, gw, gh, radius) {
  const out = new Uint8Array(gw * gh);
  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      if (!mask[cy * gw + cx]) continue;
      const y1 = Math.min(gh - 1, cy + radius); const x1 = Math.min(gw - 1, cx + radius);
      for (let yy = Math.max(0, cy - radius); yy <= y1; yy++) {
        for (let xx = Math.max(0, cx - radius); xx <= x1; xx++) out[yy * gw + xx] = 1;
      }
    }
  }
  return out;
}

/**
 * The light of one frame, from the unexposed film at its edge.
 *
 * @param {{ width: number, height: number, transfer?: string, data: Float32Array }} cells
 *   the frame's field cells (rollFlatField.js, sampleFieldCells).
 * @param {(event: object) => void} [trace] hears why a frame was left out (diagnostics).
 * @returns {{ field: Float64Array, film: Uint8Array, gw: number, gh: number, stats: { support: number, rebate: number, bare: number, residual: number, range: number, along: 'x' | 'y' } } | null}
 *   `field` is the log light per cell, up to a constant; `film` marks the
 *   cells that are film or perforation (not the holder). Null when the frame
 *   does not show its perforations, or its rebate does not show a light.
 */
export function estimateFilmEdgeField(cells, trace = () => {}) {
  if (!cells || !(cells.data instanceof Float32Array)) return null;
  const { width: gw, height: gh, data } = cells;
  const n = gw * gh;
  if (!(gw >= 16) || !(gh >= 16) || data.length < n * 4) return null;

  const y = new Float64Array(n); const qr = new Float64Array(n); const qb = new Float64Array(n);
  const valid = new Uint8Array(n); const clipped = new Uint8Array(n); const dark = new Uint8Array(n);
  const greens = [];
  for (let c = 0; c < n; c++) {
    const r = data[c * 4]; const g = data[c * 4 + 1]; const b = data[c * 4 + 2];
    const lg = Math.log(Math.max(g, 1e-6));
    y[c] = lg; qr[c] = Math.log(Math.max(r, 1e-6)) - lg; qb[c] = Math.log(Math.max(b, 1e-6)) - lg;
    const lo = Math.min(r, g, b); const hi = Math.max(r, g, b);
    if (hi >= VALUE_MAX) clipped[c] = 1;
    else if (lo <= VALUE_MIN) dark[c] = 1;
    else { valid[c] = 1; greens.push(lg); }
  }
  if (greens.length < 150) return null;

  // Bare light: clipped cells, and unclipped ones far above the film (a cell
  // that is part perforation). The film's level is the brightest the cells
  // that are not clipped reach; perforations that are not clipped at all are
  // the brightest thing themselves, and such a frame is not read.
  const bare = clipped.slice();
  const top = percentile(greens, CEILING_QUANTILE);
  for (let c = 0; c < n; c++) if (valid[c] && y[c] > top + BARE_ABOVE) bare[c] = 1;
  let bareCells = 0;
  for (let c = 0; c < n; c++) { if (bare[c]) { bareCells++; valid[c] = 0; } }
  if (bareCells < BARE_CELLS_MIN || bareCells > n * BARE_SHARE_MAX) { trace({ left: 'bare', cells: bareCells }); return null; }

  // The perforations run along the film: a line of cells along it crosses
  // many of them, a line across it one on each side.
  const runs = (count, step, start) => {
    let found = 0; let inside = false;
    for (let k = 0; k < count; k++) {
      const on = bare[start + k * step] === 1;
      if (on && !inside) found++;
      inside = on;
    }
    return found;
  };
  let runsX = 0; let runsY = 0;
  for (let cy = 0; cy < gh; cy++) runsX = Math.max(runsX, runs(gw, 1, cy * gw));
  for (let cx = 0; cx < gw; cx++) runsY = Math.max(runsY, runs(gh, gw, cx));
  if (Math.max(runsX, runsY) < 3) { trace({ left: 'perforations', runs: Math.max(runsX, runsY) }); return null; }
  const along = runsX >= runsY ? 'x' : 'y';
  // Two rows of them: bare cells on both sides of the film's middle.
  const acrossOf = (c) => (along === 'x' ? Math.floor(c / gw) / (gh - 1) : (c % gw) / (gw - 1));
  const alongOf = (c) => (along === 'x' ? (c % gw) / (gw - 1) : Math.floor(c / gw) / (gh - 1));
  let bareLow = 0; let bareHigh = 0;
  for (let c = 0; c < n; c++) { if (bare[c]) { if (acrossOf(c) < 0.5) bareLow++; else bareHigh++; } }
  if (bareLow < 2 || bareHigh < 2) { trace({ left: 'sides', low: bareLow, high: bareHigh }); return null; }

  // The film's colour: the quiet cells at its brightest level.
  const nearTop = [];
  for (let c = 0; c < n; c++) if (valid[c] && y[c] > top - 0.3) nearTop.push(c);
  if (nearTop.length < 12) return null;
  const quietLimit = percentile(nearTop.map((c) => data[c * 4 + 3]), 0.5);
  let cr = median(nearTop.filter((c) => data[c * 4 + 3] <= quietLimit).map((c) => qr[c]));
  let cb = median(nearTop.filter((c) => data[c * 4 + 3] <= quietLimit).map((c) => qb[c]));
  for (let iteration = 0; iteration < 4; iteration++) {
    let sr = 0; let sb = 0; let sw = 0;
    for (const c of nearTop) {
      const d = Math.hypot(qr[c] - cr, qb[c] - cb) / CHROMA_SIGMA;
      const w = Math.exp(-d * d);
      sr += w * qr[c]; sb += w * qb[c]; sw += w;
    }
    if (sw < 4) return null;
    cr = sr / sw; cb = sb / sw;
  }

  // Candidates: of the film's colour, within the light's reach, quiet.
  const edge = near(Uint8Array.from(bare, (v, c) => (v || dark[c] ? 1 : 0)), gw, gh, EDGE_REACH);
  const prior = new Float64Array(n);
  const textures = [];
  for (let c = 0; c < n; c++) {
    if (!valid[c] || y[c] < top - REACH) continue;
    const d = Math.hypot(qr[c] - cr, qb[c] - cb) / CHROMA_SIGMA;
    const w = Math.exp(-d * d);
    if (w < 0.2) continue;
    prior[c] = w * (edge[c] ? EDGE_WEIGHT : INNER_WEIGHT);
    textures.push(data[c * 4 + 3]);
  }
  if (textures.length < SUPPORT_CELLS_MIN) return null;
  const texture0 = Math.max(percentile(textures, QUIET_QUANTILE), 1e-5);
  for (let c = 0; c < n; c++) {
    if (!(prior[c] > 0)) continue;
    const over = (data[c * 4 + 3] - TEXTURE_FACTOR * texture0) / texture0;
    if (over > 0) prior[c] *= Math.exp(-over * over);
  }

  // Upper envelope: a quadratic in log light, by reweighted least squares.
  // Coordinates are centred, in units of half the grid's longer side.
  const half = Math.max(gw, gh) / 2;
  const px = new Float64Array(n); const py = new Float64Array(n);
  for (let c = 0; c < n; c++) {
    const cx = c % gw; const cy = (c - cx) / gw;
    px[c] = (cx + 0.5 - gw / 2) / half; py[c] = (cy + 0.5 - gh / 2) / half;
  }
  const basis = (c) => [1, px[c], py[c], px[c] * px[c], px[c] * py[c], py[c] * py[c]];
  const valueAt = (coef, c) => {
    const t = basis(c);
    let v = 0;
    for (let k = 0; k < 6; k++) v += coef[k] * t[k];
    return v;
  };
  const weight = Float64Array.from(prior);
  let coef = null; let scale = SCALE_FLOOR;
  for (let iteration = 0; iteration < 12; iteration++) {
    const a = Array.from({ length: 6 }, () => new Array(6).fill(0));
    const b = new Array(6).fill(0);
    let total = 0;
    for (let c = 0; c < n; c++) {
      const w = weight[c];
      if (!(w > 1e-4)) continue;
      const t = basis(c);
      for (let i = 0; i < 6; i++) {
        b[i] += w * t[i] * y[c];
        for (let j = 0; j < 6; j++) a[i][j] += w * t[i] * t[j];
      }
      total += w;
    }
    if (total < 8) return null;
    // A round hot spot: the two curvatures alike, no twist. The prior scales
    // with the evidence so that cells between the rebates can overrule it.
    const round = ROUND_PRIOR * total * 0.01; const twist = TWIST_PRIOR * total * 0.01;
    a[3][3] += round; a[5][5] += round; a[3][5] -= round; a[5][3] -= round;
    a[4][4] += twist;
    const next = solve(a, b, 6);
    if (!next) return null;
    coef = next;
    const residuals = [];
    for (let c = 0; c < n; c++) if (prior[c] > 0 && edge[c]) residuals.push(y[c] - valueAt(coef, c));
    const centre = residuals.length ? median(residuals) : 0;
    scale = Math.max(SCALE_FLOOR, 1.4826 * median(residuals.map((v) => Math.abs(v - centre))));
    for (let c = 0; c < n; c++) {
      if (!(prior[c] > 0)) continue;
      const e = (y[c] - valueAt(coef, c)) / scale;
      // Below the surface: some density, let go quickly. Above: film under
      // more light than the surface says, kept until it is far out.
      const w = e < -1 ? Math.exp(-(e + 1) * (e + 1) / 2) : e > 3 ? Math.exp(-(e - 3) * (e - 3) / 8) : 1;
      weight[c] = prior[c] * w;
    }
  }
  if (!coef) return null;

  // Not taken on trust: the rebate along most of the film on both sides, the
  // supported cells on the surface.
  let support = 0; let rebate = 0; let sum2 = 0; let sumW = 0;
  const spans = [[1, 0], [1, 0]];
  for (let c = 0; c < n; c++) {
    if (!(prior[c] > 0)) continue;
    const share = weight[c] / prior[c];
    if (share < SUPPORTED) continue;
    support++;
    const e = y[c] - valueAt(coef, c);
    sum2 += weight[c] * e * e; sumW += weight[c];
    if (!edge[c]) continue;
    rebate++;
    const side = spans[acrossOf(c) < 0.5 ? 0 : 1];
    const t = alongOf(c);
    side[0] = Math.min(side[0], t); side[1] = Math.max(side[1], t);
  }
  if (support < SUPPORT_CELLS_MIN) { trace({ left: 'support', cells: support }); return null; }
  if (spans.some(([low, high]) => high - low < SIDE_SPAN_MIN)) { trace({ left: 'span', spans }); return null; }
  const residual = Math.sqrt(sum2 / Math.max(sumW, 1e-9));
  if (residual > RESIDUAL_MAX) { trace({ left: 'residual', residual }); return null; }

  const field = new Float64Array(n);
  const film = new Uint8Array(n);
  const inFilm = [];
  for (let c = 0; c < n; c++) {
    field[c] = valueAt(coef, c);
    if (valid[c] || bare[c]) { film[c] = 1; inFilm.push(field[c]); }
  }
  const range = percentile(inFilm, 0.98) - percentile(inFilm, 0.02);
  if (range < FIELD_RANGE_MIN || range > FIELD_RANGE_MAX) { trace({ left: 'range', range }); return null; }
  // Outside the film (the holder) the surface means nothing: hold it at the
  // film's own extremes so that a map built from it stays within them.
  const low = percentile(inFilm, 0); const high = percentile(inFilm, 1);
  for (let c = 0; c < n; c++) field[c] = Math.max(low, Math.min(high, field[c]));
  return {
    field, film, gw, gh,
    stats: {
      support, rebate, bare: bareCells,
      residual: Number(residual.toFixed(4)), range: Number(range.toFixed(4)), along
    }
  };
}

// Frames that must carry a field before the roll has one.
const FRAMES_MIN = 3;
// A frame keeps the roll's field unless its own differs by this somewhere on
// the film (natural log), as bareLightField.js has it.
const OWN_FIELD_DIFFERENCE = 0.05;

/**
 * Flat fields for a roll from the unexposed film at its frames' edges. Same
 * input and result as estimateRollFlatFields: frames [{ id, cells }], result
 * { maps, assignment, sittings, summary } or null.
 */
export async function estimateFilmEdgeFields(frames, options = {}) {
  const list = (Array.isArray(frames) ? frames : []).filter((f) => f && f.cells && f.cells.data instanceof Float32Array);
  if (list.length < FRAMES_MIN) return null;
  const idFor = options.idFor || ((index) => `flat-edge-${Date.now().toString(36)}-${index}`);
  const sourceFor = options.sourceFor || ((ids) => `roll (${ids.length})`);
  const trace = typeof options.trace === 'function' ? options.trace : () => {};
  const kinds = new Map();
  for (const frame of list) {
    const kind = `${frame.cells.width}x${frame.cells.height}|${frame.cells.transfer}`;
    if (!kinds.has(kind)) kinds.set(kind, []);
    kinds.get(kind).push(frame);
  }
  const maps = []; const assignment = new Map(); const report = [];
  let fitted = 0; let falloff = 0;
  for (const members of kinds.values()) {
    if (members.length < FRAMES_MIN) continue;
    const { width: gw, height: gh, transfer } = members[0].cells;
    const n = gw * gh;
    const fits = [];
    for (const frame of members) {
      fits.push(estimateFilmEdgeField(frame.cells, (event) => trace({ frame: frame.id, ...event })));
      if (typeof options.pause === 'function') await options.pause();
    }
    const good = fits.filter(Boolean);
    if (good.length < FRAMES_MIN) continue;
    // One arrangement of the perforations for the roll; the others do not belong.
    const along = good.filter((f) => f.stats.along === 'x').length * 2 >= good.length ? 'x' : 'y';
    const same = good.filter((f) => f.stats.along === along);
    if (same.length < FRAMES_MIN) continue;
    // The roll's field: per cell the median of the frames' fields, each
    // without its own level. Compared and shared on the film only.
    const film = new Uint8Array(n);
    for (const fit of same) for (let c = 0; c < n; c++) if (fit.film[c]) film[c] = 1;
    const centred = (fit) => {
      const inside = [];
      for (let c = 0; c < n; c++) if (film[c]) inside.push(fit.field[c]);
      const level = median(inside);
      return Float64Array.from(fit.field, (v) => v - level);
    };
    const fields = new Map(same.map((fit) => [fit, centred(fit)]));
    const shared = new Float64Array(n);
    const column = new Float64Array(same.length);
    for (let c = 0; c < n; c++) {
      let k = 0;
      for (const field of fields.values()) column[k++] = field[c];
      shared[c] = median(column);
    }
    const own = []; const ordinary = [];
    members.forEach((frame, i) => {
      const fit = fits[i] && fits[i].stats.along === along ? fits[i] : null;
      if (fit) {
        fitted++;
        const field = fields.get(fit);
        let difference = 0;
        for (let c = 0; c < n; c++) if (film[c]) difference = Math.max(difference, Math.abs(field[c] - shared[c]));
        if (difference > OWN_FIELD_DIFFERENCE) { own.push({ frame, field }); return; }
      }
      ordinary.push(frame);
    });
    const add = (field, ids, measured) => {
      const inside = [];
      for (let c = 0; c < n; c++) if (film[c]) inside.push(field[c]);
      const range = percentile(inside, 0.98) - percentile(inside, 0.02);
      if (range < FIELD_RANGE_MIN) return -1;
      const index = maps.length;
      const map = rollFlatFieldInternals.mapOf(field, gw, gh, {
        id: idFor(index), source: sourceFor(ids, measured), transfer,
        stats: { roll: true, filmEdge: true, frames: ids.length, measured }
      });
      falloff = Math.max(falloff, map.stats.cornerFalloff);
      maps.push(map);
      report.push({ frames: ids, evidence: ids, measured, map: index, range: Number(range.toFixed(4)) });
      return index;
    };
    if (ordinary.length) {
      const sharedAt = add(shared, ordinary.map((f) => f.id), false);
      if (sharedAt >= 0) for (const f of ordinary) assignment.set(f.id, sharedAt);
    }
    for (const { frame, field } of own) {
      const index = add(field, [frame.id], true);
      if (index >= 0) assignment.set(frame.id, index);
    }
  }
  if (!maps.length) return null;
  return {
    maps, assignment, sittings: report,
    summary: {
      frames: list.length, evidenceFrames: fitted, sittings: report.length, measured: report.filter((r) => r.measured).length,
      falloff: Number(falloff.toFixed(4)), coverage: 0, confirmed: 0, filmEdge: true
    }
  };
}
