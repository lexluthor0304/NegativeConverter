// The pixels of a picture cut from a scan (scanCells.js, docs/scan-cells.md):
// the scan's light taken out, the samples re-encoded as sRGB, which is what
// the app reads a PNG as. Pure functions on RGBA16 planes.
import { bareLightLevelAt } from './bareLightField.js';
import { pictureRecord } from './pictureCuts.js';

// A picture is cut this far inside its lines, so that neither a neighbour's
// edge nor the rebate comes with it (share of its own width and height).
export const CELL_INSET = 0.012;
// The field is evaluated on a lattice this coarse and interpolated: it is a
// surface of six terms.
const FIELD_STEP = 16;

const fromRec709 = v => (v < 0.081 ? v / 4.5 : Math.pow((v + 0.099) / 1.099, 1 / 0.45));
const fromSrgb = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const toSrgb = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

const tables = new Map();
function linearTable(transfer) {
  if (!tables.has(transfer)) {
    const decode = transfer === 'rec709' ? fromRec709 : fromSrgb;
    tables.set(transfer, Float32Array.from({ length: 65536 }, (_, v) => decode(v / 65535)));
  }
  return tables.get(transfer);
}
// sRGB of a linear value, by a table over its square root (dense in the shadows).
let encodeTable = null;
function encode(value) {
  if (!encodeTable) encodeTable = Uint16Array.from({ length: 65536 }, (_, i) => Math.round(toSrgb((i / 65535) ** 2) * 65535));
  return encodeTable[value >= 1 ? 65535 : value <= 0 ? 0 : Math.round(Math.sqrt(value) * 65535)];
}

/** 8-bit levels of a scan in `transfer` as a picture cut from it holds them. */
export function levelsInCut(levels, transfer) {
  return transfer === 'rec709' ? levels.map((v) => Math.round(toSrgb(fromRec709(v / 255)) * 2550) / 10) : levels;
}

// The gain that takes the field out, over a box of the scan, on a coarse lattice.
function gainLattice(field, grid, source, rect) {
  const gw = Math.ceil(rect.width / FIELD_STEP) + 2; const gh = Math.ceil(rect.height / FIELD_STEP) + 2;
  const gains = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const fx = (rect.left + i * FIELD_STEP + 0.5) / source.width; const fy = (rect.top + j * FIELD_STEP + 0.5) / source.height;
      gains[j * gw + i] = field ? Math.exp(-bareLightLevelAt(field, Math.min(Math.max(fx, 0), 1), Math.min(Math.max(fy, 0), 1), grid.width, grid.height)) : 1;
    }
  }
  return { gains, gw };
}

/**
 * A box of the scan as its own RGBA16 plane, in sRGB encoding with the
 * light's field taken out. `source`: { width, height, data: Uint16Array
 * RGBA }; `rect`: { left, top, width, height } in its pixels; `transfer`:
 * the curve the scan's samples are encoded with; `field`, `grid`: a
 * bareLightField fit and the cell grid it was fitted on, or null; `flare`:
 * the stray light in linear [r, g, b], or null.
 */
export function cutScanCell(source, rect, { transfer = 'srgb', field = null, grid = null, flare = null } = {}) {
  const left = Math.max(0, Math.round(rect.left)); const top = Math.max(0, Math.round(rect.top));
  const width = Math.min(source.width - left, Math.round(rect.width)); const height = Math.min(source.height - top, Math.round(rect.height));
  if (!(width > 0) || !(height > 0)) return null;
  const linear = linearTable(transfer);
  const { gains, gw } = gainLattice(field && grid ? field : null, grid, source, { left, top, width, height });
  const data = new Uint16Array(width * height * 4);
  // Stray light the holder shows: taken off before the light's field.
  const [fr, fg, fb] = flare || [0, 0, 0];
  for (let y = 0; y < height; y++) {
    const gy = y / FIELD_STEP; const j = Math.floor(gy); const ty = gy - j;
    let from = ((top + y) * source.width + left) * 4; let to = y * width * 4;
    for (let x = 0; x < width; x++, from += 4, to += 4) {
      const gx = x / FIELD_STEP; const i = Math.floor(gx); const tx = gx - i;
      const c = j * gw + i;
      const gain = (gains[c] * (1 - tx) + gains[c + 1] * tx) * (1 - ty) + (gains[c + gw] * (1 - tx) + gains[c + gw + 1] * tx) * ty;
      data[to] = encode((linear[source.data[from]] - fr) * gain);
      data[to + 1] = encode((linear[source.data[from + 1]] - fg) * gain);
      data[to + 2] = encode((linear[source.data[from + 2]] - fb) * gain);
      data[to + 3] = 65535;
    }
  }
  return { width, height, data };
}

