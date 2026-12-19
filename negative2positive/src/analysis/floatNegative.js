import { autoDetectFilmBase } from './filmBaseDetection.js';
import { srgbToLinear, linearToSrgb } from '../silvercore/color/transfer.js';
import { compileFilmModel, filmModels } from '../silvercore/color/filmDensity.js';

const MAX = 65535;
const BLOCK = 16384;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const logLight = Float32Array.from({ length: 65536 }, (_, i) => Math.log10(srgbToLinear(Math.max(1, i) / MAX)));
const power = Float32Array.from({ length: 38 * 1024 + 1 }, (_, i) => 2 ** (i / 1024 - 22));
const encode = Float32Array.from({ length: 65537 }, (_, i) => MAX * linearToSrgb(i / 65536));
const sorted = values => values.slice().sort((a, b) => a - b);
const at = (values, p) => values[Math.floor((values.length - 1) * p)];
const median = values => at(sorted(values), 0.5);
const blend = (a, b, t) => a + (b - a) * t;
const luma = (r,g,b) => 0.228975 * r + 0.691739 * g + 0.079286 * b;
function check({ data, width, height }) {
  if (!(data instanceof Uint16Array) || !Number.isInteger(width) || !Number.isInteger(height)
      || width <= 0 || height <= 0 || data.length !== width * height * 4) throw new Error('Expected an RGBA16 scan');
}

export function samplePlane(plane, side) {
  check(plane);
  const scale = Math.min(1, side / Math.max(plane.width, plane.height));
  const width = Math.max(1, Math.round(plane.width * scale)), height = Math.max(1, Math.round(plane.height * scale));
  const data = new Uint16Array(width * height * 4);
  for (let y = 0, p = 0; y < height; y++) {
    const row = plane.width * Math.floor((y + 0.5) * plane.height / height);
    for (let x = 0; x < width; x++, p += 4) {
      const i = 4 * (row + Math.floor((x + 0.5) * plane.width / width));
      for (let c = 0; c < 4; c++) data[p + c] = plane.data[i + c];
    }
  }
  return { width, height, data };
}

function modelOf(options) {
  return compileFilmModel(options.calibration || filmModels[options.model || 'balanced'], options.strength ?? 1);
}

// Look for a narrow, nearly achromatic strand that recurs across tones.
// A single green slope is insufficient for film crossover. Fit each layer
// against green with its own monotone warp. A broad colour cloud fails this
// check and uses conservative endpoint matching instead.
function neutralKnots(points, total) {
  if (points.length < total * 0.07) return null;
  const greens = sorted(points.map(p => p[0]));
  const lo = at(greens,0.005), span = at(greens,0.995) - lo;
  if (span < 0.15) return null;
  const bins = Array.from({ length: 48 }, () => []);
  for (const p of points) {
    const g = p[0];
    const bin = Math.floor((g - lo) * bins.length / span);
    if (bins[bin]) bins[bin].push(p);
  }
  const knots = [];
  let support = 0;
  for (const bin of bins) {
    if (bin.length < Math.max(12, points.length * 0.001)) continue;
    const stats = [0,1,2].map(c => sorted(bin.map(p => p[c])));
    if (stats.slice(1).some(row => at(row,0.75) - at(row,0.25) > span * 0.035)) continue;
    const [g, dr, db] = stats.map(row => at(row,0.5));
    const next = [g + dr, g, g + db];
    const last = knots.at(-1);
    // Do not bridge a missing stretch with the locus of a coloured subject.
    if (last && g - last[1] > 3.5 * span / bins.length) {
      if (knots.length >= 12) break;
      knots.length = 0;
      support = 0;
    }
    if (knots.length && next.some((v,c) => (v-last[c]) < 0.38*(g-last[1]) || (v-last[c]) > 2.4*(g-last[1]))) continue;
    knots.push(next);
    support += bin.length;
  }
  if (knots.length < 12 || support < total * 0.055 || knots.at(-1)[1] - knots[0][1] < span * 0.52) return null;
  return knots;
}

function alignLayer(knots, channel, x) {
  let lo = 0, hi = knots.length - 1;
  while (hi - lo > 1) {
    const mid = (hi + lo) >> 1;
    if (knots[mid][channel] <= x) lo = mid;
    else hi = mid;
  }
  if (x < knots[0][channel]) hi = 3;
  if (x > knots.at(-1)[channel]) lo = knots.length - 4;
  const a = knots[lo], b = knots[hi];
  const scale = (b[1] - a[1]) / (b[channel] - a[channel]);
  if (x < a[channel]) return a[1] + (x-a[channel]) * clamp(scale,0.6,1.6);
  if (x > b[channel]) return b[1] + (x-b[channel]) * clamp(scale,0.6,1.6);
  return a[1] + (x-a[channel]) * scale;
}

