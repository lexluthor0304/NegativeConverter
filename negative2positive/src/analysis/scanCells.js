// Several pictures on one scan (docs/scan-cells.md). A camera that exposes a
// grid of small pictures on each frame, or a strip scanned whole, gives one
// file that holds several photos. This module finds them: the film between
// the two rows of perforations (when the scan shows them), the exposed area
// on it, and the lines that divide that area into pictures. Pure functions
// on a reduced plane of the decoded scan; nothing here touches the DOM.
//
// A dividing line is an edge that runs the whole length of the area: two
// pictures exposed differently meet in a step, a gap of unexposed film has
// two. A picture's own edges do not run that far. Where two neighbours
// happen to be exposed alike the step is faint, so the lines of a roll are
// found on all its scans together (`rollScanLayout`) and each scan then only
// says how far its own are shifted.

// The plane the search runs on: the scan reduced to about this many columns.
import { quantile, scanSampleStep } from './scanSelection.js';
// Bare light: brighter than this share of the brightest samples.
const LIGHT_SHARE = 0.5;
// Exposed film is at least this far (natural log of linear green) below the base.
const EXPOSED_STEP = 0.16;
// Rows and columns belong to the picture area when this share is exposed.
const EXPOSED_ROW = 0.3;
// One scan's unexposed strip across the film: rows whose log green spans
// less than this between their 10th and 90th percentile, over at most this
// share of the band at a side.
const REBATE_FLAT = 0.3;
const REBATE_SHARE_ACROSS = 0.15;
// A frame line along the film is this wide, in the picture's height.
const FRAME_LINE = [0.01, 0.12];
// A dividing line stands this far above the usual edge strength ...
const LINE_STRENGTH = 4;
// ... and no nearer than this share of the area to its border or to another.
const LINE_SPACING = 0.08;
// A scan's own lines are looked for within this share of the area's length.
const SHIFT_REACH = 0.035;
// 35 mm film (ISO 1007): its two rows of perforations leave 25.37 mm between them, one hole
// follows the next every 4.75 mm, and a hole is 2.79 mm across the film and 1.98 mm along it.
// Bright spots in a picture (the windows of a house) may lie in two rows, but not so.
const ROWS_APART = 25.37 / 4.75;
const ROWS_SLACK = 0.12;
const EVEN_HOLES = 0.15;
const HOLE_SHAPE = { across: 2.794 / 4.75, along: 1.981 / 4.75, slack: 0.3 };

import { sampleFieldCells } from '../pipeline/rollFlatField.js';
import { bareLightCells, fitBareLight, bareLightLevelAt } from './bareLightField.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
/**
 * The scan as a small plane: log of linear green, and luma (encoded), per
 * reduced pixel.
 * `image` is ImageData-like (`data` RGBA8, or `__image16` RGBA16), `transfer`
 * the curve its samples are encoded with. `field` is the light's field read
 * off the bare light in the scan (bareLightField.js), when it shows any.
 */
