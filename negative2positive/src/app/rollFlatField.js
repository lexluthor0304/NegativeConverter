// Flat field from the roll: the scan's illumination measured on the frames'
// own unexposed film, so a roll scanned on an uneven light needs no blank
// frame of it. An underexposed roll shows it most: its picture spans a few
// tenths of a stop of density, the light's falloff can be a whole stop, and
// the conversion's contrast stretches both.
//
// Unexposed film is the same everywhere on a roll and nothing on a frame is
// less dense: where a frame shows it (deep shadows of a thin frame, a night
// sky, a blank frame), what the scan recorded is the light itself, up to one
// factor per frame and channel. Each frame is read as a coarse grid of cells
// (sampleFieldCells). A frame's candidates are the smooth, quiet cells of the
// colour of its own least dense film; they are stitched into one field per
// sitting, a group of consecutive frames scanned without anything being
// moved, and the field becomes a gain map of the kind flatField.js builds
// from a blank frame.
//
// Smooth picture content looks like film too, so nothing is taken on trust:
//   - a frame whose candidates are far quieter than the other frames' shows
//     no film there (the bare light past the end of a strip, a picture that
//     is no scan, like the roll's contact sheet) and is left out;
//   - a frame whose candidates are not its least dense part (other cells sit
//     above them once the field is divided out, in any channel) shows no
//     unexposed film and is left out;
//   - the roll needs one sitting in which two different pictures show the
//     same field over a sizeable area, or nothing is measured at all;
//   - fine structure is kept only where two different pictures agree on it;
//     elsewhere the field is a low-order surface.
// Everything is relative to the frame itself (its brightest cells, its own
// colour), so the camera's automatic white balance and the decoder's
// automatic brightness do not matter. Frames of another grid or encoding are
// measured apart, as a roll of their own.
//
// The maps are achromatic: thin exposure tints the film it sits on, so the
// colour of the light is not measured here (a blank frame gives that).
//
// Everything is measured in linear light, through the curve the frame was
// encoded with (transferCurves.js): the orange mask puts the three channels
// at very different levels, and a curve taken for a power law would make the
// film's colour drift with the light it sits under.

import { linearLut16, linearLut8, normalizeTransfer, TRANSFER_SRGB } from './transferCurves.js';

const CELLS_LONG = 48;
const CELLS_SHORT = 32;
// Points sampled per cell side; each is the mean of a small block.
const LATTICE = 12;
const MAP_SIZE = 64;
const GAIN_MIN = 0.5;
const GAIN_MAX = 4;

// Linear values a cell needs in every channel to say anything: above the
// noise, below clipping. A decoder that sets its white point from the frame
// puts the film under the brightest part of the light right at the top, so
// the upper bound is as close to white as the grain allows.
const VALUE_MIN = 0.002;
const VALUE_MAX = 0.985;
// A cell this far below the frame's bright end is a holder or a mask.
const DARK_FRACTION = 0.04;
// Valid cells a frame needs before its brightest ones mean anything.
const VALID_CELLS_MIN = 150;

// Log-domain steps per cell that unexposed film under a smooth light stays
// within: the slope against its neighbours and the distance from their median.
const SMOOTH_GRADIENT = 0.07;
const SMOOTH_DEVIATION = 0.02;

// The frame's least dense film: the level its brightest cells reach in each
// channel, and how far below it unexposed film may sit because the light
// falls off: before any field is known, with the roll's field divided out
// (a sitting still tilts against it), and with the field of the frame's own
// sitting divided out.
const CEILING_QUANTILE = 0.97;
const REACH_FREE = 0.9;
const REACH_ROLL = 0.6;
const REACH_SITTING = 0.35;
// Distance from that film's colour (log ratios to green): the window that
// finds the colour, and the one a cell has to be in.
const CHROMA_SEEK = 0.04;
const CHROMA_SIGMA = 0.03;
// Texture a cell may have, as a multiple of the roll's quietest film.
const TEXTURE_FACTOR = 1.8;
// The quietest film is read off the quiet end of the frames' candidates. A
// frame with this many of them whose own quiet end is this far below the
// usual frame's does not show film there (the bare light past the end of a
// strip, a picture that is no scan): it is no evidence, and its cells would
// put every cell of film above the limit. Measured on scans: unexposed film
// among frames whose candidates are picture is down to a third of the usual
// frame, the bare light a thirteenth, a drawn picture nothing.
const QUIET_QUANTILE = 0.1;
const QUIET_FRAME_CELLS = 20;
const QUIET_FRAME_FRACTION = 0.15;
// A cell counts as evidence from this weight on.
const CANDIDATE = 0.3;
// Cells a frame needs to take part.
const FRAME_CELLS_MIN = 60;

// Cells above a frame's candidates, the field divided out: by more than the
// candidates' own spread allows, within these bounds. Green, which the field
// is measured on, is held closely; red and blue more loosely, because the
// fastest layer of a colour film takes a little exposure where the others
// take none. A frame with more than this share of such cells has thinner
// film than its candidates, which are picture then.
const ABOVE_SPREADS = 3.5;
const ABOVE_GREEN = [0.06, 0.15];
const ABOVE_OTHER = [0.12, 0.2];
const ABOVE_SHARE = 0.04;
// Only cells this close to measured ones are compared: that far, the field
// is known from the measured cells themselves.
const NEAR_CELLS = 5;

// Residual scale of the stitching never goes below this (cell noise).
const SCALE_FLOOR = 0.012;
// Two frames disagree about the field from here on (robust spread, 90th
// percentile of the difference), on at least this many common cells.
const SPLIT_SPREAD = 0.05;
const SPLIT_TAIL = 0.12;
const SPLIT_CELLS = 120;
// Seconds added to the usual gap between two frames before a longer gap
// counts as a new sitting (a strip being changed).
const SITTING_GAP_SLACK = 20000;
const SITTING_GAP_FACTOR = 3;

// Two frames are the same picture when what they show beside the film
// correlates this much, on at least this many cells.
const SCENE_CORRELATION = 0.5;
const SCENE_CELLS = 80;
// Cells on which two different pictures must agree: before the roll's field
// is believed at all (in one sitting), and before a sitting's own field
// counts as confirmed.
const CONFIRMED_CELLS_MIN = 150;
const SITTING_CONFIRMED_MIN = 60;