// Unexposed film left at a picture's border: at most this share of its
// width or height is taken off a side, while more than REBATE_SHARE of a
// column (or row) is within REBATE_STEP of the film's base in green.
const REBATE_REACH = 0.1;
const REBATE_SHARE = 0.6;
const REBATE_STEP = 0.93;
const REBATE_GAP = 0.02;

/**
 * The part of a cut plane that is picture: { left, top, width, height } in
 * the plane's pixels, without the strips of unexposed film a dividing line
 * left at its borders. `base`: the film's base as rebateBase gives it. A
 * rebate turns black in the positive and takes the black point with it.
 */
export function pictureWithin(plane, base) {
  const { width, height, data } = plane;
  const whole = { left: 0, top: 0, width, height };
  if (!base || !(base.g16 > 0)) return whole;
  const level = base.g16 * REBATE_STEP;
  const column = (x) => { let n = 0; let total = 0; for (let y = 0; y < height; y += 3) { total++; if (data[(y * width + x) * 4 + 1] >= level) n++; } return n / total; };
  const row = (y) => { let n = 0; let total = 0; for (let x = 0; x < width; x += 3) { total++; if (data[(y * width + x) * 4 + 1] >= level) n++; } return n / total; };
  const reachX = Math.floor(width * REBATE_REACH); const reachY = Math.floor(height * REBATE_REACH);
  // The holder's edge may lie outside the rebate: the walk inwards passes
  // a gap of up to REBATE_GAP of the side before it gives up.
  const walk = (reach, size, share) => {
    const gap = Math.max(2, Math.round(size * REBATE_GAP));
    let cut = 0;
    for (let at = 0; at < reach && at - cut < gap; at++) if (share(at) > REBATE_SHARE) cut = at + 1;
    return cut;
  };
  const left = walk(reachX, width, column); const right = walk(reachX, width, (x) => column(width - 1 - x));
  const top = walk(reachY, height, row); const bottom = walk(reachY, height, (y) => row(height - 1 - y));
  return { left, top, width: width - left - right, height: height - top - bottom };
}

// A cut with nothing on it: this share of it is no darker than the film's
// base (unexposed film, or the bare light beside the film's end).
const EMPTY_SHARE = 0.9;

/** Whether a cut plane holds no picture. `base`: as rebateBase gives it. */
export function cellIsEmpty(plane, base) {
  if (!base || !(base.g16 > 0)) return false;
  const level = base.g16 * REBATE_STEP; const { width, height, data } = plane;
  let n = 0; let total = 0;
  for (let y = 1; y < height; y += 4) for (let x = 1; x < width; x += 4) { total++; if (data[(y * width + x) * 4 + 1] >= level) n++; }
  return total > 0 && n / total > EMPTY_SHARE;
}

/** A box of an RGBA16 plane as a plane of its own. */
export function cropPlane(plane, rect) {
  const data = new Uint16Array(rect.width * rect.height * 4);
  for (let y = 0; y < rect.height; y++) {
    const from = ((rect.top + y) * plane.width + rect.left) * 4;
    data.set(plane.data.subarray(from, from + rect.width * 4), y * rect.width * 4);
  }
  return { width: rect.width, height: rect.height, data };
}

/** `rect` drawn in by CELL_INSET on every side. */
export function insetCell(rect, inset = CELL_INSET) {
  const dx = Math.round(rect.width * inset); const dy = Math.round(rect.height * inset);
  return { ...rect, left: rect.left + dx, top: rect.top + dy, width: Math.max(1, rect.width - 2 * dx), height: Math.max(1, rect.height - 2 * dy) };
}