export function scanPlane(image, { transfer = 'srgb', count = 1, budgetBytes = Infinity, colour = true } = {}) {
  const source = image.__image16 && image.__image16.data ? image.__image16 : image;
  const { width, height, data } = source;
  const max = data instanceof Uint16Array ? 65535 : 255;
  const step = scanSampleStep(width, height, count, budgetBytes);
  const w = Math.floor(width / step); const h = Math.floor(height / step);
  const green = new Float32Array(w * h); const luma = new Float32Array(w * h);
  // The three channels in linear light, as the square root (16 bits hold
  // the dark end that way): what the film's densities are read from.
  const rgb = colour ? new Uint16Array(w * h * 3) : null;
  // Green in linear light, so the light's field comes out of it as it is.
  const linear = transfer === 'srgb'
    ? v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
    : v => (v < 0.081 ? v / 4.5 : Math.pow((v + 0.099) / 1.099, 1 / 0.45));
  // A few samples per cell are enough: the plane is blurred before use.
  const taps = Math.min(step, 4); const stride = step / taps;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0; let g = 0; let b = 0;
      for (let j = 0; j < taps; j++) {
        const yy = Math.min(height - 1, Math.floor(y * step + (j + 0.5) * stride));
        for (let i = 0; i < taps; i++) {
          const o = (yy * width + Math.min(width - 1, Math.floor(x * step + (i + 0.5) * stride))) * 4;
          r += data[o]; g += data[o + 1]; b += data[o + 2];
        }
      }
      const norm = 1 / (taps * taps * max);
      green[y * w + x] = Math.log(Math.max(linear(g * norm), 1e-5));
      luma[y * w + x] = (0.2126 * r + 0.7152 * g + 0.0722 * b) * norm;
      if (!rgb) continue;
      const at = (y * w + x) * 3;
      rgb[at] = Math.round(Math.sqrt(linear(r * norm)) * 65535); rgb[at + 1] = Math.round(Math.sqrt(linear(g * norm)) * 65535); rgb[at + 2] = Math.round(Math.sqrt(linear(b * norm)) * 65535);
    }
  }
  const cells = sampleFieldCells(image, { transfer });
  const fit = cells ? fitBareLight(bareLightCells(cells), cells.width, cells.height) : null;
  return {
    width: w, height: h, step, green, luma, rgb, sourceWidth: width, sourceHeight: height,
    field: fit, grid: cells ? { width: cells.width, height: cells.height } : null, flattened: false
  };
}

// Takes a field out of the plane's green (once).
function flatten(plane, fit) {
  if (plane.flattened || !fit || !plane.grid) return;
  const { width: w, height: h, green } = plane;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) green[y * w + x] -= bareLightLevelAt(fit, (x + 0.5) / w, (y + 0.5) / h, plane.grid.width, plane.grid.height);
  }
  plane.flattened = true;
  plane.flattenedWith = fit;
}

// Connected patches of bare light of a perforation's size, as boxes.
function lightPatches(plane) {
  const { width: w, height: h, luma } = plane;
  const top = quantile(luma, 0.995);
  if (!(top > 0.2)) return [];
  const threshold = top * LIGHT_SHARE;
  const seen = new Uint8Array(w * h); const stack = new Int32Array(w * h);
  const patches = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || luma[start] <= threshold) continue;
    let size = 0; let n = 0; stack[n++] = start; seen[start] = 1;
    let x0 = w; let x1 = 0; let y0 = h; let y1 = 0;
    while (n) {
      const c = stack[--n]; size++;
      const x = c % w; const y = (c - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && !seen[c - 1] && luma[c - 1] > threshold) { seen[c - 1] = 1; stack[n++] = c - 1; }
      if (x < w - 1 && !seen[c + 1] && luma[c + 1] > threshold) { seen[c + 1] = 1; stack[n++] = c + 1; }
      if (y > 0 && !seen[c - w] && luma[c - w] > threshold) { seen[c - w] = 1; stack[n++] = c - w; }
      if (y < h - 1 && !seen[c + w] && luma[c + w] > threshold) { seen[c + w] = 1; stack[n++] = c + w; }
    }
    if (size >= w * h * 0.0004 && size <= w * h * 0.02) patches.push({ x0, x1, y0, y1, size, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 });
  }
  return patches;
}

/**
 * The two rows of perforations: { top: { y0, y1 }, bottom: { y0, y1 }, pitch,
 * holes } in plane pixels, or null. `pitch` is the distance between
 * neighbouring holes, `holes` their centres.
 */