// Support a cell needs to count as measured.
const SUPPORTED = 0.5;
// Share of the frame's tiles (6 x 4) the roll must have measured.
const ROLL_TILES_MIN = 0.7;
// A field flatter than this is left alone (log range, 2nd to 98th percentile).
const FIELD_RANGE_MIN = 0.06;
// The estimate offers to pause after holding the thread this long.
const BREATHE_MS = 8;

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function medianOfSorted(sorted, count) {
  const mid = count >> 1;
  return count % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile(values, fraction) {
  if (!values.length) return NaN;
  const sorted = Float64Array.from(values).sort();
  return sorted[clamp(Math.floor(sorted.length * fraction), 0, sorted.length - 1)];
}

function median(values) {
  if (!values.length) return NaN;
  const sorted = Float64Array.from(values).sort();
  return medianOfSorted(sorted, sorted.length);
}

/** The grid a frame of this size is read on: 48 x 32 cells along its long side. */
export function fieldGridFor(width, height) {
  return width >= height ? { width: CELLS_LONG, height: CELLS_SHORT } : { width: CELLS_SHORT, height: CELLS_LONG };
}

/**
 * One decoded frame (the unrotated base) as a grid of cells: per cell the
 * median linear red, green and blue of a lattice of small block means, and
 * the texture of the green ones (median distance from their median, relative).
 * About 25 KiB; this is all the estimate keeps of a frame.
 * `transfer` is the curve the frame is encoded with ('rec709' for a LibRaw
 * decode, 'srgb' otherwise).
 * @returns {{ width: number, height: number, transfer: string, data: Float32Array } | null}
 */
export function sampleFieldCells(imageData, { transfer = TRANSFER_SRGB } = {}) {
  const width = imageData && imageData.width; const height = imageData && imageData.height;
  if (!(width >= 96) || !(height >= 96)) return null;
  const image16 = imageData.__image16;
  const plane16 = image16 && image16.data instanceof Uint16Array && image16.width === width && image16.height === height
    && image16.data.length >= width * height * 4 ? image16.data : null;
  const data8 = imageData.data && imageData.data.length >= width * height * 4 ? imageData.data : null;
  const source = plane16 || data8;
  if (!source) return null;
  const curve = normalizeTransfer(transfer);
  const lut = plane16 ? linearLut16(curve) : linearLut8(curve);
  const grid = fieldGridFor(width, height);
  const cellW = width / grid.width; const cellH = height / grid.height;
  const stepX = cellW / LATTICE; const stepY = cellH / LATTICE;
  const blockW = clamp(Math.floor(stepX * 0.6), 1, 8); const blockH = clamp(Math.floor(stepY * 0.6), 1, 8);
  const points = LATTICE * LATTICE;
  const rs = new Float32Array(points); const gs = new Float32Array(points); const bs = new Float32Array(points);
  const data = new Float32Array(grid.width * grid.height * 4);
  const norm = 1 / (blockW * blockH);
  for (let cy = 0; cy < grid.height; cy++) {
    for (let cx = 0; cx < grid.width; cx++) {
      let k = 0;
      for (let j = 0; j < LATTICE; j++) {
        const y0 = clamp(Math.floor(cy * cellH + (j + 0.5) * stepY - blockH / 2), 0, height - blockH);
        for (let i = 0; i < LATTICE; i++, k++) {
          const x0 = clamp(Math.floor(cx * cellW + (i + 0.5) * stepX - blockW / 2), 0, width - blockW);
          let r = 0; let g = 0; let b = 0;
          for (let yy = 0; yy < blockH; yy++) {
            let o = ((y0 + yy) * width + x0) * 4;
            for (let xx = 0; xx < blockW; xx++, o += 4) {
              r += lut[source[o]]; g += lut[source[o + 1]]; b += lut[source[o + 2]];
            }
          }
          rs[k] = r * norm; gs[k] = g * norm; bs[k] = b * norm;
        }
      }
      rs.sort(); bs.sort();
      const out = (cy * grid.width + cx) * 4;
      data[out] = medianOfSorted(rs, points);
      data[out + 2] = medianOfSorted(bs, points);
      gs.sort();
      const green = medianOfSorted(gs, points);
      data[out + 1] = green;
      for (let p = 0; p < points; p++) rs[p] = Math.abs(gs[p] - green);
      rs.sort();
      data[out + 3] = green > 1e-6 ? medianOfSorted(rs, points) / green : 1;
    }
  }
  return { width: grid.width, height: grid.height, transfer: curve, data };
}

/** Field cells as a caller may hand them back (a store, a worker message), or null. */
export function sanitizeFieldCells(input) {
  if (!input || typeof input !== 'object') return null;
  const width = Number(input.width); const height = Number(input.height);
  const known = (width === CELLS_LONG && height === CELLS_SHORT) || (width === CELLS_SHORT && height === CELLS_LONG);
  if (!known || !(input.data instanceof Float32Array) || input.data.length !== width * height * 4) return null;
  return { width, height, transfer: normalizeTransfer(input.transfer), data: input.data };
}

// ---------------------------------------------------------------------------
// Which cells look like unexposed film
// ---------------------------------------------------------------------------

function tukey(residual, cut) {
  const u = Math.abs(residual) / cut;
  if (u >= 1) return 0;
  const t = 1 - u * u;
  return t * t;
}

// Per frame: log green, the colour as log ratios, validity and how smooth the
// neighbourhood is. Nothing here knows the field yet.
function describeFrame(frame) {
  const { width: gw, height: gh, data } = frame.cells;
  const n = gw * gh;
  const y = new Float32Array(n); const qr = new Float32Array(n); const qb = new Float32Array(n);
  const texture = new Float32Array(n); const valid = new Uint8Array(n);
  const greens = [];
  for (let c = 0; c < n; c++) {
    const r = data[c * 4]; const g = data[c * 4 + 1]; const b = data[c * 4 + 2];
    const lg = Math.log(Math.max(g, 1e-6));
    y[c] = lg; qr[c] = Math.log(Math.max(r, 1e-6)) - lg; qb[c] = Math.log(Math.max(b, 1e-6)) - lg;
    texture[c] = data[c * 4 + 3];
    const lo = Math.min(r, g, b); const hi = Math.max(r, g, b);
    valid[c] = lo > VALUE_MIN && hi < VALUE_MAX ? 1 : 0;
    if (valid[c]) greens.push(g);
  }
  const bright = greens.length ? percentile(greens, 0.99) : 0;
  const smooth = new Float32Array(n);
  const window = new Float64Array(9);
  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      const c = cy * gw + cx;
      if (!valid[c] || data[c * 4 + 1] < bright * DARK_FRACTION) { valid[c] = 0; continue; }
      const x0 = Math.max(0, cx - 1); const x1 = Math.min(gw - 1, cx + 1);
      const y0 = Math.max(0, cy - 1); const y1 = Math.min(gh - 1, cy + 1);
      const gx = (y[cy * gw + x1] - y[cy * gw + x0]) / (x1 - x0);
      const gy = (y[y1 * gw + cx] - y[y0 * gw + cx]) / (y1 - y0);
      let k = 0;
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) window[k++] = y[yy * gw + xx];
      const part = window.subarray(0, k).slice().sort();
      const deviation = Math.abs(y[c] - medianOfSorted(part, k));
      const slope = Math.hypot(gx, gy) / SMOOTH_GRADIENT; const off = deviation / SMOOTH_DEVIATION;
      smooth[c] = Math.exp(-slope * slope - off * off);
    }
  }
  return {
    id: frame.id, gw, gh, n, transfer: normalizeTransfer(frame.cells.transfer), y, qr, qb, texture, valid, smooth,
    level: new Float32Array(n), weight: new Float32Array(n), ceiling: null, cells: 0, prior: null, reach: REACH_FREE
  };
}