// Estimate the reference on the metering plane, independent of preview
// scaling, output format and edits. Never use colour-managed canvas bytes.
function sampleNeutral({width,height,data}, xy) {
  if (!Array.isArray(xy) || xy.length !== 2 || !xy.every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
    throw new Error('Invalid neutral coordinates');
  }
  const left = Math.min(width-1, Math.floor(xy[0]*width)) - 2;
  const top = Math.min(height-1, Math.floor(xy[1]*height)) - 2;
  const channels = [[], [], []];
  for (let y = Math.max(0,top); y < Math.min(top+5,height); y++) {
    for (let x = Math.max(0,left); x < Math.min(left+5,width); x++) {
      const i = (y*width+x)*4;
      if (!data[i+3] || Math.min(data[i],data[i+1],data[i+2]) <= 16 ||
          Math.max(data[i],data[i+1],data[i+2]) >= MAX - 16) continue;
      channels.forEach((row,c) => row.push(data[i+c]));
    }
  }
  if (channels[0].length < 5) throw new Error('Clipped neutral reference');
  return channels.map(median);
}

export function measureFloat(plane, options = {}) {
  check(plane);
  const { width, height, data } = plane;
  const image = { width, height, __image16: plane, __scannerNegative: true };
  const base = options.calibration?.baseCode ? null : autoDetectFilmBase(image, 10);
  const baseCode = options.calibration?.baseCode || [base.r16, base.g16, base.b16];
  const clear = baseCode.map(x => logLight[x]);
  const reference = !options.calibration && options.neutral ? sampleNeutral(plane,options.neutral) : null;
  const anchor = reference ? reference.map(x => x * baseCode[1] / reference[1]) : baseCode;
  const inverse = modelOf(options);
  const values = new Float32Array(3), points = [], candidates = [], tones = [], channels = [[], [], []];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      if (!data[i + 3] || Math.min(data[i], data[i+1], data[i+2]) <= 16) continue;
      inverse(clear[0] - logLight[data[i]], clear[1] - logLight[data[i+1]], clear[2] - logLight[data[i+2]], values, 0);
      const [r,g,b] = values;
      // Test achromaticity in base-normalised scan codes. The sRGB
      // toe is reached at very different exposures under an orange mask.
      // Estimate the correction itself in unbounded log exposure.
      const tr = data[i] / anchor[0], tg = data[i+1] / anchor[1], tb = data[i+2] / anchor[2];
      const limit = Math.min(0.16, 0.018 + 0.1 * tg);
      if (Math.max(Math.abs(tr-tg), Math.abs(tb-tg)) <= limit && Math.abs(tr-tb) <= 1.6 * limit) {
        candidates.push([g,r-g,b-g]);
      }
      // The outer field can extend a measured neutral strand. Do not
      // let the mask or holder determine the image exposure endpoints.
      if (x < Math.floor(width * 0.1) || x >= width * 0.9 ||
          y < Math.floor(height * 0.1) || y >= height * 0.9) continue;
      const tone = luma(r,g,b);
      tones.push(tone);
      for (let c = 0; c < 3; c++) channels[c].push(values[c]);
      points.push([tone, r-g, b-g, Math.max(r,g,b) - Math.min(r,g,b)]);
    }
  }
  if (tones.length < 64) throw new Error('Not enough unclipped pixels');
  tones.sort((a,b) => a-b);
  const lo = at(tones,0.01), hi = at(tones,0.99), mid = at(tones,0.5);
  const span = Math.max(0.16, hi - lo);
  // Equal votes from exposure bands. Saturated subjects cannot vote as grey.
  const bins = Array.from({ length: 12 }, () => []);
  for (const p of points) {
    const bin = Math.floor((p[0] - lo) * bins.length / span);
    if (bins[bin] && p[3] < span * 0.135) bins[bin].push(p);
  }
  const neutral = bins.filter(bin => bin.length >= 8).map(bin => {
    bin.sort((a,b) => a[3] - b[3]);
    const best = bin.slice(0, Math.max(6, Math.ceil(bin.length * 0.25)));
    return [median(best.map(x => x[1])), 0, median(best.map(x => x[2]))];
  });
  // A crop with no clear film has an unknown per-channel density origin.
  // Align broad end ranges only for an uncalibrated scan with varied colour.
  // A neutral ramp alongside a single strong hue should retain that hue.
  const sectors = new Uint32Array(16);
  for (const [,r,b,spread] of points) {
    if (spread > span * 0.08) sectors[Math.floor(8 * (Math.atan2(b,r) + Math.PI) / Math.PI) % 16]++;
  }
  const varied = sectors.filter(n => n > tones.length * 0.002).length;
  let knots = options.calibration ? null : neutralKnots(candidates,width*height);
  const weight = reference || options.calibration || knots || varied < 5 ? 0 : 0.95;
  const slope = [], bias = [];
  for (let c = 0; c < 3; c++) {
    const row = sorted(channels[c]);
    const low = at(row, 0.01), high = at(row, 0.99);
    const ratio = clamp(span / Math.max(0.04, high - low), 0.48, 2.1);
    const shift = (low + high) / 2 - (lo + hi) / 2;
    slope.push(blend(1, ratio, weight));
    bias.push(knots || options.calibration ? 0 : blend(neutral.length < 3 ? 0 : median(neutral.map(x => x[c])), shift, weight));
  }
  // Endpoint balance alone often leaves a midtone cast when the three
  // channels have different response shapes. Look for a recurring tint
  // among low-chroma subjects after normalising, with equal votes across
  // tonal bands and a hard bound on the residual correction.
  if (weight) {
    const bands = Array.from({ length: 10 }, () => []);
    const pivot = (lo + hi) / 2;
    for (const [tone, dr, db] of points) {
      const g = tone - luma(dr,0,db) - pivot;
      const green = (g - bias[1]) * slope[1];
      const red = (g + dr - bias[0]) * slope[0] - green;
      const blue = (g + db - bias[2]) * slope[2] - green;
      const band = bands[Math.floor((0.5 + green / span) * bands.length)];
      if (band && Math.max(Math.abs(red),Math.abs(blue),Math.abs(red-blue)) < 0.12 * span) {
        band.push([red,0,blue]);
      }
    }
    const valid = bands.filter(bin => bin.length >= Math.max(20,points.length * 0.002));
    if (valid.length >= 5) {
      const cast = bias.map((_,c) => median(valid.map(bin => median(bin.map(p => p[c])))));
      const drift = luma(...cast);
      for (let c = 0; c < 3; c++) bias[c] += 0.85 * clamp(cast[c] - drift,-span/16,span/16) / slope[c];
    }
  }
  if (reference) {
    inverse(clear[0]-logLight[reference[0]], clear[1]-logLight[reference[1]],
      clear[2]-logLight[reference[2]], values, 0);
    // Reject an incompatible automatic locus. A single picked point can
    // still anchor the colour balance, but cannot establish three curves.
    if (knots && [0,2].some(c => Math.abs(alignLayer(knots,c,values[c])-values[1]) > 0.04*span)) knots = null;
    for (const c of [0,2]) bias[c] = (knots ? alignLayer(knots,c,values[c]) : values[c]) - values[1];
  }
  return { clear, baseCode, bias, slope, knots, lo, hi, mid, span, support: neutral.length, manual: !!reference };
}