export function perforationRowsOf(plane) {
  const patches = lightPatches(plane);
  if (patches.length < 6) return null;
  const size = quantile(patches.map(p => p.size), 0.5);
  const alike = patches.filter(p => p.size > size * 0.5 && p.size < size * 1.6);
  const upper = alike.filter(p => p.cy < plane.height / 2); const lower = alike.filter(p => p.cy >= plane.height / 2);
  const row = (group) => {
    if (group.length < 3) return null;
    const cy = quantile(group.map(p => p.cy), 0.5); const tall = quantile(group.map(p => p.y1 - p.y0 + 1), 0.5);
    const members = group.filter(p => Math.abs(p.cy - cy) < tall * 0.6).sort((a, b) => a.cx - b.cx);
    if (members.length < 3) return null;
    return { y0: quantile(members.map(p => p.y0), 0.5), y1: quantile(members.map(p => p.y1), 0.5), members };
  };
  const top = row(upper); const bottom = row(lower);
  if (!top || !bottom) return null;
  const gaps = [];
  for (const r of [top, bottom]) for (let i = 1; i < r.members.length; i++) gaps.push(r.members[i].cx - r.members[i - 1].cx);
  const pitch = quantile(gaps, 0.5);
  if (!(pitch > 4) || Math.abs((bottom.y0 - top.y1) / pitch / ROWS_APART - 1) > ROWS_SLACK) return null;
  // A hole the holder hides leaves a gap of two.
  if (gaps.filter(gap => Math.abs(gap / pitch - Math.round(gap / pitch)) <= EVEN_HOLES && gap > pitch / 2).length < gaps.length * 0.75) return null;
  const holes = [...top.members, ...bottom.members];
  const shaped = (size, share) => Math.abs(quantile(holes.map(size), 0.5) / pitch / share - 1) <= HOLE_SHAPE.slack;
  if (!shaped(hole => hole.y1 - hole.y0 + 1, HOLE_SHAPE.across) || !shaped(hole => hole.x1 - hole.x0 + 1, HOLE_SHAPE.along)) return null;
  return {
    top: { y0: top.y0, y1: top.y1 }, bottom: { y0: bottom.y0, y1: bottom.y1 }, pitch,
    holes: holes.map(p => ({ x: p.cx, y: p.cy }))
  };
}

// The longest run of `values` above `level`, as [first, last], or null.
function longestRun(values, level) {
  let best = null; let from = -1;
  for (let i = 0; i <= values.length; i++) {
    const on = i < values.length && values[i] > level;
    if (on && from < 0) from = i;
    if (!on && from >= 0) { if (!best || i - from > best[1] - best[0] + 1) best = [from, i - 1]; from = -1; }
  }
  return best;
}

function smooth(values, radius) {
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let sum = 0; let n = 0;
    for (let k = Math.max(0, i - radius); k <= Math.min(values.length - 1, i + radius); k++) { sum += values[k]; n++; }
    out[i] = sum / n;
  }
  return out;
}

// The film in a plane: the band between the perforation rows (the whole
// height without them), the columns the film covers, and its base level.
function filmOf(plane) {
  const { width: w, height: h, green, luma } = plane;
  const rows = perforationRowsOf(plane);
  const y0 = rows ? Math.ceil(rows.top.y1 + 2) : 0; const y1 = rows ? Math.floor(rows.bottom.y0 - 2) : h - 1;
  if (y1 - y0 < h * 0.2) return null;
  const film = [];
  for (let y = y0; y <= y1; y += 2) for (let x = 0; x < w; x += 2) if (luma[y * w + x] > 0.01) film.push(green[y * w + x]);
  if (film.length < 500) return null;
  const base = quantile(film, 0.97);
  // Columns the film covers (a holder is black beside it).
  const covered = new Float32Array(w);
  for (let x = 0; x < w; x++) { let n = 0; for (let y = y0; y <= y1; y++) if (luma[y * w + x] > 0.004) n++; covered[x] = n / (y1 - y0 + 1); }
  const xs = longestRun(covered, 0.6);
  if (!xs || xs[1] - xs[0] < w * 0.2) return null;
  return { x0: xs[0], x1: xs[1], y0, y1, base, rows };
}

// Strength of full-length edges across `axis` inside a box: for each position
// along the axis, how strongly log green steps there over most of the other
// direction. Normalised to the usual strength; length = the box's size on
// that axis.
function edgeProfile(plane, box, axis) {
  const { width: w, height: h, green } = plane;
  const along = axis === 'x' ? box.x1 - box.x0 + 1 : box.y1 - box.y0 + 1;
  const other = axis === 'x' ? box.y1 - box.y0 + 1 : box.x1 - box.x0 + 1;
  const profile = new Float32Array(Math.max(along, 1));
  if (along < 8 || other < 4) return profile;
  const column = new Float32Array(other);
  for (let a = 0; a < along; a++) {
    let mean = 0;
    for (let o = 0; o < other; o++) {
      const x = axis === 'x' ? box.x0 + a : box.x0 + o; const y = axis === 'x' ? box.y0 + o : box.y0 + a;
      let d = 0;
      if (axis === 'x') { if (x >= 2 && x < w - 2) d = green[y * w + x + 2] + green[y * w + x + 1] - green[y * w + x - 1] - green[y * w + x - 2]; }
      else if (y >= 2 && y < h - 2) d = green[(y + 2) * w + x] + green[(y + 1) * w + x] - green[(y - 1) * w + x] - green[(y - 2) * w + x];
      column[o] = Math.abs(d); mean += column[o];
    }
    profile[a] = quantile(column, 0.5) + 0.3 * mean / other;
  }
  const usual = quantile(profile, 0.5) || 1e-6;
  for (let a = 0; a < along; a++) profile[a] = Math.min(profile[a] / usual, 15);
  return smooth(profile, 1);
}