// The frame's least dense film: the level its brightest valid cells reach in
// each channel (after `f.prior`, a field already known for the frame, when
// there is one), and the colour of the smooth cells up there. Unexposed film
// is the brightest thing on a frame in every channel, so its colour is the
// colour of that corner. Null when the frame has no smooth cells of it.
function ceilingOf(f) {
  const prior = f.prior; const reach = prior ? f.reach : REACH_FREE;
  const r = []; const g = []; const b = [];
  for (let c = 0; c < f.n; c++) {
    f.level[c] = f.y[c] - (prior ? prior[c] : 0);
    if (!f.valid[c]) continue;
    g.push(f.level[c]); r.push(f.level[c] + f.qr[c]); b.push(f.level[c] + f.qb[c]);
  }
  if (g.length < VALID_CELLS_MIN) return null;
  const top = percentile(g, CEILING_QUANTILE);
  let cr = percentile(r, CEILING_QUANTILE) - top; let cb = percentile(b, CEILING_QUANTILE) - top;
  for (let iteration = 0; iteration < 6; iteration++) {
    let sr = 0; let sb = 0; let sw = 0;
    for (let c = 0; c < f.n; c++) {
      if (!f.valid[c] || f.smooth[c] <= CANDIDATE || f.level[c] < top - reach) continue;
      const d = Math.hypot(f.qr[c] - cr, f.qb[c] - cb) / CHROMA_SEEK;
      const w = f.smooth[c] * Math.exp(-d * d);
      sr += w * f.qr[c]; sb += w * f.qb[c]; sw += w;
    }
    if (sw < 4) return null;
    cr = sr / sw; cb = sb / sw;
  }
  return { r: cr, b: cb, top, reach };
}

// Each cell's weight as unexposed film: valid, smooth, of the colour of the
// frame's least dense film, within the light's reach of its level, and as
// quiet as the roll's quietest film (denser film is grainier and catches less
// light). `trace` hears of the frames that do not show film.
function weighFrames(frames, trace = () => {}) {
  const pools = [];
  for (const f of frames) {
    f.weight.fill(0); f.cells = 0;
    f.ceiling = ceilingOf(f);
    if (!f.ceiling) continue;
    const { r, b, top, reach } = f.ceiling;
    const textures = [];
    for (let c = 0; c < f.n; c++) {
      if (!f.valid[c] || f.level[c] < top - reach) continue;
      const d = Math.hypot(f.qr[c] - r, f.qb[c] - b) / CHROMA_SIGMA;
      f.weight[c] = f.smooth[c] * Math.exp(-d * d);
      if (f.weight[c] > CANDIDATE) textures.push(f.texture[c]);
    }
    if (textures.length) pools.push({ f, textures, end: textures.length >= QUIET_FRAME_CELLS ? percentile(textures, QUIET_QUANTILE) : NaN });
  }
  const usual = median(pools.map((pool) => pool.end).filter((end) => end === end));
  const quiet = [];
  for (const { f, textures, end } of pools) {
    if (end < QUIET_FRAME_FRACTION * usual) {
      trace({ frame: f.id, left: 'quiet', cells: textures.length });
      f.weight.fill(0);
      continue;
    }
    for (const texture of textures) quiet.push(texture);
  }
  if (quiet.length < 50) return null;
  const texture0 = Math.max(percentile(quiet, QUIET_QUANTILE), 1e-5);
  const limit = TEXTURE_FACTOR * texture0;
  for (const f of frames) {
    let cells = 0;
    for (let c = 0; c < f.n; c++) {
      if (f.weight[c] > 0 && f.texture[c] > limit) {
        const over = (f.texture[c] - limit) / (0.5 * texture0);
        f.weight[c] *= Math.exp(-over * over);
      }
      if (f.weight[c] > CANDIDATE) cells++;
    }
    f.cells = cells;
  }
  return { texture0 };
}

// Share of the frame's valid cells that sit above its candidates once
// `surface` (a field) is divided out, in any channel. `weights` says which
// cells are the candidates, `mask` which cells are compared.
function aboveShare(f, surface, weights, mask) {
  const er = []; const eg = []; const eb = [];
  for (let c = 0; c < f.n; c++) {
    if (!(weights[c] > CANDIDATE)) continue;
    const e = f.y[c] - surface[c];
    eg.push(e); er.push(e + f.qr[c]); eb.push(e + f.qb[c]);
  }
  if (eg.length < 8) return 1;
  const levels = [median(er), median(eg), median(eb)];
  const margins = [er, eg, eb].map((values, k) => {
    const [low, high] = k === 1 ? ABOVE_GREEN : ABOVE_OTHER;
    return clamp(ABOVE_SPREADS * 1.4826 * median(values.map((v) => Math.abs(v - levels[k]))), low, high);
  });
  let seen = 0; let over = 0;
  for (let c = 0; c < f.n; c++) {
    if (!f.valid[c] || (mask && !mask[c])) continue;
    seen++;
    const e = f.y[c] - surface[c];
    if (e + f.qr[c] - levels[0] > margins[0] || e - levels[1] > margins[1] || e + f.qb[c] - levels[2] > margins[2]) over++;
  }
  return seen ? over / seen : 1;
}

// Cells within `radius` cells of one whose value reaches `threshold`.
function near(values, gw, gh, threshold, radius) {
  const rows = new Uint8Array(gw * gh); const out = new Uint8Array(gw * gh);
  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      const x1 = Math.min(gw - 1, cx + radius);
      for (let xx = Math.max(0, cx - radius); xx <= x1; xx++) if (values[cy * gw + xx] >= threshold) { rows[cy * gw + cx] = 1; break; }
    }
  }
  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      const y1 = Math.min(gh - 1, cy + radius);
      for (let yy = Math.max(0, cy - radius); yy <= y1; yy++) if (rows[yy * gw + cx]) { out[cy * gw + cx] = 1; break; }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// One field from the frames of a sitting
// ---------------------------------------------------------------------------

