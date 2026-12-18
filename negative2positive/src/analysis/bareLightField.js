// The light's field read off the light itself (docs/camera-scanning.md, "Bare
// light"). A camera scan that shows the perforations shows the light source
// through them: no film, no density, only the light and the lens. Where the
// roll's own estimate (rollFlatField.js) finds too little unexposed film to
// measure a field (a strip scanned edge to edge has it in the rebates only),
// these cells give it directly.
//
// Per frame, the bare-light cells are the brightest ones, far above the
// film, quiet and of one colour. They sit in two bands (the two rows of
// perforations), which hold a surface along the film and its slope across
// it, but not its curvature across: that one is taken from the curvature
// along, as a lens's falloff has it (the same in every direction from the
// centre). Six terms, fitted robustly; a frame whose cells do not carry them
// takes the roll's median field.
import { rollFlatFieldInternals } from '../pipeline/rollFlatField.js';

// Linear values a cell must stay within (as rollFlatField.js).
const VALUE_MAX = 0.985;
// Bare light: within this of the frame's brightest cells (natural log) ...
const BARE_REACH = 0.75;
// ... at least this far above nearly all the other cells (a colour film's
// base is 2 to 3 below the light, a black-and-white one's about 0.7) ...
const BARE_GAP = 0.65;
// ... as quiet as light is (relative texture of the cell) ...
const BARE_TEXTURE = 0.03;
// ... and of the frame's light colour (log ratio to green).
const BARE_CHROMA = 0.08;
// Cells a frame needs, and how far they must reach along and across.
const BARE_CELLS_MIN = 10;
const SPAN_ALONG = 0.6;
const SPAN_ACROSS = 0.5;
// A fit is believed up to this residual (rms, natural log).
const FIT_RMS_MAX = 0.035;
// Frames that must carry a fit before the roll has a field.
const FRAMES_MIN = 3;
// A frame keeps the roll's field unless its own differs by this somewhere.
const OWN_FIELD_DIFFERENCE = 0.05;
// A field flatter than this is left alone (as rollFlatField.js).
const FIELD_RANGE_MIN = 0.06;

function percentile(values, fraction) {
  const sorted = Float64Array.from(values).sort();
  if (!sorted.length) return NaN;
  const at = Math.min(sorted.length - 1, Math.max(0, fraction * (sorted.length - 1)));
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(sorted.length - 1, low + 1)] - sorted[low]) * (at - low);
}
const median = values => percentile(values, 0.5);

/** The bare-light cells of one frame: [{ cx, cy, level }] (level: log green), or null. */
export function bareLightCells(cells) {
  const { width: gw, height: gh, data } = cells;
  const n = gw * gh;
  const level = new Float64Array(n).fill(NaN);
  const greens = [];
  for (let c = 0; c < n; c++) {
    const r = data[c * 4]; const g = data[c * 4 + 1]; const b = data[c * 4 + 2];
    if (!(Math.min(r, g, b) > 0) || Math.max(r, g, b) >= VALUE_MAX) continue;
    level[c] = Math.log(g); greens.push(level[c]);
  }
  if (greens.length < n * 0.5) return null;
  const top = percentile(greens, 0.997);
  const rest = []; const picked = [];
  for (let c = 0; c < n; c++) {
    if (!(level[c] === level[c])) continue;
    if (level[c] >= top - BARE_REACH) picked.push(c); else rest.push(level[c]);
  }
  if (picked.length < BARE_CELLS_MIN || rest.length < n * 0.3) return null;
  // Light, not the thinnest film: a clear step above everything else.
  if (median(picked.map(c => level[c])) - percentile(rest, 0.95) < BARE_GAP) return null;
  const quiet = picked.filter(c => data[c * 4 + 3] <= BARE_TEXTURE);
  if (quiet.length < BARE_CELLS_MIN) return null;
  const qr = c => Math.log(data[c * 4] / data[c * 4 + 1]); const qb = c => Math.log(data[c * 4 + 2] / data[c * 4 + 1]);
  const mr = median(quiet.map(qr)); const mb = median(quiet.map(qb));
  const out = quiet.filter(c => Math.hypot(qr(c) - mr, qb(c) - mb) <= BARE_CHROMA)
    .map(c => ({ cx: c % gw, cy: Math.floor(c / gw), level: level[c] }));
  return out.length >= BARE_CELLS_MIN ? out : null;
}

