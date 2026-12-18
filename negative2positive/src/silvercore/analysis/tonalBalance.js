// A fallback for scans whose channel slopes are too far apart for a
// direct neutral-axis fit. Use ranks only for a broad, shared cast. The
// neutral points and the absolute ends of each channel retain priority.
import { checkedResponse, inverseResponse } from './densityResponse.js';

const MAX = 65535;
const GRID = 64;
const ranks = [.045, .1, .15, .2, .25, .3, .4, .5, .6, .7, .75, .8, .85, .9, .955];
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// A fixed, image-relative grid makes observations additive across export
// bands. Keep sums only, in the same opponent plane for every backend.
// The two axes are scaled to equal length when computing covariance.
export function collectChroma(moments, { data, width, height }, bounds, rowOffset = 0) {
  const { top, left, width: cols, height: rows } = bounds;
  const dy = Math.max(1, Math.ceil(rows / 96));
  const dx = Math.max(1, Math.ceil(cols / 96));
  const start = top + (dy >> 1);
  const first = start + Math.max(0, Math.ceil((rowOffset - start) / dy)) * dy;
  const end = Math.min(top + rows, rowOffset + height);
  for (let y = first; y < end; y += dy) {
    for (let x = left + (dx >> 1); x < left + cols; x += dx) {
      const i = 4 * ((y - rowOffset) * width + x);
      if (!data[i + 3]) continue;
      // A horizontal average suppresses grain without needing rows
      // owned by the neighbouring worker during a split export.
      let r = 0, g = 0, b = 0, count = 0;
      const lo = Math.max(left - x, -2), hi = Math.min(left + cols - x - 1, 2);
      for (let k = lo; k <= hi; k++) {
        const j = i + k * 4;
        if (!data[j + 3]) continue;
        r += data[j];
        g += data[j + 1];
        b += data[j + 2];
        count++;
      }
      r = Math.round(r / count);
      g = Math.round(g / count);
      b = Math.round(b / count);
      const p = ((r + 2 * g + b) >>> 12) * 6;
      const u = r - b, v = r - 2 * g + b;
      moments[p]++;
      moments[p + 1] += u;
      moments[p + 2] += v;
      moments[p + 3] += u * u;
      moments[p + 4] += v * v;
      moments[p + 5] += u * v;
    }
  }
}

// A single coloured subject against grey gives a long narrow line in the
// chroma plane. Compare the two covariance eigenvalues within each tonal
// band, so a colour that changes with exposure cannot simulate variety.
// A plain grey scale has very little variation along either dimension.
function colourSupport(moments) {
  let energy = 0, samples = 0;
  const ratios = [];
  for (let p = 0; p < moments.length; p += 6) {
    const n = moments[p];
    if (n < 6) continue;
    const x = moments[p + 1], y = moments[p + 2];
    const xx = moments[p + 3] - x * x / n;
    const yy = (moments[p + 4] - y * y / n) / 3;
    const xy = (moments[p + 5] - x * y / n) / Math.sqrt(3);
    const trace = xx + yy;
    // Discount a noise floor of just over one 8-bit code after averaging.
    const noise = n * (MAX * .0045) ** 2;
    const det = (xx - noise) * (yy - noise) - xy * xy;
    ratios.push(trace > 2 * noise ? Math.max(0, 4 * det / ((trace - 2 * noise) ** 2)) : 0);
    energy += trace;
    samples += n;
  }
  if (ratios.length < 6 || samples < 512) return 0;
  const median = ratios.sort((a, b) => a - b)[ratios.length >>> 1];
  const rms = Math.sqrt(Math.max(0, energy) / samples) / MAX;
  return clamp(Math.max((.012 - rms) / .008, (median - .025) / .1), 0, 1);
}

function positions(range, n, low, span) {
  let bin = 0, sum = range[0];
  return ranks.map(p => {
    while (sum <= Math.floor(p * n) && bin + 1 < range.length) sum += range[++bin];
    return clamp((bin * 16 + 7.5 - low) / span, 0, 1);
  });
}

