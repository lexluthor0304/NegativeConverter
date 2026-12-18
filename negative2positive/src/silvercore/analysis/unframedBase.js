// In a tight crop, an orange area may be a blue subject on the negative.
// A base estimate must be close to an upper bound on transmission in *each*
// dye layer. Challenge a strong cast only if a whole layer contradicts it,
// then look for a second, coherent locus across several exposure bands.
// The broad prior is the editor's ordinary C-41 mask. It is never returned
// as an observation. A failed test keeps the original measured estimate.
const GRID = 80;
const BANDS = 32;
const MAX = 65535;
const channel = (values, q) => values[Math.floor(q * (values.length - 1))];
function high(histogram, n) {
  let rank = Math.floor(n * 0.98);
  for (let i = 0; i < histogram.length; i++) {
    rank -= histogram[i];
    if (rank < 0) return (i + 0.5) * 64;
  }
  return 0;
}
function middle(values) {
  values.sort((a, b) => a - b);
  return (channel(values, 0.10) + channel(values, 0.90)) * 0.5;
}

export function estimateUnframedBase({ data, width, height, max }, estimate, prior) {
  if (Math.min(width, height) < 64 || !estimate.g16) return null;
  const pr = prior.r / prior.g, pb = prior.b / prior.g;
  const distance = (r, g, b) => Math.max(Math.abs(Math.log(r / (pr * g))), Math.abs(Math.log(b / (pb * g))));
  if (!(distance(estimate.r16, estimate.g16, estimate.b16) > 0.23)) return null;
  const hist = Array.from({ length: 3 }, () => new Uint32Array(1024));
  const bands = Array.from({ length: BANDS }, () => ({ red: [], blue: [] }));
  const scale = MAX / max;
  const nx = Math.min(width, GRID), ny = Math.min(height, GRID);
  let n = 0;
  for (let i = 0; i < ny; i++) {
    const start = Math.floor((i + 0.5) * height / ny) * width;
    for (let j = 0; j < nx; j++) {
      const offset = (start + Math.floor((j + 0.5) * width / nx)) * 4;
      if (!data[offset + 3]) continue;
      const r = data[offset] * scale, g = data[offset + 1] * scale, b = data[offset + 2] * scale;
      if (!(Math.min(r, g, b) > 1024 && Math.max(r, g, b) < MAX * 0.985)) continue;
      hist[0][r >>> 6]++; hist[1][g >>> 6]++; hist[2][b >>> 6]++;
      n++;
      if (distance(r, g, b) > 0.19) continue;
      const band = bands[g >>> 11];
      band.red.push(r / g);
      band.blue.push(b / g);
    }
  }
  if (n < nx * ny * 0.3) return null;
  const [rHigh, gHigh, bHigh] = hist.map(h => high(h, n));
  const exceed = [rHigh / estimate.r16, gHigh / estimate.g16, bHigh / estimate.b16];
  if (Math.max(...exceed) < 1.20 * Math.max(1, Math.min(...exceed))) return null;
  const red = [], blue = [];
  let first = -1, last = -1, support = 0;
  for (const [i, band] of bands.entries()) {
    if (band.red.length < Math.max(8, n * 0.002)) continue;
    const tight = values => {
      values.sort((a, b) => a - b);
      return channel(values, 0.75) <= channel(values, 0.25) * 1.06;
    };
    if (!tight(band.red) || !tight(band.blue)) continue;
    red.push(channel(band.red, 0.5));
    blue.push(channel(band.blue, 0.5));
    support += band.red.length;
    if (first < 0) first = i;
    last = i;
  }
  if (red.length < 7 || last - first < 7 || support < n * 0.05) return null;
  const r = middle(red), b = middle(blue);
  if (distance(r, 1, b) > 0.15) return null;
  const g = Math.min(MAX / Math.max(r, 1, b), Math.max(gHigh, rHigh / r, bHigh / b));
  // Evidence from picture colours always ranks below a measured rebate.
  return { r16: r * g, g16: g, b16: b * g, samples: support, confidence: Math.min(estimate.confidence, 0.65) };
}