// Peaks of a profile: positions as shares of its length.
function linesOf(profile, strength, spacingShare = LINE_SPACING) {
  const n = profile.length; const spacing = Math.max(3, Math.round(n * spacingShare));
  const peaks = [];
  for (let i = 1; i < n - 1; i++) {
    if (profile[i] < strength) continue;
    let isMax = true;
    for (let k = Math.max(0, i - spacing); k <= Math.min(n - 1, i + spacing); k++) if (profile[k] > profile[i]) { isMax = false; break; }
    if (isMax) peaks.push((i + 0.5) / n);
  }
  return peaks;
}

// A camera divides its frame evenly: of three or more lines, those that are
// evenly apart (within EVEN_SLACK of their spacing) and strongest together
// stay. A subject's own edge that a few scans share is not one of them.
const EVEN_SLACK = 0.1;
function evenLines(lines, profile) {
  if (lines.length < 3) return lines;
  const strength = at => profile[clamp(Math.round(at * profile.length - 0.5), 0, profile.length - 1)];
  let best = null;
  for (let mask = 1; mask < 1 << lines.length; mask++) {
    const set = lines.filter((_, i) => mask & (1 << i));
    if (set.length < 3) continue;
    const spacing = (set[set.length - 1] - set[0]) / (set.length - 1);
    if (set.some((at, i) => Math.abs(at - (set[0] + i * spacing)) > spacing * EVEN_SLACK)) continue;
    const total = set.reduce((sum, at) => sum + strength(at), 0);
    if (!best || total > best.total) best = { total, set };
  }
  return best ? best.set : lines;
}

// A profile resampled to a fixed length, so the scans of a roll can be added.
const RESAMPLED = 600;
function resample(profile, from = 0, to = profile.length) {
  const out = new Float32Array(RESAMPLED);
  for (let i = 0; i < RESAMPLED; i++) {
    const at = Math.floor(from + (i + 0.5) / RESAMPLED * (to - from));
    out[i] = at >= 0 && at < profile.length ? profile[at] : 0;
  }
  return out;
}
function meanOf(profiles) {
  const out = new Float32Array(RESAMPLED);
  for (const p of profiles) for (let i = 0; i < RESAMPLED; i++) out[i] += p[i] / profiles.length;
  return out;
}
const median = values => quantile(values, 0.5);

// Share of a box that is exposed film.
function exposedShare(plane, film, x0, x1, y0, y1) {
  const { width: w, green, luma } = plane;
  let n = 0; let total = 0;
  for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x += 2) { total++; if (luma[y * w + x] > 0.004 && green[y * w + x] < film.base - EXPOSED_STEP) n++; }
  return total ? n / total : 0;
}

/**
 * The exposed area of one scan that shows film between its perforations in
 * bare light: what is left of the film band once the unexposed strips at
 * its four sides are taken off. However many pictures it holds, and wherever
 * they meet. `image` and `transfer` as scanPlane takes them. Returns
 * { left, top, width, height, gapless } in the scan's pixels (`gapless`: no
 * unexposed film crosses the area, as it does between ordinary frames), or
 * null when the scan shows no such film.
 */