// Least squares in two smooth basis functions. Both vanish at the clipping
// points. Penalise curvature and attenuate any shift near a clipped tail.
function response(level, samples, index, strength) {
  const start = level.whitePointOrigin;
  const span = level.blackPointOrigin - start;
  let a = 0.008, b = 0, d = 0.005, u = 0, v = 0;
  for (const { x, residual } of samples) {
    const m = x * (1 - x);
    const n = m * (2 * x - 1);
    const delta = clamp(residual[index], -.17, .17);
    a += m * m; b += m * n; d += n * n;
    u += delta * m; v += delta * n;
  }
  const det = a * d - b * b;
  const shift = (u * d - b * v) / det * strength;
  const bend = (a * v - b * u) / det * strength;
  // Limit the derivative globally, before sampling. Clipping individual
  // slopes instead could make a kink appear in a smooth shadow.
  const limit = 0.47 / Math.max(0.47, Math.abs(shift) + Math.abs(bend));
  const knots = Array.from({ length: GRID + 1 }, (_, i) => {
    const x = clamp((i * MAX / GRID - start) / span, 0, 1);
    const delta = x * (1 - x) * (shift + (2 * x - 1) * bend) * span * limit;
    return Math.round(clamp(delta, -5120, 5120)) || 0;
  });
  return checkedResponse(knots);
}

export function balanceUncalibrated(stats, levels) {
  if (!stats.chroma || stats.total < 4096) return levels;
  const usable = stats.count.filter(v => v >= Math.max(8, stats.total * .00025));
  // Downsampling and demosaicing can move a few percent of a scan into
  // or out of the candidate bands. Fade in instead of switching the
  // entire correction on at one ratio of near-neutral samples.
  const support = usable.reduce((a, b) => a + b, 0) / stats.total;
  const confidence = clamp((support - .015) / .015, 0, 1);
  if (usable.length < 6 || !confidence) return levels;
  const spans = levels.map(c => c.blackPointOrigin - c.whitePointOrigin);
  if (Math.min(...spans) < 8192) return levels;
  const quantiles = levels.map((c, i) => positions(stats.range[i], stats.total, c.whitePointOrigin, spans[i]));
  const samples = ranks.map((_, i) => {
    const row = quantiles.map(channel => channel[i]);
    const x = (row[0] + row[1] + row[2]) / 3;
    return { x, residual: row.map(value => value - x) };
  });
  // Require the same two channels to disagree in shadows, midtones and
  // highlights. One saturated subject must not establish a colour cast.
  let separation = 0;
  for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
    if (a === b) continue;
    let steady = Infinity;
    for (let i = 0; i < samples.length; i += 5) {
      const part = samples.slice(i, i + 5).map(s => s.residual[a] - s.residual[b]);
      steady = Math.min(steady, part.sort((x, y) => x - y)[2]);
    }
    separation = Math.max(separation, steady);
  }
  if (separation < .025) return levels;
  const strength = confidence * colourSupport(stats.chroma) * clamp((separation - .025) / .045, 0, 1);
  if (!strength) return levels;
  const curves = levels.map((c, i) => response(c, samples, i, strength));
  if (curves.some(c => !c)) return levels;
  return levels.map((c, i) => {
    const hist = stats.range[i], curve = curves[i];
    // The auto-colour stage still compensates the remaining imbalance.
    // Remove only the part already handled by the inverse response.
    let change = 0;
    for (let bin = 0; bin < hist.length; bin++) {
      if (!hist[bin]) continue;
      const value = bin * 16 + 7.5;
      change += (value - inverseResponse(curve, value)) * hist[bin];
    }
    return { ...c, meanPoint: clamp(c.meanPoint + change / (stats.total * spans[i]), 0, 1), densityResponse: curve };
  });
}
