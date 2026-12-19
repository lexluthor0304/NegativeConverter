// Density is log10 of the ratio of clear film to the scan transmission.
// These examples are generic sensitometric shapes, not measurements of named stocks.
// A calibration may supply its own wedge sampled at equal log exposure intervals.
const linear = [0, 0.4, 0.8, 1.2, 1.6];
const standard = [0, 0.29, 0.73, 1.20, 1.57];
const soft = [0, 0.24, 0.62, 1.03, 1.29];
const make = (curve, spill) => ({
  curves: [curve, curve, curve],
  mixing: [
    1 - spill, 0.8 * spill, 0.2 * spill,
    0.55 * spill, 1 - spill, 0.45 * spill,
    0.15 * spill, 0.85 * spill, 1 - spill,
  ],
});
export const filmModels = {
  linear: make(linear, 0),
  balanced: make(standard, 0.055),
  soft: make(soft, 0.08),
};

export function validateFilmModel(input) {
  const { curves, mixing } = input || {};
  const valid = Array.isArray(curves) && curves.length === 3 && curves.every(row =>
    Array.isArray(row) && row.length === curves[0].length && row.length >= 3 && row.length <= 65
    && row[0] === 0 && row.at(-1) >= 0.4 && row.every((v, i) => Number.isFinite(v)
      && v <= 5 && (!i || v - row[i - 1] >= 0.005)));
  if (!valid || !Array.isArray(mixing) || mixing.length !== 9) throw new Error('Invalid film model');
  for (let i = 0; i < 9; i += 3) {
    const row = mixing.slice(i, i + 3);
    if (row.some(x => !Number.isFinite(x) || x < 0) || row[i / 3] < 0.6
      || Math.abs(row[0] + row[1] + row[2] - 1) > 1e-6) throw new Error('Invalid dye mixing');
  }
  const baseCode = input.baseCode;
  if (baseCode !== undefined && (!Array.isArray(baseCode) || baseCode.length !== 3
    || baseCode.some(v => !Number.isInteger(v) || v < 1 || v > 65535))) throw new Error('Invalid film base');
  return { curves: curves.map(row => row.slice()), mixing: mixing.slice(),
    ...(baseCode ? { baseCode: baseCode.slice() } : {}) };
}

// Interpolate between no crosstalk and the measured forward matrix, then
// invert. Row sums of one preserve a neutral density at every strength.
export function inverseDyes(matrix, amount) {
  if (!Number.isFinite(amount) || amount < 0 || amount > 1) throw new Error('Invalid strength');
  const [a,b,c,d,e,f,g,h,i] = matrix.map((v, j) => v * amount + (j % 4 ? 0 : 1 - amount));
  const adj = [e*i-f*h, c*h-b*i, b*f-c*e, f*g-d*i, a*i-c*g, c*d-a*f, d*h-e*g, b*g-a*h, a*e-b*d];
  const det = a*adj[0] + b*adj[3] + c*adj[6];
  if (!(det > 0.01)) throw new Error('Unstable dye matrix');
  return adj.map(v => v / det);
}

// Return fractional log exposure. Retain negative values and values above
// the wedge for subsequent metering. Keep extrapolation slopes bounded.
export function invertWedge(curve, d) {
  let lo = 0, hi = curve.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (curve[mid] > d) hi = mid;
    else lo = mid;
  }
  const slope = 1 / ((curve[hi] - curve[lo]) * (curve.length - 1));
  if (d < 0) return d * Math.min(2, slope);
  if (d > curve.at(-1)) return 1 + (d - curve.at(-1)) * Math.min(2, slope);
  return lo / (curve.length - 1) + (d - curve[lo]) * slope;
}

export function compileFilmModel(input, amount = 1) {
  const { curves, mixing } = validateFilmModel(input);
  const matrix = inverseDyes(mixing, amount);
  // 1/4096 D interpolation tables. Bounds cover non-clipped 16-bit scans
  // and leave headroom for the inverse matrix, with analytic tails.
  const tables = curves.map(curve => Float32Array.from({ length: 32769 }, (_, i) => invertWedge(curve, i / 4096 - 2)));
  // A cell that crosses a wedge knot has two slopes. Use the exact
  // inverse there, especially on measured curves with a steep toe.
  const breaks = curves.map(curve => {
    const cells = new Uint8Array(32768);
    for (const d of curve) cells[Math.floor((d + 2) * 4096)] = 1;
    return cells;
  });
  return (r, g, b, out, offset) => {
    for (let c = 0; c < 3; c++) {
      const j = 3 * c;
      const d = matrix[j] * r + matrix[j + 1] * g + matrix[j + 2] * b;
      const t = (d + 2) * 4096, k = Math.floor(t);
      const table = tables[c];
      out[offset + c] = k >= 0 && k < table.length - 1 && !breaks[c][k]
        ? table[k] + (table[k + 1] - table[k]) * (t - k) : invertWedge(curves[c], d);
    }
  };
}