// Each reference is measured in the same density space. A different mask
// or too few comparable frames disables roll correction. Preserve high/low-key
// scenes by limiting the exposure shift and excluding extreme metering outliers.
export function matchFloatRoll(frames, amount = 1) {
  if (!Number.isFinite(amount) || amount < 0 || amount > 1) throw new Error('Invalid roll strength');
  const plans = frames.map(f => ({ ...f, ev: 0, shared: false }));
  if (frames.length < 3 || !amount) return plans;
  const center = fn => median(frames.map(fn));
  const cr = center(f => f.clear[0] - f.clear[1]), cb = center(f => f.clear[2] - f.clear[1]);
  const mid = center(f => f.mid), span = center(f => f.span);
  const members = plans.filter(f => Math.abs(f.clear[0] - f.clear[1] - cr) < 0.14
    && Math.abs(f.clear[2] - f.clear[1] - cb) < 0.14
    && Math.abs(f.mid - mid) < span * 0.48 && f.span / span > 0.5 && f.span / span < 2);
  if (members.length < 3) return plans;
  const shared = key => median(members.map(f => f[key]));
  const middle = shared('mid'), low = shared('lo'), range = shared('span');
  const reliable = members.filter(f => !f.manual && f.support >= 4).map(f => ({ bias: f.bias, slope: f.slope }));
  for (const f of members) {
    // Pool the characteristic interval, then pull the midtone partially
    // towards the roll. No per-frame stretch of the three colours.
    f.lo = blend(f.lo, low, amount);
    f.span = blend(f.span, range, amount);
    f.ev = amount * clamp((middle - f.mid) * 6 / f.span, -0.65, 0.65);
    if (reliable.length >= 3 && !f.knots && !f.manual) {
      f.bias = f.bias.map((v,c) => blend(v, median(reliable.map(x => x.bias[c])), amount * 0.75));
      f.slope = f.slope.map((v,c) => blend(v, median(reliable.map(x => x.slope[c])), amount * 0.75));
    }
    f.shared = true;
  }
  return plans;
}