// Stitches the frames' candidate cells: a field value per cell and one offset
// per frame, by alternating weighted means. A cell darker than the field has
// some density and is let go sooner than a brighter one.
function stitch(frames, weights) {
  const n = frames[0].n;
  const count = frames.length;
  const offsets = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const values = [];
    for (let c = 0; c < n; c++) if (weights[i][c] > CANDIDATE) values.push(frames[i].y[c]);
    offsets[i] = values.length ? percentile(values, 0.9) : 0;
  }
  const robust = weights.map((w) => Float32Array.from(w));
  const field = new Float64Array(n); const support = new Float64Array(n);
  let scale = SCALE_FLOOR;
  for (let iteration = 0; iteration < 40; iteration++) {
    for (let c = 0; c < n; c++) {
      let sw = 0; let sum = 0;
      for (let i = 0; i < count; i++) { const w = robust[i][c]; if (w > 0) { sw += w; sum += w * (frames[i].y[c] - offsets[i]); } }
      support[c] = sw; field[c] = sw > 1e-6 ? sum / sw : NaN;
    }
    for (let i = 0; i < count; i++) {
      let sw = 0; let sum = 0;
      for (let c = 0; c < n; c++) { const w = robust[i][c]; if (w > 0 && field[c] === field[c]) { sw += w; sum += w * (frames[i].y[c] - field[c]); } }
      if (sw > 1e-6) offsets[i] = sum / sw;
    }
    const residuals = [];
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < n; c++) if (weights[i][c] > CANDIDATE && field[c] === field[c]) residuals.push(frames[i].y[c] - offsets[i] - field[c]);
    }
    if (residuals.length > 20) {
      const mid = median(residuals);
      scale = Math.max(1.4826 * median(residuals.map((r) => Math.abs(r - mid))), SCALE_FLOOR);
    }
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < n; c++) {
        const w = weights[i][c];
        if (!(w > 0)) { robust[i][c] = 0; continue; }
        if (field[c] !== field[c]) { robust[i][c] = w; continue; }
        const r = frames[i].y[c] - offsets[i] - field[c];
        robust[i][c] = w * (r < 0 ? tukey(r, 3 * scale) : tukey(r, 4.5 * scale));
      }
    }
  }
  for (let c = 0; c < n; c++) {
    let sw = 0; let sum = 0;
    for (let i = 0; i < count; i++) { const w = robust[i][c]; if (w > 0) { sw += w; sum += w * (frames[i].y[c] - offsets[i]); } }
    support[c] = sw; field[c] = sw > 1e-6 ? sum / sw : NaN;
  }
  return { field, support, offsets, scale, robust };
}

// Chebyshev polynomials of total degree <= degree over the grid, for a
// surface fitted by weighted least squares.
function surfaceBasis(gw, gh, degree) {
  const terms = [];
  for (let i = 0; i <= degree; i++) for (let j = 0; j <= degree - i; j++) terms.push([i, j]);
  const tx = new Float64Array((degree + 1) * gw); const ty = new Float64Array((degree + 1) * gh);
  const fill = (target, size) => {
    for (let p = 0; p < size; p++) {
      const u = ((p + 0.5) / size) * 2 - 1;
      target[p] = 1;
      if (degree >= 1) target[size + p] = u;
      for (let d = 2; d <= degree; d++) target[d * size + p] = 2 * u * target[(d - 1) * size + p] - target[(d - 2) * size + p];
    }
  };
  fill(tx, gw); fill(ty, gh);
  return { terms, value: (t, cx, cy) => tx[terms[t][0] * gw + cx] * ty[terms[t][1] * gh + cy] };
}

// The surface is pulled a little towards its constant where the cells do not
// hold it (a degree the measured cells cannot carry would swing freely there).
function fitSurface(values, weights, gw, gh, degree) {
  const basis = surfaceBasis(gw, gh, degree);
  const m = basis.terms.length;
  const ata = new Float64Array(m * m); const atb = new Float64Array(m);
  const row = new Float64Array(m);
  let used = 0;
  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      const c = cy * gw + cx; const w = weights[c];
      if (!(w > 0) || values[c] !== values[c]) continue;
      used++;
      for (let t = 0; t < m; t++) row[t] = basis.value(t, cx, cy);
      for (let a = 0; a < m; a++) {
        const wa = w * row[a];
        atb[a] += wa * values[c];
        for (let b = a; b < m; b++) ata[a * m + b] += wa * row[b];
      }
    }
  }
  const surface = new Float64Array(gw * gh);
  if (used < m) return surface;
  let trace = 0;
  for (let a = 0; a < m; a++) trace += ata[a * m + a];
  for (let a = 0; a < m; a++) {
    ata[a * m + a] += (a === 0 ? 1e-9 : 1e-4) * trace / m;
    for (let b = 0; b < a; b++) ata[a * m + b] = ata[b * m + a];
  }
  // Cholesky: ata = L L^T.
  for (let a = 0; a < m; a++) {
    for (let b = 0; b <= a; b++) {
      let sum = ata[a * m + b];
      for (let k = 0; k < b; k++) sum -= ata[a * m + k] * ata[b * m + k];
      ata[a * m + b] = a === b ? Math.sqrt(Math.max(sum, 1e-300)) : sum / ata[b * m + b];
    }
  }
  const coefficients = new Float64Array(m);
  for (let a = 0; a < m; a++) {
    let sum = atb[a];
    for (let k = 0; k < a; k++) sum -= ata[a * m + k] * coefficients[k];
    coefficients[a] = sum / ata[a * m + a];
  }
  for (let a = m - 1; a >= 0; a--) {
    let sum = coefficients[a];
    for (let k = a + 1; k < m; k++) sum -= ata[k * m + a] * coefficients[k];
    coefficients[a] = sum / ata[a * m + a];
  }
  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      let sum = 0;
      for (let t = 0; t < m; t++) sum += coefficients[t] * basis.value(t, cx, cy);
      surface[cy * gw + cx] = sum;
    }
  }
  return surface;
}

function gaussianBlur(values, gw, gh, sigma) {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float64Array(radius * 2 + 1);
  for (let k = -radius; k <= radius; k++) kernel[k + radius] = Math.exp(-(k * k) / (2 * sigma * sigma));
  const pass = (source, horizontal) => {
    const out = new Float64Array(source.length);
    for (let cy = 0; cy < gh; cy++) {
      for (let cx = 0; cx < gw; cx++) {
        let sum = 0; let wsum = 0;
        for (let k = -radius; k <= radius; k++) {
          const xx = horizontal ? clamp(cx + k, 0, gw - 1) : cx; const yy = horizontal ? cy : clamp(cy + k, 0, gh - 1);
          sum += kernel[k + radius] * source[yy * gw + xx]; wsum += kernel[k + radius];
        }
        out[cy * gw + cx] = sum / wsum;
      }
    }
    return out;
  };
  return pass(pass(values, true), false);
}

