// SilverFast negative DNGs only. Some scans have almost no range in blue.
// Inverting that narrow interval makes blue noise visible across skies and
// shadows. Estimate the noise of blue relative to the same detail in green.
// Never reconstruct a channel without correlated, unclipped observations.
function percentile(sorted, p) {
  return sorted[Math.floor(p * sorted.length)];
}

function span(samples) {
  samples.sort((a, b) => a - b);
  return percentile(samples, .95) - percentile(samples, .05);
}

export function scannerBlueEstimate({ width, height, data }) {
  if (width < 96 || height < 96) return null;
  const dx = Math.ceil(width / 108), dy = Math.ceil(height / 108);
  const red = [], green = [], blue = [], offsets = [];
  let r = 0, g = 0, b = 0, rr = 0, gg = 0, bb = 0, rg = 0, bg = 0;
  for (let y = Math.floor(height / 9); y < height * 8 / 9; y += dy) {
    for (let x = Math.floor(width / 9); x < width * 8 / 9; x += dx) {
      const i = 4 * (width * y + x);
      const u = data[i], v = data[i + 1], w = data[i + 2];
      if (Math.min(u, v, w) < 256 || Math.max(u, v, w) >= 65280) continue;
      red.push(u); green.push(v); blue.push(w); offsets.push(i);
      r += u; g += v; b += w;
      rr += u * u; gg += v * v; bb += w * w;
      rg += u * v; bg += w * v;
    }
  }
  const n = offsets.length;
  if (n < 500) return null;
  const range = span(green), blueRange = span(blue);
  if (range < 4096 || blueRange < 256 || blueRange > .55 * range || span(red) < .5 * range) return null;
  const variance = gg - g * g / n;
  const covariance = bg - b * g / n;
  if (rg - r * g / n < .6 * Math.sqrt(variance * (rr - r * r / n)) ||
      covariance < .6 * Math.sqrt(variance * (bb - b * b / n))) return null;
  const slope = Math.min(.7, covariance / variance);
  const differences = [];
  const row = width * 4;
  const detail = i => data[i] - .25 * (data[i - 4] + data[i + 4] + data[i - row] + data[i + row]);
  const edge = range * .02;
  for (const i of offsets) {
    const luma = detail(i + 1);
    if (Math.abs(luma) < edge) differences.push(Math.abs(detail(i + 2) - slope * luma));
  }
  if (differences.length < n / 4) return null;
  differences.sort((a, b) => a - b);
  // Median absolute normal deviation of a sample minus four neighbours'
  // mean, 0.67449 * sqrt(1 + 1/4). Treat it only as a local noise scale.
  const sigma = percentile(differences, .5) / .754;
  if (sigma < .006 * blueRange || sigma > .09 * blueRange) return null;
  return { slope, sigma, edge: range * .05, radius: Math.min(3, Math.max(1, Math.round(width / 3200))) };
}

// O(width) additional space. The ring holds original residuals until their
// final use, so an earlier write cannot influence a neighbouring window.
// Leave green, red, alpha, clipped pixels and strong green edges untouched.
export function quietScannerBlue(image) {
  const estimate = scannerBlueEstimate(image);
  if (!estimate) return false;
  const { width, height, data } = image;
  const { radius, slope, edge, sigma } = estimate;
  const gain = Math.round(256 * slope);
  const threshold = 3.5 * sigma * sigma;
  const rows = radius * 2 + 1, stride = width * 4;
  const original = new Int32Array(rows * width);
  const sum = new Int32Array(width);
  const squares = new Float64Array(width);

  function advance(y) {
    const adding = y < height;
    let slot = (y % rows) * width;
    let i = stride * y;
    for (let x = 0; x < width; x++, i += 4, slot++) {
      const old = original[slot];
      const residual = adding ? data[i + 2] - ((gain * data[i + 1] + 128) >> 8) : 0;
      sum[x] += residual - old;
      squares[x] += residual * residual - old * old;
      original[slot] = residual;
    }
  }

  for (let y = 0; y < radius; y++) advance(y);
  for (let y = 0; y < height; y++) {
    advance(y + radius);
    if (y === 0 || y === height - 1) continue;
    const ny = Math.min(height - 1, y + radius) - Math.max(0, y - radius) + 1;
    let total = 0, squared = 0;
    for (let j = 0; j < radius; j++) { total += sum[j]; squared += squares[j]; }
    let i = y * stride, slot = (y % rows) * width;
    for (let x = 0; x < width; x++, i += 4, slot++) {
      if (x + radius < width) { total += sum[x + radius]; squared += squares[x + radius]; }
      if (x > radius) { total -= sum[x - radius - 1]; squared -= squares[x - radius - 1]; }
      if (x === 0 || x === width - 1 || !data[i + 2] || data[i + 2] === 65535) continue;
      const green = data[i + 1];
      const detail = Math.max(Math.abs(green - data[i - 3]), Math.abs(green - data[i + 5]),
        Math.abs(green - data[i + 1 - stride]), Math.abs(green - data[i + 1 + stride]));
      if (detail >= edge) continue;
      const count = (Math.min(width - 1, x + radius) - Math.max(0, x - radius) + 1) * ny;
      const mean = total / count;
      // A sharp chromatic edge can have no contrast in green. Attenuate
      // the correction quadratically when the local variance exceeds the
      // estimated noise, and fade it out as green detail increases.
      const variance = Math.max(1, squared / count - mean * mean);
      const weight = Math.min(1, threshold / variance);
      const strength = .9 * weight * weight * Math.min(1, 3 * (1 - detail / edge));
      const blue = data[i + 2] + (mean - original[slot]) * strength;
      data[i + 2] = blue < 0 ? 0 : blue > 65535 ? 65535 : blue + .5;
    }
  }
  return true;
}
