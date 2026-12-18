// Estimate a dye layer's response relative to green. The input is already
// compensated for the orange base. Linearising the working RGB transfer is
// an estimate of transmission, not a calibrated scanner measurement.
// Only band medians see log/pow. The 16-bit conversion samples this curve
// when building its existing LUTs, never in the per-pixel loop.
import { srgbToLinear, linearToSrgb } from '../color/transfer.js';

const MAX = 65535;
const INTERVALS = 64;
const STEP = MAX / INTERVALS;
const density = value => -Math.log10(srgbToLinear(Math.max(1, value) / MAX));
const code = d => MAX * linearToSrgb(10 ** -d);

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[sorted.length >>> 1] + sorted[(sorted.length - 1) >>> 1]) / 2;
}

// Quadratic regression of the density difference. Centre and scale the
// independent variable to bound the condition number. Iteratively downweight
// bands with large residuals (coloured objects in an otherwise grey wedge).
function regress(points, key) {
  const near = density(points.at(-1).g), far = density(points[0].g);
  const mid = (far + near) / 2, scale = (far - near) / 2;
  if (scale < 0.07) return null;
  const rows = points.map(p => {
    const d = density(p.g);
    return { x: (d - mid) / scale, y: density(p.g + p[key]) - d, weight: 1 };
  });
  let predict;
  for (let pass = 0; pass < 4; pass++) {
    let n = 0, x = 0, xx = 0, xxx = 0, xxxx = 0, y = 0, xy = 0, xxy = 0;
    for (const { x: t, y: z, weight: w } of rows) {
      n += w; x += w * t; xx += w * t * t; xxx += w * t ** 3; xxxx += w * t ** 4;
      y += w * z; xy += w * t * z; xxy += w * t * t * z;
    }
    const a = xx - x * x / n, b = xxx - xx * x / n, c = xxxx - xx * xx / n;
    const u = xy - y * x / n, v = xxy - y * xx / n;
    const det = a * c - b * b;
    if (!(det > 1e-6)) return null;
    const linear = (u * c - v * b) / det, quadratic = (v * a - u * b) / det;
    const offset = (y - linear * x - quadratic * xx) / n;
    predict = t => offset + t * (linear + t * quadratic);
    const errors = rows.map(r => Math.abs(predict(r.x) - r.y));
    const threshold = Math.max(0.001, 2 * median(errors));
    for (let i = 0; i < rows.length; i++) rows[i].weight = threshold / Math.max(threshold, errors[i]);
  }
  return value => {
    const d = density(value);
    return code(d + predict((d - mid) / scale));
  };
}

// A toe or shoulder need not follow a single quadratic. Interpolate
// density differences between adjacent band medians; allow this more
// flexible model only if it also predicts tones left out of the fit.
function piecewise(points, key) {
  const nodes = points.map(p => ({ d: density(p.g), shift: density(p.g + p[key]) - density(p.g) }));
  return value => {
    const d = density(value);
    let i = 1;
    while (i < nodes.length - 1 && d < nodes[i].d) i++;
    const a = nodes[i - 1], b = nodes[i];
    const t = (d - a.d) / (b.d - a.d);
    return code(d + a.shift + t * (b.shift - a.shift));
  };
}

// Score both the central tendency and weak tones. A straight line can fit
// most midtones yet miss a repeatable toe in a quarter of the bands.
function score(errors) {
  const q75 = [...errors].sort((a, b) => a - b)[Math.ceil(errors.length * 0.75) - 1];
  return 0.5 * (median(errors) + q75);
}

function validationError(model, points, key) {
  const fits = [0, 1].map(parity => model(points.filter((_, i) => i % 2 === parity), key));
  if (fits.some(fit => !fit)) return Infinity;
  const errors = points.map((p, i) => Math.abs(fits[1 - i % 2](p.g) - p.g - p[key]));
  if (errors.filter(e => e > 260).length > points.length / 5) return Infinity;
  // Unlike the robust polynomial, interpolation would follow an isolated spike.
  if (model === piecewise && errors.some(e => e > 300)) return Infinity;
  return score(errors);
}

