// On a base-compensated 16-bit negative, estimate the red and blue responses
// of achromatic material as functions of green. A hue that fills the frame
// should not become the white-balance target. All counters are additive,
// including across row bands. No pixels are retained.
const BANDS = 32;
const RADIUS = 80;
const STEP = 64;
const STRIDE = 2 * RADIUS + 1;
const MAX = 65535;
const HIST = 4096;

export function createAxisStats() {
  return {
    range: Array.from({ length: 3 }, () => new Uint32Array(HIST)),
    red: new Uint32Array(BANDS * STRIDE),
    blue: new Uint32Array(BANDS * STRIDE),
    count: new Uint32Array(BANDS),
    green: new Float64Array(BANDS),
    total: 0
  };
}

export function mergeAxisStats(target, source) {
  function add(to, from) {
    for (let i = 0; i < to.length; i++) to[i] += from[i];
  }
  for (let c = 0; c < 3; c++) add(target.range[c], source.range[c]);
  for (const key of ['red', 'blue', 'count', 'green']) add(target[key], source[key]);
  target.total += source.total;
}

export function observeAxis(stats, r, g, b) {
  stats.range[0][r >>> 4]++;
  stats.range[1][g >>> 4]++;
  stats.range[2][b >>> 4]++;
  stats.total++;
  // Keep saturated colours for the output range, but never as grey anchors.
  if (Math.min(r, g, b) < 512 || Math.max(r, g, b) > MAX - 512) return;
  const dr = r - g, db = b - g;
  const limit = Math.min(RADIUS * STEP, 512 + 0.10 * g);
  if (Math.max(Math.abs(dr), Math.abs(db), Math.abs(r - b)) > limit) return;
  const band = g >>> 11;
  const center = band * STRIDE + RADIUS;
  stats.red[center + Math.round(dr / STEP)]++;
  stats.blue[center + Math.round(db / STEP)]++;
  stats.count[band]++;
  stats.green[band] += g;
}

function quantileIndex(hist, start, rank) {
  let i = start;
  while (i < hist.length - 1 && rank >= hist[i]) rank -= hist[i++];
  return i - start;
}

function median(values) {
  values.sort((a, b) => a - b);
  const mid = values.length >>> 1;
  return (values[mid] + values[(values.length - 1) >>> 1]) / 2;
}

// Theil–Sen on band medians. Each tone has one vote. Ignore short baselines
// where quantisation and grain can dominate the slope.
function fit(points, key) {
  const slopes = [];
  for (const a of points) for (const b of points) {
    if (b.g - a.g >= 4096) slopes.push((b[key] - a[key]) / (b.g - a.g));
  }
  const slope = median(slopes);
  const offset = median(points.map(p => p[key] - slope * p.g));
  const errors = points.map(p => Math.abs(p[key] - slope * p.g - offset));
  if (Math.abs(slope) > 0.12 || Math.abs(offset) > 1536 || median(errors) > 192) return null;
  return { gain: 1 + slope, offset };
}

export function axisLevels(stats, model) {
  if (!stats || stats.total < 128) return null;
  const points = [];
  let support = 0;
  for (let i = 0; i < BANDS; i++) {
    const n = stats.count[i];
    if (n < Math.max(8, stats.total * 0.00025)) continue;
    const delta = hist => (quantileIndex(hist, i * STRIDE, (n - 1) / 2) - RADIUS) * STEP;
    points.push({ g: stats.green[i] / n, r: delta(stats.red), b: delta(stats.blue) });
    support += n;
  }
  if (support < stats.total * 0.015 || points.length < 6 || points.at(-1).g - points[0].g < 10240) return null;
  const lines = [fit(points, 'r'), { gain: 1, offset: 0 }, fit(points, 'b')];
  if (lines.includes(null)) return null;

  // Map all three robust ranges to one common scale. Trim both ends only
  // where a fitted channel would leave the representable domain.
  let low = Infinity, high = -Infinity, floor = 0, ceiling = MAX;
  for (const [c, { gain, offset }] of lines.entries()) {
    const hist = stats.range[c];
    const min = quantileIndex(hist, 0, Math.floor(stats.total * model.whiteThreshold)) * 16;
    const max = quantileIndex(hist, 0, stats.total - 1 - Math.floor(stats.total * model.blackThreshold)) * 16 + 15;
    low = Math.min(low, (min - offset) / gain);
    high = Math.max(high, (max - offset) / gain);
    floor = Math.max(floor, -offset / gain);
    ceiling = Math.min(ceiling, (MAX - offset) / gain);
  }
  if (floor - low > 512 || high - ceiling > 512) return null;
  low = Math.max(floor, low - 128);
  high = Math.min(ceiling, high + 128);
  if (high - low < 8192) return null;

  // Preserve global auto tone but suppress a second gray-world correction.
  let sum = 0;
  const channels = lines.map(({ gain, offset }, c) => {
    const whitePointOrigin = Math.round(low * gain + offset);
    const blackPointOrigin = Math.round(high * gain + offset);
    const scale = 1 / (blackPointOrigin - whitePointOrigin);
    const hist = stats.range[c];
    for (let i = 0; i < HIST; i++) {
      sum += hist[i] * Math.max(0, Math.min(1, (i * 16 + 7.5 - whitePointOrigin) * scale));
    }
    return { whitePointOrigin, blackPointOrigin, settingName: ['ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue'][c] };
  });
  const meanPoint = 1 - sum / (3 * stats.total);
  return channels.map(channel => ({ ...channel, meanPoint }));
}