// The six terms at a cell. u runs along the bands, v across them, both -1..1
// at the frame's edges; `ratio` is the frame's size across over its size
// along, which makes u*u + (v*ratio)^2 the squared distance from the centre.
function terms(u, v, ratio) {
  return [1, u, v, u * v, u * u + v * v * ratio * ratio, u * u * v];
}

function solve(a, b, m) {
  for (let i = 0; i < m; i++) {
    let pivot = i;
    for (let k = i + 1; k < m; k++) if (Math.abs(a[k * m + i]) > Math.abs(a[pivot * m + i])) pivot = k;
    if (Math.abs(a[pivot * m + i]) < 1e-10) return null;
    if (pivot !== i) {
      for (let j = 0; j < m; j++) { const t = a[i * m + j]; a[i * m + j] = a[pivot * m + j]; a[pivot * m + j] = t; }
      const t = b[i]; b[i] = b[pivot]; b[pivot] = t;
    }
    for (let k = i + 1; k < m; k++) {
      const f = a[k * m + i] / a[i * m + i];
      for (let j = i; j < m; j++) a[k * m + j] -= f * a[i * m + j];
      b[k] -= f * b[i];
    }
  }
  const x = new Float64Array(m);
  for (let i = m - 1; i >= 0; i--) {
    let sum = b[i];
    for (let j = i + 1; j < m; j++) sum -= a[i * m + j] * x[j];
    x[i] = sum / a[i * m + i];
  }
  return x;
}

/**
 * The frame's field from its bare-light cells: { coefficients, across, rms,
 * cells } or null. `across` names the axis the bands are apart on ('y' for
 * perforations along the top and bottom).
 */
export function fitBareLight(points, gw, gh) {
  if (!points || points.length < BARE_CELLS_MIN) return null;
  const xs = points.map(p => p.cx); const ys = points.map(p => p.cy);
  const spanX = (Math.max(...xs) - Math.min(...xs) + 1) / gw; const spanY = (Math.max(...ys) - Math.min(...ys) + 1) / gh;
  // The bands run along the axis on which the cells take more places.
  const across = new Set(xs).size >= new Set(ys).size ? 'y' : 'x';
  const along = across === 'y' ? spanX : spanY; const apart = across === 'y' ? spanY : spanX;
  if (along < SPAN_ALONG || apart < SPAN_ACROSS) return null;
  const ratio = across === 'y' ? gh / gw : gw / gh;
  const at = (cx, cy) => {
    const x = ((cx + 0.5) / gw) * 2 - 1; const y = ((cy + 0.5) / gh) * 2 - 1;
    return across === 'y' ? terms(x, y, ratio) : terms(y, x, ratio);
  };
  const rows = points.map(p => at(p.cx, p.cy));
  // Both bands must hold cells: a single band says nothing about the slope across.
  const side = points.map(p => (across === 'y' ? (p.cy + 0.5) / gh : (p.cx + 0.5) / gw));
  if (side.filter(s => s < 0.5).length < 4 || side.filter(s => s >= 0.5).length < 4) return null;
  const m = 6;
  let keep = points.map(() => true); let coefficients = null; let rms = Infinity; let used = 0;
  for (let iteration = 0; iteration < 4; iteration++) {
    const a = new Float64Array(m * m); const b = new Float64Array(m);
    for (let i = 0; i < points.length; i++) {
      if (!keep[i]) continue;
      for (let p = 0; p < m; p++) { b[p] += rows[i][p] * points[i].level; for (let q = 0; q < m; q++) a[p * m + q] += rows[i][p] * rows[i][q]; }
    }
    const x = solve(a, b, m);
    if (!x) return null;
    coefficients = x;
    const residual = points.map((p, i) => rows[i].reduce((sum, t, k) => sum + t * x[k], 0) - p.level);
    const cut = 3 * 1.4826 * median(residual.map(Math.abs)) + 0.01;
    keep = residual.map(r => Math.abs(r) <= cut);
    used = keep.filter(Boolean).length;
    if (used < BARE_CELLS_MIN) return null;
    rms = Math.sqrt(residual.reduce((sum, r, i) => sum + (keep[i] ? r * r : 0), 0) / used);
  }
  if (!(rms <= FIT_RMS_MAX)) return null;
  return { coefficients, across, rms, cells: used };
}