// Share of the frame's 6 x 4 tiles in which the field was measured.
function tileCoverage(support, gw, gh) {
  const tilesX = gw >= gh ? 6 : 4; const tilesY = gw >= gh ? 4 : 6;
  let covered = 0;
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const x0 = Math.floor(tx * gw / tilesX); const x1 = Math.floor((tx + 1) * gw / tilesX);
      const y0 = Math.floor(ty * gh / tilesY); const y1 = Math.floor((ty + 1) * gh / tilesY);
      let sum = 0;
      for (let cy = y0; cy < y1; cy++) for (let cx = x0; cx < x1; cx++) sum += Math.min(support[cy * gw + cx], 1);
      if (sum >= 0.15 * (x1 - x0) * (y1 - y0)) covered++;
    }
  }
  return covered / (tilesX * tilesY);
}

function cellCoverage(support) {
  let cells = 0;
  for (let c = 0; c < support.length; c++) if (support[c] >= SUPPORTED) cells++;
  return cells / support.length;
}

// The degree a surface may have for the tiles that were measured. A flash
// behind a diffuser needs the fifth to come within two percent.
function surfaceDegree(tiles) {
  return tiles >= 0.9 ? 5 : tiles >= 0.7 ? 3 : tiles >= 0.45 ? 2 : tiles >= 0.2 ? 1 : 0;
}

// `prior` plus a low-order surface through what was measured against it.
// Where nothing was measured the surface stays within the values it takes
// where something was: a polynomial is free to run off at an edge no cell
// holds, and a correction that runs off is worse than one that stops.
function smoothField(field, support, gw, gh, prior, degree) {
  const n = gw * gh;
  const difference = new Float64Array(n); const weights = new Float64Array(n);
  for (let c = 0; c < n; c++) {
    const ok = field[c] === field[c] && support[c] > 0.05;
    difference[c] = ok ? field[c] - (prior ? prior[c] : 0) : NaN;
    weights[c] = ok ? Math.sqrt(Math.min(support[c], 3)) : 0;
  }
  const surface = fitSurface(difference, weights, gw, gh, degree);
  let low = Infinity; let high = -Infinity;
  for (let c = 0; c < n; c++) if (weights[c] > 0) { low = Math.min(low, surface[c]); high = Math.max(high, surface[c]); }
  const out = new Float64Array(n);
  for (let c = 0; c < n; c++) out[c] = (prior ? prior[c] : 0) + (low <= high ? clamp(surface[c], low, high) : 0);
  return out;
}

// The measured field made whole: the smooth field, plus the smoothed
// remainder where `trust` (0..1 per cell) says the measurement may carry
// fine structure.
function complete(field, support, gw, gh, prior, degree, trust) {
  const n = gw * gh;
  const smooth = smoothField(field, support, gw, gh, prior, degree);
  const residual = new Float64Array(n); const confidence = new Float64Array(n);
  for (let c = 0; c < n; c++) {
    if (!(field[c] === field[c]) || !(support[c] > 0.05)) continue;
    confidence[c] = Math.min(support[c], 1) * (trust ? trust[c] : 1);
    residual[c] = (field[c] - smooth[c]) * confidence[c];
  }
  const blurred = gaussianBlur(residual, gw, gh, 2); const density = gaussianBlur(confidence, gw, gh, 2);
  const out = new Float64Array(n);
  for (let c = 0; c < n; c++) {
    const detail = density[c] > 1e-3 ? (blurred[c] / density[c]) * clamp(density[c] * 1.5, 0, 1) : 0;
    out[c] = smooth[c] + detail;
  }
  return out;
}

// The field of one group of frames: stitched, then stitched again without the
// cells that sit below their frame's place on the smooth field (fine
// structure only where more than one frame carries it). `surface` is the
// group's field as a low-order surface, `around` the field with all the
// structure the measured cells have, which the frames are checked against.
function measureGroup(frames, prior = null) {
  const { gw, gh, n } = frames[0];
  const first = stitch(frames, frames.map((f) => f.weight));
  const several = Float64Array.from(first.support, (s) => clamp(s - 1, 0, 1));
  const reference = complete(first.field, first.support, gw, gh, prior, surfaceDegree(tileCoverage(first.support, gw, gh)), several);
  const cut = 3 * Math.max(first.scale, SCALE_FLOOR);
  const second = frames.map((f, i) => {
    const w = new Float32Array(n);
    for (let c = 0; c < n; c++) {
      const r = f.y[c] - first.offsets[i] - reference[c];
      w[c] = r < 0 ? f.weight[c] * Math.exp(-(r / cut) * (r / cut)) : f.weight[c];
    }
    return w;
  });
  const result = stitch(frames, second);
  const tiles = tileCoverage(result.support, gw, gh);
  return {
    ...result, tiles, coverage: cellCoverage(result.support),
    surface: smoothField(result.field, result.support, gw, gh, prior, surfaceDegree(tiles)),
    around: complete(result.field, result.support, gw, gh, prior, surfaceDegree(tiles), null)
  };
}

// Does this frame's evidence fit the group's field? Null when they share too
// few cells to tell.
function disagreement(frame, group) {
  const residuals = [];
  for (let c = 0; c < frame.n; c++) {
    if (frame.weight[c] > CANDIDATE && group.support[c] >= SUPPORTED) residuals.push(frame.y[c] - group.field[c]);
  }
  if (residuals.length < SPLIT_CELLS) return null;
  const mid = median(residuals);
  const off = residuals.map((r) => Math.abs(r - mid));
  return { spread: 1.4826 * median(off), tail: percentile(off, 0.9), cells: residuals.length };
}

// Which frames of a group are the same picture (a scene shot twice shows the
// same smooth gradients twice, which proves nothing about the light): what
// they show beside the film correlates. The cells compared are those where
// at least one of the two shows picture, away from the holder (its edge is
// the same in every frame). Frames that are nearly all film leave too few
// such cells and stay two pictures: two blank frames agreeing is the light.
function scenesOf(frames, surface) {
  const parent = frames.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const { gw, gh, n } = frames[0];
  const open = frames.map((f) => {
    const blocked = near(Float32Array.from(f.valid, (v) => 1 - v), gw, gh, 1, 1);
    return Uint8Array.from(blocked, (v) => 1 - v);
  });
  for (let i = 0; i < frames.length; i++) {
    for (let j = i + 1; j < frames.length; j++) {
      const a = frames[i]; const b = frames[j];
      let count = 0; let sa = 0; let sb = 0; let saa = 0; let sbb = 0; let sab = 0;
      for (let c = 0; c < n; c++) {
        if (!open[i][c] || !open[j][c] || (a.weight[c] > CANDIDATE && b.weight[c] > CANDIDATE)) continue;
        const x = a.y[c] - surface[c]; const y = b.y[c] - surface[c];
        count++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y;
      }
      if (count < SCENE_CELLS) continue;
      const va = saa - sa * sa / count; const vb = sbb - sb * sb / count;
      if (!(va > 0) || !(vb > 0)) continue;
      if ((sab - sa * sb / count) / Math.sqrt(va * vb) > SCENE_CORRELATION) parent[find(i)] = find(j);
    }
  }
  return frames.map((_, i) => find(i));
}