export function scanPictureArea(image, { transfer = 'srgb' } = {}) {
  const plane = scanPlane(image, { transfer, colour: false });
  flatten(plane, plane.field);
  const film = filmOf(plane);
  // Without perforations there is nothing that says this is film in a holder.
  if (!film || !film.rows) return null;
  const trim = (count, share) => {
    const values = smooth(Float32Array.from({ length: count }, (_, i) => share(i)), 2);
    let from = 0; let to = count - 1;
    while (from < to && values[from] <= EXPOSED_ROW) from++;
    while (to > from && values[to] <= EXPOSED_ROW) to--;
    return to - from >= count * 0.3 ? [from, to] : null;
  };
  // Across the film the unexposed strip is told by being flat, not by its
  // level: aged film fogs it, and a night picture is thinner than the fog.
  // A strip is narrow; flat rows further in are a picture with nothing in it.
  const { width: w, green } = plane;
  const span = film.x1 - film.x0 + 1; const xa = film.x0 + Math.round(span * 0.1); const xb = film.x1 - Math.round(span * 0.1);
  const flat = (y) => {
    const row = []; for (let x = xa; x <= xb; x += 2) row.push(green[y * w + x]);
    return quantile(row, 0.9) - quantile(row, 0.1) < REBATE_FLAT;
  };
  const reach = Math.round((film.y1 - film.y0 + 1) * REBATE_SHARE_ACROSS);
  let above = 0; let below = 0;
  while (above < reach && flat(film.y0 + above)) above++;
  while (below < reach && flat(film.y1 - below)) below++;
  if (above >= reach) above = 0;
  if (below >= reach) below = 0;
  // A camera's gate sits midway between the perforations: the narrower strip
  // is the strip, and what the other side adds to it is picture (a dark one
  // is flat too); a side that shows none (a light leak) has the other's.
  const strip = above && below ? Math.min(above, below) : Math.max(above, below);
  const y0 = film.y0 + strip; const y1 = film.y1 - strip;
  const columns = trim(film.x1 - film.x0 + 1, i => exposedShare(plane, film, film.x0 + i, film.x0 + i, y0, y1));
  if (!columns) return null;
  const x0 = film.x0 + columns[0]; const x1 = film.x0 + columns[1];
  const share = (x1 - x0 + 1) * (y1 - y0 + 1) / (plane.width * plane.height);
  if (share < 0.15 || share > 0.92) return null;
  // Frames with unexposed film between them are several photos; pictures
  // that meet or overlap all along are one area.
  // (A frame line is a narrow band of flat, unexposed columns; a wide one
  // is a picture with little on it.)
  const height = y1 - y0 + 1;
  const blank = (x) => {
    if (exposedShare(plane, film, x, x, y0, y1) > EXPOSED_ROW * 0.5) return false;
    const column = []; for (let y = y0; y <= y1; y += 2) column.push(green[y * w + x]);
    return quantile(column, 0.9) - quantile(column, 0.1) < REBATE_FLAT;
  };
  let gapless = true;
  for (let x = x0 + 3, run = 0; x <= x1 - 2; x++) {
    if (x < x1 - 2 && blank(x)) { run++; continue; }
    if (run >= height * FRAME_LINE[0] && run <= height * FRAME_LINE[1]) gapless = false;
    run = 0;
  }
  const { step } = plane;
  return { left: x0 * step, top: y0 * step, width: (x1 - x0 + 1) * step, height: (y1 - y0 + 1) * step, gapless };
}

/**
 * The pictures on the scans of a roll. `planes`: scanPlane results. Returns
 * { rows, columns, scans }, or null when the scans show nothing to divide.
 * scans[i] is { cells, rebates, field, grid, film }: the pictures as rectangles
 * { row, column, left, top, width, height } in scan i's own pixels (none
 * when that scan shows no film), the strips of unexposed film beside them,
 * and the light's field taken out of the scan (a bareLightField fit over a
 * `grid`, or null). A single picture per scan comes back as one rectangle:
 * the exposed area.
 */