/**
 * The film's base read off the strips of unexposed film, as the cut planes
 * hold it: { r16, g16, b16 } (medians), or null when the strips hold too
 * little.
 */
export function rebateBase(source, rebates, options = {}) {
  const r = []; const g = []; const b = [];
  for (const rect of rebates) {
    // A sparse lattice of the strip is enough for a median.
    const step = Math.max(1, Math.floor(Math.sqrt(rect.width * rect.height / 6000)));
    const cut = cutScanCell(source, rect, options);
    if (!cut) continue;
    for (let y = 0; y < cut.height; y += step) for (let x = 0; x < cut.width; x += step) { const o = (y * cut.width + x) * 4; r.push(cut.data[o]); g.push(cut.data[o + 1]); b.push(cut.data[o + 2]); }
  }
  if (r.length < 200) return null;
  const median = values => Uint16Array.from(values).sort()[values.length >> 1];
  return { r16: median(r), g16: median(g), b16: median(b) };
}

/** The file name of picture `index` (from 1) of `count` cut from `name`. */
export function scanCellName(name, index, count) {
  const stem = String(name).replace(/\.[^.]+$/, '');
  return `${stem}-${String(index).padStart(count > 9 ? 2 : 1, '0')}.png`;
}

/**
 * The record a project keeps of a picture cut from a scan, from which it is
 * cut again when the project is opened: the scan (`parent`), the box on its
 * full decode (`rect`), the light taken out (`field`, `grid`, `transfer`),
 * the stray light, the film's base, how it was developed (`develop`: the
 * roll's curves by id, or null for a picture left as the scan has it), and
 * which picture of how many it is. A picture of a strip was cut with the film
 * around it, and `picture` is where it lies in its box (pictureCuts.js).
 * Null when `value` does not describe one.
 */
export function scanCellRecord(value) {
  const number = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  const rect = value?.rect; const parent = value?.parent;
  if (!rect || !parent?.name || [rect.left, rect.top, rect.width, rect.height].some((v) => number(v) === null)) return null;
  if (!(number(rect.width) > 0) || !(number(rect.height) > 0)) return null;
  const base = value.filmBase;
  const field = value.field; const grid = value.grid;
  const fieldOk = field && Array.from(field.coefficients || []).length === 6 && Array.from(field.coefficients).every(Number.isFinite)
    && (field.across === 'x' || field.across === 'y') && number(grid?.width) > 0 && number(grid?.height) > 0;
  return {
    parent: { name: String(parent.name), size: number(parent.size) || 0,
      ...(/^[a-f0-9]{64}$/.test(parent.hash) ? { hash: parent.hash } : {}) },
    ...(value.virtual === true ? { virtual: true } : {}),
    ...(Number.isFinite(value.trim) && value.trim >= 0 && value.trim <= 0.1 ? { trim: value.trim } : {}),
    rect: { left: number(rect.left), top: number(rect.top), width: number(rect.width), height: number(rect.height) },
    ...(pictureRecord(value.picture) ? { picture: pictureRecord(value.picture) } : {}),
    index: Math.max(1, Math.round(number(value.index) || 1)), count: Math.max(1, Math.round(number(value.count) || 1)),
    transfer: value.transfer === 'rec709' ? 'rec709' : 'srgb',
    field: fieldOk ? { coefficients: Array.from(field.coefficients), across: field.across } : null,
    grid: fieldOk ? { width: number(grid.width), height: number(grid.height) } : null,
    filmBase: base && [base.r16, base.g16, base.b16].every((v) => number(v) !== null) ? { r16: number(base.r16), g16: number(base.g16), b16: number(base.b16) } : null,
    flare: Array.isArray(value.flare) && value.flare.length === 3 && value.flare.every(Number.isFinite) ? value.flare.map(Number) : null,
    develop: value.develop && typeof value.develop === 'object'
      ? { curves: typeof value.develop.curves === 'string' ? value.develop.curves.slice(0, 40) : null, monochrome: value.develop.monochrome === true,
        ...(Array.isArray(value.develop.inset) && value.develop.inset.length === 2 && value.develop.inset.every((v) => Number.isInteger(v) && v >= 0)
          ? { inset: value.develop.inset.slice() } : {}) } : null
  };
}