// Per cell, how many different pictures of the group carry the field there;
// `confirmed` counts the measured cells with two or more.
function confirm(group) {
  const m = group.measure; const frames = group.frames;
  const ids = scenesOf(frames, m.surface);
  const n = frames[0].n;
  const pictures = new Uint8Array(n);
  let confirmed = 0;
  const seen = new Set();
  for (let c = 0; c < n; c++) {
    seen.clear();
    for (let i = 0; i < frames.length; i++) if (m.robust[i][c] > CANDIDATE) seen.add(ids[i]);
    pictures[c] = seen.size;
    if (seen.size >= 2 && m.support[c] >= SUPPORTED) confirmed++;
  }
  group.scenes = new Set(ids).size; group.pictures = pictures; group.confirmed = confirmed;
  return group;
}

// ---------------------------------------------------------------------------
// Sittings
// ---------------------------------------------------------------------------

// Frames in the order they were scanned, cut where the scanning paused for
// much longer than between two frames (a strip being changed). Without usable
// times the roll is one run.
function runsOf(frames) {
  const timed = frames.every((f) => Number.isFinite(f.time) && f.time > 0);
  const ordered = timed ? frames.map((f, index) => ({ f, index })).sort((a, b) => a.f.time - b.f.time || a.index - b.index).map((e) => e.f) : frames.slice();
  let limit = Infinity;
  if (timed && ordered.length > 2) {
    const gaps = [];
    for (let i = 1; i < ordered.length; i++) gaps.push(ordered[i].time - ordered[i - 1].time);
    const usual = median(gaps);
    if (usual > 0) limit = Math.max(SITTING_GAP_FACTOR * usual, usual + SITTING_GAP_SLACK);
  }
  const runs = [];
  let current = null;
  for (let i = 0; i < ordered.length; i++) {
    const f = ordered[i]; const previous = ordered[i - 1];
    const cut = !current || (timed && f.time - previous.time > limit);
    if (cut) { current = []; runs.push(current); }
    current.push(f);
  }
  return runs;
}

// A frame alone: are its candidates its least dense film? Checked against
// the field its own candidates give (on top of the one known for it, if any).
function standsAlone(f) {
  const values = new Float64Array(f.n); const weights = new Float64Array(f.n);
  for (let c = 0; c < f.n; c++) {
    const candidate = f.weight[c] > CANDIDATE;
    values[c] = candidate ? f.y[c] : NaN; weights[c] = candidate ? f.weight[c] : 0;
  }
  const degree = Math.min(2, surfaceDegree(tileCoverage(weights, f.gw, f.gh)));
  const around = complete(values, weights, f.gw, f.gh, f.prior, degree, null);
  return aboveShare(f, around, f.weight, near(weights, f.gw, f.gh, CANDIDATE, NEAR_CELLS)) <= ABOVE_SHARE;
}

// Within a run, frames share a field until one with evidence contradicts it.
async function sequence(run, prior, breathe) {
  const groups = [];
  let current = null;
  for (let position = 0; position < run.length; position++) {
    const f = run[position];
    if (f.cells < FRAME_CELLS_MIN) continue;
    if (current) {
      const d = disagreement(f, current.measure);
      if (d && (d.spread > SPLIT_SPREAD || d.tail > SPLIT_TAIL)) current = null;
    }
    if (!current) { current = { frames: [], first: position, last: position, measure: null }; groups.push(current); }
    current.frames.push(f); current.last = position;
    current.measure = measureGroup(current.frames, prior);
    await breathe();
  }
  return groups;
}

// The groups of a run. A frame whose surviving cells are not its least dense
// film on the group's field is taken out and the run is grouped again. Then a
// group that two different pictures do not confirm does not get to
// contradict one they do: it is taken out as well.
async function groupsOf(run, prior, trace, breathe) {
  for (let round = 0; round < 8; round++) {
    const groups = await sequence(run, prior, breathe);
    let dropped = false;
    for (const group of groups) {
      const m = group.measure; const { gw, gh } = group.frames[0];
      const mask = near(m.support, gw, gh, SUPPORTED, NEAR_CELLS);
      group.frames.forEach((f, i) => {
        const share = aboveShare(f, m.around, m.robust[i], mask);
        if (share <= ABOVE_SHARE) return;
        trace({ frame: f.id, left: 'group', cells: f.cells, share: Number(share.toFixed(3)) });
        f.cells = 0; dropped = true;
      });
    }
    if (dropped) continue;
    groups.forEach(confirm);
    const unsure = groups.filter((g) => g.confirmed < SITTING_CONFIRMED_MIN);
    if (groups.length < 2 || unsure.length === groups.length || !unsure.length) return groups;
    for (const group of unsure) {
      for (const f of group.frames) { trace({ frame: f.id, left: 'unconfirmed', cells: f.cells }); f.cells = 0; }
    }
  }
  return (await sequence(run, prior, breathe)).map(confirm);
}

// ---------------------------------------------------------------------------
// The roll
// ---------------------------------------------------------------------------

// What the sittings agree on: their fields averaged, each up to its own
// constant. `weightOf(group, cell)` says how much of a group's cell counts.
function consensusOf(groups, n, weightOf) {
  const constants = new Float64Array(groups.length);
  const field = new Float64Array(n); const support = new Float64Array(n);
  for (let iteration = 0; iteration < 12; iteration++) {
    for (let c = 0; c < n; c++) {
      let sw = 0; let sum = 0;
      for (let g = 0; g < groups.length; g++) {
        const m = groups[g].measure; const w = weightOf(groups[g], c);
        if (w > 0.05 && m.field[c] === m.field[c]) { sw += w; sum += w * (m.field[c] - constants[g]); }
      }
      support[c] = sw; field[c] = sw > 0 ? sum / sw : NaN;
    }
    for (let g = 0; g < groups.length; g++) {
      const m = groups[g].measure;
      let sw = 0; let sum = 0;
      for (let c = 0; c < n; c++) {
        const w = weightOf(groups[g], c);
        if (w > 0.05 && m.field[c] === m.field[c] && field[c] === field[c]) { sw += w; sum += w * (m.field[c] - field[c]); }
      }
      if (sw > 0) constants[g] = sum / sw;
    }
  }
  return { field, support };
}