export function findScanCells(planes) {
  // 1. One light for the roll: scans whose own bare light could not be
  // fitted take the median of the others'.
  const fits = planes.map(p => p && p.field).filter(Boolean);
  if (fits.length) {
    const across = fits.filter(f => f.across === 'y').length * 2 >= fits.length ? 'y' : 'x';
    const same = fits.filter(f => f.across === across);
    const shared = { across, coefficients: Float64Array.from({ length: 6 }, (_, k) => median(same.map(f => f.coefficients[k]))) };
    for (const plane of planes) if (plane) flatten(plane, plane.field && plane.field.across === across ? plane.field : shared);
  }
  const scans = planes.map(plane => { const film = plane ? filmOf(plane) : null; return film ? { plane, film } : null; });
  const list = scans.filter(Boolean);
  if (!list.length) return null;
  const bar = list.length >= 4 ? LINE_STRENGTH * 0.6 : LINE_STRENGTH;

  // 2. Lines across the film, in the band between the perforation rows,
  // which every scan of the roll has in the same place.
  for (const scan of list) scan.across = edgeProfile(scan.plane, scan.film, 'y');
  const acrossLines = linesOf(meanOf(list.map(s => resample(s.across))), bar, 0.05);
  const edges = [0, ...acrossLines, 1];
  const bandOf = (scan, b) => {
    const height = scan.film.y1 - scan.film.y0 + 1; const margin = Math.max(2, Math.round(height * 0.012));
    return { y0: Math.round(scan.film.y0 + edges[b] * height) + margin, y1: Math.round(scan.film.y0 + edges[b + 1] * height) - 1 - margin };
  };
  // A band is picture when most scans have exposed film in it; the others
  // are rebate.
  const pictureBand = [];
  for (let b = 0; b + 1 < edges.length; b++) {
    pictureBand.push(median(list.map(s => { const band = bandOf(s, b); return exposedShare(s.plane, s.film, s.film.x0, s.film.x1, band.y0, band.y1); })) > EXPOSED_ROW);
  }
  const first = pictureBand.indexOf(true); const last = pictureBand.lastIndexOf(true);
  if (first < 0) return null;
  const bands = [];
  for (let b = first; b <= last; b++) bands.push(b);

  // 3. The picture along the film. Its width (in units of the band's height)
  // is the camera's and the same on every scan; where it sits is each scan's.
  for (const scan of list) {
    const { plane, film } = scan;
    const y0 = bandOf(scan, first).y0; const y1 = bandOf(scan, last).y1;
    scan.picture = { y0, y1 };
    const share = new Float32Array(film.x1 - film.x0 + 1);
    for (let x = film.x0; x <= film.x1; x++) share[x - film.x0] = exposedShare(plane, film, x, x, y0, y1);
    const smoothed = smooth(share, 2);
    let from = 0; let to = smoothed.length - 1;
    while (from < to && smoothed[from] <= EXPOSED_ROW) from++;
    while (to > from && smoothed[to] <= EXPOSED_ROW) to--;
    scan.naive = to > from ? { x0: film.x0 + from, x1: film.x0 + to } : null;
    scan.unit = film.y1 - film.y0 + 1;
    scan.along = edgeProfile(plane, { x0: film.x0, x1: film.x1, y0, y1 }, 'x');
  }
  const widths = list.filter(s => s.naive).map(s => (s.naive.x1 - s.naive.x0 + 1) / s.unit);
  if (!widths.length) return null;
  const width = median(widths);
  for (const scan of list) {
    const { film } = scan;
    const span = Math.round(width * scan.unit);
    const centre = scan.naive ? scan.naive.x0 : film.x0;
    const reach = Math.round(span * 0.12);
    let best = { score: -Infinity, x0: centre };
    for (let x0 = Math.max(film.x0, centre - reach); x0 <= Math.min(film.x1 - span + 1, centre + reach); x0++) {
      // Not the film's own edge against the holder: that step is the strongest of all.
      const at = (i) => { const k = i - film.x0; return k < 5 || k > scan.along.length - 6 ? 0 : scan.along[k]; };
      const score = at(x0) + at(x0 + span) - 0.02 * Math.abs(x0 - centre);
      if (score > best.score) best = { score, x0 };
    }
    scan.x0 = clamp(best.x0, film.x0, Math.max(film.x0, film.x1 - span + 1)); scan.x1 = Math.min(film.x1, scan.x0 + span - 1);
  }

  // 4. Lines along the film, band by band, relative to the picture.
  const columnLines = bands.map((b) => {
    const profiles = list.map((scan) => {
      const band = bandOf(scan, b);
      scan.bandProfiles = scan.bandProfiles || {};
      const profile = edgeProfile(scan.plane, { x0: scan.x0, x1: scan.x1, y0: band.y0, y1: band.y1 }, 'x');
      // Not the step at the holder's own edge.
      for (let k = 0; k < Math.min(5, profile.length); k++) { profile[k] = 0; profile[profile.length - 1 - k] = 0; }
      scan.bandProfiles[b] = profile;
      return resample(profile);
    });
    // The first and last line near the border are the picture's own edges
    // against the rebate; the others divide it.
    const mean = meanOf(profiles);
    const lines = linesOf(mean, bar, LINE_SPACING * 0.5);
    const left = lines.find(at => at < LINE_SPACING); const right = [...lines].reverse().find(at => at > 1 - LINE_SPACING);
    return { left: left ?? 0, right: right ?? 1, inner: evenLines(lines.filter(at => at >= LINE_SPACING && at <= 1 - LINE_SPACING), mean) };
  });

  // 5. Each scan's own lines: the roll's, shifted together as far as its own
  // profile says.
  const shiftOf = (profile, lines) => {
    if (!lines.length) return 0;
    const n = profile.length; const reach = Math.round(n * SHIFT_REACH);
    let best = { score: -Infinity, d: 0 };
    for (let d = -reach; d <= reach; d++) {
      let score = -0.02 * Math.abs(d);
      for (const at of lines) score += profile[clamp(Math.round(at * n) + d, 0, n - 1)];
      if (score > best.score) best = { score, d };
    }
    return best.score > lines.length * 3 ? best.d / n : 0;
  };
  const out = scans.map((scan) => {
    if (!scan) return { cells: [], rebates: [] };
    const scale = scan.plane.step; const cells = [];
    const widthPx = scan.x1 - scan.x0 + 1;
    bands.forEach((b, r) => {
      const height = scan.film.y1 - scan.film.y0 + 1;
      const top = scan.film.y0 + edges[b] * height; const bottom = scan.film.y0 + edges[b + 1] * height;
      const { left: leftEdge, right: rightEdge, inner } = columnLines[r];
      const comb = [...(leftEdge > 0 ? [leftEdge] : []), ...inner, ...(rightEdge < 1 ? [rightEdge] : [])];
      const shift = shiftOf(scan.bandProfiles[b], comb);
      const xs = [leftEdge > 0 ? clamp(leftEdge + shift, 0, 1) : 0, ...inner.map(a => a + shift), rightEdge < 1 ? clamp(rightEdge + shift, 0, 1) : 1];
      for (let c = 0; c + 1 < xs.length; c++) {
        const left = Math.round((scan.x0 + xs[c] * widthPx) * scale); const right = Math.round((scan.x0 + xs[c + 1] * widthPx) * scale);
        cells.push({ row: r, column: c, left, top: Math.round(top * scale), width: Math.max(1, right - left), height: Math.max(1, Math.round(bottom * scale) - Math.round(top * scale)) });
      }
    });
    // Unexposed film beside the pictures: the strips between the picture
    // bands and the perforations, where the film's base is read.
    const rebates = [];
    const margin = Math.max(2, Math.round(scan.unit * 0.015));
    const strip = (y0, y1) => {
      if (y1 - y0 < margin * 2) return;
      rebates.push({ left: Math.round((scan.x0 + widthPx * 0.05) * scale), top: Math.round((y0 + margin) * scale),
        width: Math.round(widthPx * 0.9 * scale), height: Math.round((y1 - y0 - 2 * margin) * scale) });
    };
    const filmHeight = scan.film.y1 - scan.film.y0 + 1;
    strip(scan.film.y0, scan.film.y0 + edges[first] * filmHeight);
    strip(scan.film.y0 + edges[last + 1] * filmHeight, scan.film.y1);
    return { cells, rebates, field: scan.plane.flattenedWith || null, grid: scan.plane.grid,
      film: { left: scan.film.x0 * scale, right: (scan.film.x1 + 1) * scale } };
  });
  return { rows: bands.length, columns: columnLines.map(lines => lines.inner.length + 1), scans: out };
}