// A stored curve is a bounded, strictly monotone warp on a fixed 16-bit
// lattice. Reject a malformed recipe wholesale rather than repair its shape.
export function checkedResponse(curve) {
  if (!Array.isArray(curve) || curve.length !== INTERVALS + 1 || curve[0] !== 0 || curve[INTERVALS] !== 0) return null;
  for (let i = 1; i <= INTERVALS; i++) {
    if (!Number.isInteger(curve[i]) || Math.abs(curve[i]) > 5120 ||
        Math.abs(curve[i] - curve[i - 1]) > 0.48 * STEP) return null;
  }
  return curve.slice();
}

export function responseAt(curve, x) {
  if (x <= 0 || x >= MAX) return x;
  const u = x / STEP, i = Math.floor(u);
  return x + curve[i] + (u - i) * (curve[i + 1] - curve[i]);
}

export function inverseResponse(curve, x) {
  if (x <= 0 || x >= MAX) return x;
  let lo = 0, hi = INTERVALS;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (mid * STEP + curve[mid] < x) lo = mid;
    else hi = mid;
  }
  return lo * STEP + (x - lo * STEP - curve[lo]) * STEP / (STEP + curve[hi] - curve[lo]);
}

export function fitDensityResponse(points, key, line) {
  const lo = points[0].g, hi = points.at(-1).g;
  if (points.length < 12 || hi - lo < 10240) return null;
  if (points.some((p, i) => i && p.g - points[i - 1].g > 6656)) return null;
  const baseline = score(points.map(p => Math.abs(p[key] - ((line.gain - 1) * p.g + line.offset))));
  if (baseline < 80) return null;
  // Predict alternating held-out tones before trusting a curved response.
  // A tint confined to one end or irregular casts should not create a LUT.
  const quadratic = validationError(regress, points, key);
  const local = validationError(piecewise, points, key);
  const limit = Math.min(125, baseline * 0.60);
  if (!(Math.min(quadratic, local) < limit)) return null;
  const model = local * 1.25 < quadratic || quadratic >= limit ? piecewise : regress;
  const fit = model(points, key);
  if (!fit) return null;
  // A border inset can exclude tones that are still inside the picture.
  // At a validated edge, carry its local slope at most four bands farther.
  // The extra correction is bounded, monotone and fades to zero at both
  // endpoints. An uncertain edge simply fades from its last measurement.
  const extension = Math.min(4096, (hi - lo) / 5);
  const edge = (first, last, sign) => {
    const x = first.g;
    const inner = sign < 0 ? points.slice(1) : points.slice(0, -1);
    const heldOut = model(inner, key);
    const shift = fit(x) - x;
    if (!heldOut || Math.abs(heldOut(x) - x - first[key]) > 200) return { x, shift };
    const step = Math.min(1024, Math.abs(last.g - x)) * sign;
    const slope = (shift - (fit(x - step) - x + step)) / step;
    const span = Math.min(extension, (sign < 0 ? x : MAX - x) * 0.5);
    if (!Number.isFinite(slope) || Math.abs(slope) > 0.38) return { x, shift };
    const target = x + sign * span;
    const amount = shift + Math.max(-1024, Math.min(1024, slope * span * sign));
    if (Math.abs(amount) > Math.min(5120, 0.44 * (sign < 0 ? target : MAX - target))) return { x, shift };
    return { x: target, shift: amount };
  };
  const left = edge(points[0], points[1], -1);
  const right = edge(points.at(-1), points.at(-2), 1);
  const knots = Array.from({ length: INTERVALS + 1 }, (_, i) => {
    const x = i * STEP;
    if (x <= left.x) return Math.round(left.shift * x / left.x) || 0;
    if (x >= right.x) return Math.round(right.shift * (MAX - x) / (MAX - right.x)) || 0;
    const t = Math.max(lo, Math.min(hi, x));
    const shift = fit(t) - t;
    if (x === t) return Math.round(shift) || 0;
    const end = x < t ? left : right;
    return Math.round(shift + (end.shift - shift) * (x - t) / (end.x - t)) || 0;
  });
  return checkedResponse(knots);
}