function fieldRange(field) {
  return percentile(field, 0.98) - percentile(field, 0.02);
}

// The runs of a roll as sittings: a group with its own evidence and the
// frames of its run that nothing separates from it. Frames between two groups
// of one run, and runs without evidence, are loose (left to the consensus).
// `prior` is the roll's field, or null: what a group's field is measured
// against.
async function arrange(frames, prior, trace, breathe) {
  for (const f of frames) {
    if (f.cells < FRAME_CELLS_MIN) continue;
    const stands = standsAlone(f);
    await breathe();
    if (stands) continue;
    trace({ frame: f.id, left: 'alone', cells: f.cells });
    f.cells = 0;
  }
  const sittings = []; const loose = [];
  for (const run of runsOf(frames)) {
    const groups = await groupsOf(run, prior, trace, breathe);
    if (!groups.length) { loose.push(...run); continue; }
    // Groups that contradict each other with nothing confirmed: each keeps
    // to the frames it was measured between.
    const narrow = groups.length > 1 && groups.every((group) => group.confirmed < SITTING_CONFIRMED_MIN);
    groups.forEach((group, g) => {
      const from = g === 0 && !narrow ? 0 : group.first; const to = g === groups.length - 1 && !narrow ? run.length - 1 : group.last;
      sittings.push({ ...group, members: run.slice(from, to + 1) });
      loose.push(...run.slice(g > 0 ? groups[g - 1].last + 1 : narrow ? 0 : from, from));
      if (narrow && g === groups.length - 1) loose.push(...run.slice(to + 1));
    });
  }
  return { sittings, loose };
}

// The log field as a gain map of flatField.js's kind (same normalisation: the
// 98th percentile of the light is 1), sampled where sampleFlatFieldGain reads it.
function mapOf(field, gw, gh, { id, source, transfer, stats }) {
  const top = percentile(field, 0.98);
  const gains = new Float32Array(MAP_SIZE * MAP_SIZE * 3);
  const levelAt = (u, v) => {
    const fx = clamp(u * gw - 0.5, 0, gw - 1); const fy = clamp(v * gh - 0.5, 0, gh - 1);
    const x0 = Math.floor(fx); const y0 = Math.floor(fy);
    const x1 = Math.min(gw - 1, x0 + 1); const y1 = Math.min(gh - 1, y0 + 1);
    const tx = fx - x0; const ty = fy - y0;
    return (field[y0 * gw + x0] * (1 - tx) + field[y0 * gw + x1] * tx) * (1 - ty)
      + (field[y1 * gw + x0] * (1 - tx) + field[y1 * gw + x1] * tx) * ty - top;
  };
  let low = Infinity; let high = -Infinity;
  for (let my = 0; my < MAP_SIZE; my++) {
    for (let mx = 0; mx < MAP_SIZE; mx++) {
      const level = levelAt(mx / (MAP_SIZE - 1), my / (MAP_SIZE - 1));
      low = Math.min(low, level); high = Math.max(high, level);
      const gain = clamp(Math.exp(-level), GAIN_MIN, GAIN_MAX);
      const o = (my * MAP_SIZE + mx) * 3;
      gains[o] = gain; gains[o + 1] = gain; gains[o + 2] = gain;
    }
  }
  const centre = levelAt(0.5, 0.5);
  const corner = Math.min(levelAt(0, 0), levelAt(1, 0), levelAt(0, 1), levelAt(1, 1));
  return {
    id, source, width: MAP_SIZE, height: MAP_SIZE, gains, transfer,
    stats: {
      cornerFalloff: Number(clamp(1 - Math.exp(corner - centre), 0, 1).toFixed(4)),
      uniformity: Number(Math.exp(low - high).toFixed(4)),
      castSpread: 0,
      ...stats
    }
  };
}

// Frames of one kind measured (the same grid and encoding, see
// estimateRollFlatFields): their sittings (each with the field of its own
// frames), the frames left to the roll's field, and that field. Null when
// they do not show their light. `breathe` is awaited between the pieces of
// work.
async function measureRoll(list, trace = () => {}, breathe = async () => {}) {
  const described = [];
  for (const frame of list) { described.push({ ...describeFrame(frame), time: Number(frame.time) }); await breathe(); }
  const { gw, gh, n } = described[0];

  // First without a field: is there a sitting in which two different
  // pictures show the same one? Then the frames are read again with a field
  // divided out, each cell held to its frame's least dense film far more
  // closely: the field of the frame's own sitting where two pictures confirm
  // it, and otherwise what the confirmed cells of the roll agree on.
  if (!weighFrames(described, (event) => trace({ pass: 1, ...event }))) return null;
  let layout = await arrange(described, null, (event) => trace({ pass: 1, ...event }), breathe);
  if (!layout.sittings.some((s) => s.confirmed >= CONFIRMED_CELLS_MIN)) return null;
  const agreed = (group, c) => (group.pictures[c] >= 2 ? Math.min(group.measure.support[c], 1) : 0);
  const first = consensusOf(layout.sittings, n, agreed);
  const firstTiles = tileCoverage(first.support, gw, gh);
  const prior = firstTiles >= ROLL_TILES_MIN ? smoothField(first.field, first.support, gw, gh, null, surfaceDegree(firstTiles)) : null;
  for (const f of described) { f.prior = prior; f.reach = REACH_ROLL; }
  for (const sitting of layout.sittings) {
    if (sitting.confirmed < SITTING_CONFIRMED_MIN) continue;
    for (const f of sitting.members) { f.prior = sitting.measure.surface; f.reach = REACH_SITTING; }
  }
  if (!weighFrames(described, (event) => trace({ pass: 2, ...event }))) return null;
  layout = await arrange(described, prior, (event) => trace({ pass: 2, ...event }), breathe);
  if (!layout.sittings.some((s) => s.confirmed >= CONFIRMED_CELLS_MIN)) return null;

  const consensus = consensusOf(layout.sittings, n, (group, c) => Math.min(group.measure.support[c], 1));
  const rollTiles = tileCoverage(consensus.support, gw, gh);
  if (rollTiles < ROLL_TILES_MIN) return null;
  // Fine structure of the roll's field: where two pictures agree, in one
  // sitting or across them.
  const pictures = new Float64Array(n);
  for (const s of layout.sittings) for (let c = 0; c < n; c++) pictures[c] += s.measure.support[c] >= SUPPORTED ? s.pictures[c] : 0;
  const shared = complete(consensus.field, consensus.support, gw, gh, null, surfaceDegree(rollTiles), Float64Array.from(pictures, (p) => (p >= 2 ? 1 : 0)));
  return { described, sittings: layout.sittings, loose: layout.loose, prior, consensus, shared, gw, gh, n };
}