// Linear Display P3 to linear sRGB, D65. Keep signed values until mapping
// into the destination. There is no 8-bit or bounded sRGB intermediate.
export function outputLinear(r, g, b, p3, out) {
  if (!p3) {
    const red = 1.22494018*r - 0.22494018*g;
    const green = -0.04205695*r + 1.04205695*g;
    b = -0.01963755*r - 0.07863605*g + 1.09827360*b;
    r = red; g = green;
  }
  out[0] = r; out[1] = g; out[2] = b;
}

function encode16(x) {
  const u = clamp(x, 0, 1) * 65536;
  const i = Math.floor(u);
  return i === 65536 ? MAX : Math.round(blend(encode[i], encode[i + 1], u - i));
}

// The block holds log exposure, then linear P3. The caller may surrender
// a private decode for an in-place export, but never the shared Studio plane.
export function developFloat(plane, plan, options = {}, { owned = false, preview = false } = {}) {
  check(plane);
  const { data, width, height } = plane;
  const out = preview ? new Uint8ClampedArray(data.length) : owned ? data : new Uint16Array(data.length);
  const inverse = modelOf(options);
  const floats = new Float32Array(BLOCK * 3), rgb = new Float32Array(3);
  const p3 = !preview && options.space === 'display-p3';
  const [red,green,blue] = plan.clear;
  const gain = 6 / plan.span;
  const pivot = plan.lo + plan.span * 0.5;
  const offset = -5.50 + (plan.ev ?? 0) + clamp(options.exposure ?? 0, -3, 3);
  const warmth = clamp(options.warmth ?? 0,-1,1), tint = clamp(options.tint ?? 0,-1,1);
  const bias = plan.bias.map((v,c) => -v * gain * plan.slope[c] + [warmth, -tint, -warmth][c]);
  for (let first = 0; first < width*height; first += BLOCK) {
    const end = Math.min(width*height, first+BLOCK);
    for (let n = first, j = 0; n < end; n++, j += 3) {
      const i = 4 * n;
      inverse(red-logLight[data[i]], green-logLight[data[i+1]], blue-logLight[data[i+2]], floats, j);
    }
    for (let n = first, j = 0; n < end; n++, j += 3) {
      const i = n * 4;
      for (let c = 0; c < 3; c++) {
        const layer = plan.knots && c !== 1 ? alignLayer(plan.knots,c,floats[j+c]) : floats[j+c];
        const ev = (layer - pivot) * gain * plan.slope[c] + 3 + offset + bias[c];
        const u = (clamp(ev, -22, 16) + 22) * 1024, k = Math.floor(u);
        floats[j+c] = k === power.length - 1 ? power[k] : blend(power[k], power[k + 1], u - k);
      }
      let r = floats[j], g = floats[j+1], b = floats[j+2];
      const y = luma(r,g,b);
      // Soft, exposure-independent warm hue mask. This is intentionally
      // not face detection. Limit excess chroma without changing luminance.
      if (options.protectWarm && r > g && g > b) {
        const hue = (g-b) / (r-b);
        const hueWeight = clamp(1 - Math.abs(hue - 0.34) / 0.30, 0, 1);
        const excess = clamp(((r-b)/y - 0.45) * 0.7, 0, 1);
        const k = 1 - 0.35 * hueWeight * excess;
        r = blend(y,r,k); g = blend(y,g,k); b = blend(y,b,k);
      }
      // Shared toe and shoulder, preserving ratios instead of clipping
      // the individual layers. Compress chroma towards this luminance
      // only when a component would leave the selected output gamut.
      const mapped = (y / (y + 0.43)) * (y / (y + 0.07));
      // Gradually soften channel differences near paper white.
      const colour = 1 - 0.64 * clamp((mapped - 0.58) / 0.42, 0, 1);
      r = blend(y,r,colour); g = blend(y,g,colour); b = blend(y,b,colour);
      const scale = mapped / y;
      outputLinear(r * scale, g * scale, b * scale, p3, rgb);
      const high = Math.max(rgb[0],rgb[1],rgb[2]), low = Math.min(rgb[0],rgb[1],rgb[2]);
      const radius = Math.max((high - mapped) / (1 - mapped), (mapped - low) / mapped);
      const k = radius > 0.9 ? (1 - 0.01 / (radius - 0.8)) / radius : 1;
      for (let c = 0; c < 3; c++) {
        const code = encode16(blend(mapped, rgb[c], k));
        out[i+c] = preview ? code >>> 8 : code;
      }
      out[i+3] = preview ? data[i+3] >>> 8 : data[i+3];
    }
  }
  return out;
}

export function developComparison(plane) {
  const plan = measureFloat(samplePlane(plane, 384));
  return developFloat(plane, matchFloatRoll([plan])[0]);
}