function fieldOf(coefficients, across, gw, gh) {
  const ratio = across === 'y' ? gh / gw : gw / gh;
  const field = new Float64Array(gw * gh);
  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      const x = ((cx + 0.5) / gw) * 2 - 1; const y = ((cy + 0.5) / gh) * 2 - 1;
      const t = across === 'y' ? terms(x, y, ratio) : terms(y, x, ratio);
      let sum = 0;
      for (let k = 1; k < 6; k++) sum += t[k] * coefficients[k];
      field[cy * gw + cx] = sum;
    }
  }
  return field;
}

/**
 * The fitted field at a point of the frame (fx, fy: 0..1 across its width
 * and height), natural log, without the light's own level: 0 at the centre.
 */
export function bareLightLevelAt(fit, fx, fy, gw, gh) {
  const ratio = fit.across === 'y' ? gh / gw : gw / gh;
  const x = fx * 2 - 1; const y = fy * 2 - 1;
  const t = fit.across === 'y' ? terms(x, y, ratio) : terms(y, x, ratio);
  let sum = 0;
  for (let k = 1; k < 6; k++) sum += t[k] * fit.coefficients[k];
  return sum;
}

function rangeOf(field) {
  return percentile(field, 0.98) - percentile(field, 0.02);
}

/**
 * Flat fields for a roll from the bare light in its frames. Same input and
 * result as estimateRollFlatFields: frames [{ id, cells }], result { maps,
 * assignment, sittings, summary } or null.
 */
export async function estimateBareLightFields(frames, options = {}) {
  const list = (Array.isArray(frames) ? frames : []).filter(f => f && f.cells && f.cells.data instanceof Float32Array);
  if (list.length < FRAMES_MIN) return null;
  const idFor = options.idFor || (index => `flat-light-${Date.now().toString(36)}-${index}`);
  const sourceFor = options.sourceFor || (ids => `roll (${ids.length})`);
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
    const fits = [];
    for (const frame of members) {
      fits.push(fitBareLight(bareLightCells(frame.cells), gw, gh));
      if (typeof options.pause === 'function') await options.pause();
    }
    const good = fits.filter(Boolean);
    if (good.length < FRAMES_MIN) continue;
    // One arrangement of the bands for the roll; the others do not belong.
    const across = good.filter(f => f.across === 'y').length * 2 >= good.length ? 'y' : 'x';
    const same = good.filter(f => f.across === across);
    if (same.length < FRAMES_MIN) continue;
    const roll = new Float64Array(6);
    for (let k = 1; k < 6; k++) roll[k] = median(same.map(f => f.coefficients[k]));
    const shared = fieldOf(roll, across, gw, gh);
    let sharedAt = -1;
    const own = [];
    const ordinary = [];
    members.forEach((frame, i) => {
      const fit = fits[i] && fits[i].across === across ? fits[i] : null;
      if (fit) {
        fitted++;
        const field = fieldOf(fit.coefficients, across, gw, gh);
        let difference = 0;
        for (let c = 0; c < field.length; c++) difference = Math.max(difference, Math.abs(field[c] - shared[c]));
        if (difference > OWN_FIELD_DIFFERENCE) { own.push({ frame, field, fit }); return; }
      }
      ordinary.push(frame);
    });
    const add = (field, ids, measured) => {
      const range = rangeOf(field);
      if (range < FIELD_RANGE_MIN) return -1;
      const index = maps.length;
      const map = rollFlatFieldInternals.mapOf(field, gw, gh, {
        id: idFor(index), source: sourceFor(ids, measured), transfer,
        stats: { roll: true, bareLight: true, frames: ids.length, measured }
      });
      falloff = Math.max(falloff, map.stats.cornerFalloff);
      maps.push(map);
      report.push({ frames: ids, evidence: ids, measured, map: index, range: Number(range.toFixed(4)) });
      return index;
    };
    if (ordinary.length) {
      sharedAt = add(shared, ordinary.map(f => f.id), false);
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
      frames: list.length, evidenceFrames: fitted, sittings: report.length, measured: report.filter(r => r.measured).length,
      falloff: Number(falloff.toFixed(4)), coverage: 0, confirmed: 0, bareLight: true
    }
  };
}