/**
 * The flat fields of a roll, from the frames' own unexposed film.
 *
 * @param {Array<{ id: any, cells: { width, height, transfer, data: Float32Array }, time?: number }>} frames
 *   in roll order; `time` (ms) is when the frame was scanned, if known.
 * @param {{ idFor?: (index: number) => string, sourceFor?: (frames: any[], measured: boolean) => string, trace?: (event: object) => void, pause?: () => Promise<void> }} [options]
 *   `trace` hears why frames were left out (diagnostics). `pause` is awaited
 *   whenever the work has held the thread for a few milliseconds (a roll of
 *   36 frames takes most of a second in all), so a page stays responsive.
 * @returns {Promise<{
 *   maps: Array<{ id, source, width, height, gains, transfer, stats }>,
 *   assignment: Map<any, number>,   // frame id -> index in maps (absent: no field)
 *   sittings: Array<{ frames: any[], evidence: any[], measured: boolean, map: number, pictures: number, confirmed: number, coverage: number, tiles: number, range: number, scale: number }>,
 *   summary: { frames: number, evidenceFrames: number, sittings: number, measured: number, falloff: number, coverage: number, confirmed: number }
 * } | null>} null when the roll does not show its light: too little unexposed
 *   film, no two pictures that agree on it, or a light that is even. Frames
 *   of different grids or encodings are measured apart, each kind as a roll
 *   of its own; the summary adds them up (its falloff, coverage and confirmed
 *   cells are the largest).
 */
export async function estimateRollFlatFields(frames, options = {}) {
  const list = (Array.isArray(frames) ? frames : []).filter((f) => f && f.cells && f.cells.data instanceof Float32Array);
  if (list.length < 2) return null;
  const idFor = options.idFor || ((index) => `flat-roll-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}-${index}`);
  const sourceFor = options.sourceFor || ((ids) => `roll (${ids.length})`);
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let held = now();
  const breathe = async () => {
    if (typeof options.pause !== 'function' || now() - held < BREATHE_MS) return;
    await options.pause();
    held = now();
  };
  const trace = typeof options.trace === 'function' ? options.trace : () => {};

  // Frames are measured with those of their own kind: the same grid (a field
  // is a picture of the frame as it was decoded) and the same encoding (a map
  // is applied through one curve, and each decoder leaves its own texture).
  // A contact sheet among the scans, or the JPEG beside every RAW file, is a
  // kind of its own and changes nothing for the others.
  const kinds = new Map();
  for (const frame of list) {
    const kind = `${frame.cells.width}x${frame.cells.height}|${normalizeTransfer(frame.cells.transfer)}`;
    if (!kinds.has(kind)) kinds.set(kind, []);
    kinds.get(kind).push(frame);
  }

  const maps = [];
  const assignment = new Map();
  const report = [];
  let evidenceFrames = 0; let measured = 0; let confirmed = 0; let coverage = 0;
  for (const members of kinds.values()) {
    if (members.length < 2) continue;
    const roll = await measureRoll(members, trace, breathe);
    if (!roll) continue;
    const { sittings, loose, shared, consensus, gw, gh } = roll;
    coverage = Math.max(coverage, cellCoverage(consensus.support));
    const sharedRange = fieldRange(shared);
    let sharedAt = -1;
    // The roll's field as a map, for the frames without a field of their own.
    const sharedMap = (frames) => {
      if (sharedRange < FIELD_RANGE_MIN) return -1;
      if (sharedAt < 0) {
        sharedAt = maps.length;
        maps.push({ field: shared, gw, gh, members: [], measured: false, transfer: frames[0].transfer });
      }
      maps[sharedAt].members.push(...frames);
      return sharedAt;
    };
    for (const sitting of sittings) {
      evidenceFrames += sitting.frames.length;
      confirmed = Math.max(confirmed, sitting.confirmed);
      const m = sitting.measure;
      const own = m.coverage >= 0.1;
      let index = -1; let range = 0;
      if (own) {
        // Without two pictures confirming it, a sitting moves the roll's field by a gentle surface only.
        const degree = Math.min(surfaceDegree(m.tiles), sitting.confirmed >= SITTING_CONFIRMED_MIN ? 4 : 2);
        const field = complete(m.field, m.support, gw, gh, shared, degree, Float64Array.from(sitting.pictures, (p) => (p >= 2 ? 1 : 0)));
        range = fieldRange(field);
        if (range >= FIELD_RANGE_MIN) {
          index = maps.length;
          maps.push({ field, gw, gh, members: sitting.members.slice(), measured: true, transfer: sitting.members[0].transfer });
          measured++;
        }
      } else {
        index = sharedMap(sitting.members); range = sharedRange;
      }
      for (const f of sitting.members) if (index >= 0) assignment.set(f.id, index);
      report.push({
        frames: sitting.members.map((f) => f.id), evidence: sitting.frames.map((f) => f.id), measured: own && index >= 0, map: index,
        pictures: sitting.scenes, confirmed: sitting.confirmed,
        coverage: Number(m.coverage.toFixed(3)), tiles: Number(m.tiles.toFixed(3)), range: Number(range.toFixed(4)), scale: Number(m.scale.toFixed(4))
      });
    }
    if (loose.length) {
      const index = sharedMap(loose);
      for (const f of loose) if (index >= 0) assignment.set(f.id, index);
      report.push({ frames: loose.map((f) => f.id), evidence: [], measured: false, map: index, pictures: 0, confirmed: 0, coverage: 0, tiles: 0, range: Number(sharedRange.toFixed(4)), scale: 0 });
    }
  }
  if (!maps.length) return null;

  let falloff = 0;
  const built = maps.map((entry, index) => {
    const map = mapOf(entry.field, entry.gw, entry.gh, {
      id: idFor(index),
      source: sourceFor(entry.members.map((f) => f.id), entry.measured),
      transfer: entry.transfer,
      stats: { roll: true, frames: entry.members.length, measured: entry.measured }
    });
    falloff = Math.max(falloff, map.stats.cornerFalloff);
    return map;
  });
  return {
    maps: built,
    assignment,
    sittings: report,
    summary: {
      frames: list.length, evidenceFrames, sittings: report.length, measured,
      falloff: Number(falloff.toFixed(4)), coverage: Number(coverage.toFixed(3)), confirmed
    }
  };
}

// For tests and diagnostics: the pieces the estimate is made of.
export const rollFlatFieldInternals = {
  describeFrame, weighFrames, aboveShare, standsAlone, measureGroup, scenesOf, confirm, runsOf, groupsOf, arrange, consensusOf, measureRoll,
  smoothField, complete, fitSurface, tileCoverage, surfaceDegree, mapOf, disagreement
};
