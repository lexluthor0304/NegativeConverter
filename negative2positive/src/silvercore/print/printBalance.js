// Where a frame's tones and greys lie: the exposure, the contrast and the
// colour filters its print needs, read from the picture itself.
//
// The clean negative (filmLayers.js) gives stops of light per layer. What it
// cannot say is how the film and the scan light balance the three layers, what
// light the photo was taken in, and which of its tones is a middle grey. The
// picture's statistics do: medians and spreads of the red/green and blue/green
// differences in eight brightness bands, the brightest colours, the edges, the
// brightness distribution and, where it was measured, the film base. A small
// network turns them into the light each layer received from four greys, a deep
// shadow to a highlight. Exposure, contrast, balance and crossover are one
// answer that way.
//
// The model was fitted on simulated scans of photographs whose greys are known
// (docs/print-model.md); printBalanceModel.js holds nothing but its numbers.

import { cleanLevel, layerStops } from './filmLayers.js';
import { BALANCE_MODEL } from './printBalanceModel.js';

// The picture is read as a grid of cell means: independent of its resolution,
// deaf to dust, and additive, so the bands of an export add up to the frame's.
export const GRID_EDGE = 96;
const BAND_EDGES = [0, 0.03, 0.10, 0.25, 0.5, 0.75, 0.90, 0.97, 1];
const LUMA = [0.3, 0.5, 0.2];
const DARKEST = 0.006;
const BRIGHTEST = 0.01;

export function createBalanceGrid(bounds) {
  const long = Math.max(bounds.width, bounds.height);
  const edge = Math.min(GRID_EDGE, long);
  const columns = Math.max(1, Math.round(bounds.width * edge / long));
  const rows = Math.max(1, Math.round(bounds.height * edge / long));
  return { bounds: { ...bounds }, columns, rows, sums: new Float64Array(columns * rows * 3), counts: new Uint32Array(columns * rows) };
}

// The first cell of a frame row, and the column of every pixel in it.
const cellsOfRow = ({ bounds, columns, rows }, y) => Math.min(rows - 1, Math.floor((y - bounds.top) * rows / bounds.height)) * columns;
const columnsOf = ({ bounds, columns }) => Uint16Array.from({ length: bounds.width }, (_, x) => Math.min(columns - 1, Math.floor(x * columns / bounds.width)));

/** Adds a plane, or a row band of it starting at frame row `rowOffset`. */
export function accumulateBalanceGrid(grid, image, rowOffset = 0) {
  const { bounds, sums, counts } = grid;
  const { data, width } = image;
  const from = Math.max(bounds.top, rowOffset);
  const to = Math.min(bounds.top + bounds.height, rowOffset + image.height);
  const columnOf = columnsOf(grid);
  for (let y = from; y < to; y++) {
    const row = cellsOfRow(grid, y);
    let p = ((y - rowOffset) * width + bounds.left) * 4;
    for (let x = 0; x < bounds.width; x++, p += 4) {
      if (data[p + 3] === 0) continue; // outside a rotated frame
      const cell = row + columnOf[x];
      sums[cell * 3] += data[p];
      sums[cell * 3 + 1] += data[p + 1];
      sums[cell * 3 + 2] += data[p + 2];
      counts[cell]++;
    }
  }
  return grid;
}

/** The same for one grey per pixel; `alpha` is the RGBA plane its alpha is in, or null. */
export function accumulateGreyGrid(grid, grey, width, alpha = null, rowOffset = 0) {
  const { bounds, sums, counts } = grid;
  const from = Math.max(bounds.top, rowOffset);
  const to = Math.min(bounds.top + bounds.height, rowOffset + grey.length / width);
  const columnOf = columnsOf(grid);
  for (let y = from; y < to; y++) {
    const row = cellsOfRow(grid, y);
    let p = (y - rowOffset) * width + bounds.left;
    for (let x = 0; x < bounds.width; x++, p++) {
      if (alpha && alpha[p * 4 + 3] === 0) continue;
      sums[(row + columnOf[x]) * 3] += grey[p];
      counts[row + columnOf[x]]++;
    }
  }
  return grid;
}

/** `grid` with a band's share added; both cover the same bounds. */
export function mergeBalanceGrid(grid, band) {
  if (!grid) return { ...band, sums: new Float64Array(band.sums), counts: new Uint32Array(band.counts) };
  for (let i = 0; i < grid.sums.length; i++) grid.sums[i] += band.sums[i];
  for (let i = 0; i < grid.counts.length; i++) grid.counts[i] += band.counts[i];
  return grid;
}

/** The grid as stops of layer exposure; NaN where a cell saw no picture. */
export function gridStops(grid, bare = false) {
  const { columns, rows, sums, counts } = grid;
  const stops = new Float64Array(columns * rows * 3).fill(NaN);
  const full = counts.reduce((most, count) => Math.max(most, count), 0);
  for (let cell = 0; cell < counts.length; cell++) {
    if (counts[cell] * 2 < full || counts[cell] === 0) continue;
    for (let c = 0; c < 3; c++) {
      stops[cell * 3 + c] = layerStops(cleanLevel(Math.round(sums[cell * 3 + c] / counts[cell])), c, bare);
    }
  }
  return stops;
}

function quantile(sorted, fraction) {
  const at = fraction * (sorted.length - 1);
  const low = Math.floor(at);
  const high = Math.min(sorted.length - 1, low + 1);
  return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
}

const log2 = Math.log2;

/**
 * The statistics of a grid of stops: `centre` (the picture's robust red/green
 * and blue/green difference and its middle luminance) and `values`, every other
 * statistic relative to that centre, so a different film or light moves the
 * centre and leaves the rest alone. Null for a picture too small to say.
 */
export function balanceStatistics(stops, columns, rows) {
  const u = [], v = [], luma = [];
  for (let cell = 0; cell < columns * rows; cell++) {
    const r = stops[cell * 3], g = stops[cell * 3 + 1], b = stops[cell * 3 + 2];
    if (!(r === r)) continue;
    u.push(r - g); v.push(b - g); luma.push(LUMA[0] * r + LUMA[1] * g + LUMA[2] * b);
  }
  const n = luma.length;
  if (n < 64) return null;
  const order = Array.from({ length: n }, (_, i) => i).sort((i, j) => luma[i] - luma[j] || i - j);
  const sorted = order.map((i) => luma[i]);
  const top = sorted[n - 1];

  const medians = [], spreads = [];
  for (let band = 0; band + 1 < BAND_EDGES.length; band++) {
    const from = Math.round(BAND_EDGES[band] * n);
    const to = Math.max(from + 1, Math.round(BAND_EDGES[band + 1] * n));
    for (const axis of [u, v]) {
      const values = order.slice(from, to).map((i) => axis[i]).sort((x, y) => x - y);
      medians.push(quantile(values, 0.5));
      spreads.push(quantile(values, 0.75) - quantile(values, 0.25));
    }
  }

  // The brightest colours, as a high power mean of light per layer.
  const power = [0, 0, 0];
  for (let cell = 0; cell < columns * rows; cell++) {
    if (!(stops[cell * 3] === stops[cell * 3])) continue;
    for (let c = 0; c < 3; c++) power[c] += Math.pow(2, 6 * (stops[cell * 3 + c] - top));
  }
  const bright = power.map((sum) => log2(sum / n) / 6);
  const brightU = bright[0] - bright[1], brightV = bright[2] - bright[1];
  const meanU = u.reduce((sum, x) => sum + x, 0) / n;
  const meanV = v.reduce((sum, x) => sum + x, 0) / n;
  const middle = (axis) => (medians[6 + axis] + medians[8 + axis] + medians[10 + axis] + medians[12 + axis]) / 4;
  const centreU = 0.5 * middle(0) + 0.25 * brightU + 0.25 * meanU;
  const centreV = 0.5 * middle(1) + 0.25 * brightV + 0.25 * meanV;

  // The densest colour near the centre: usually the greys.
  const bright95 = quantile(sorted, 0.95);
  const weight = luma.map((l) => Math.exp(0.25 * Math.max(-8, Math.min(0, l - bright95))));
  let modeU = centreU, modeV = centreV;
  for (const reach of [0.8, 0.55, 0.4, 0.3, 0.3]) {
    let total = 0, sumU = 0, sumV = 0;
    for (let i = 0; i < n; i++) {
      const k = weight[i] * Math.exp(-0.5 * ((u[i] - modeU) ** 2 + (v[i] - modeV) ** 2) / (reach * reach)) + 1e-9;
      total += k; sumU += k * u[i]; sumV += k * v[i];
    }
    modeU = sumU / total; modeV = sumV / total;
  }
  let near = 0;
  for (let i = 0; i < n; i++) if (Math.hypot(u[i] - modeU, v[i] - modeV) < 0.35) near++;

  // Colour of the edges: a surface's shading changes in the light's colour.
  const edge = [0, 0, 0];
  let edges = 0;
  for (let y = 0; y + 1 < rows; y++) {
    for (let x = 0; x + 1 < columns; x++) {
      const at = (y * columns + x) * 3, right = at + 3, below = at + columns * 3;
      if (!(stops[at] === stops[at]) || !(stops[right] === stops[right]) || !(stops[below] === stops[below])) continue;
      for (let c = 0; c < 3; c++) {
        const here = Math.pow(2, stops[at + c] - top);
        edge[c] += Math.hypot(Math.pow(2, stops[right + c] - top) - here, Math.pow(2, stops[below + c] - top) - here) ** 3;
      }
      edges++;
    }
  }
  const edgeLog = edge.map((sum) => log2(sum / Math.max(1, edges) + 1e-18) / 3);
  const limit = (x) => Math.max(-3, Math.min(3, x));

  const middleLuma = quantile(sorted, 0.5);
  const values = [];
  for (let i = 0; i < medians.length; i += 2) values.push(medians[i] - centreU, medians[i + 1] - centreV);
  values.push(brightU - centreU, brightV - centreV, meanU - centreU, meanV - centreV, modeU - centreU, modeV - centreV);
  values.push(limit(edgeLog[0] - edgeLog[1] - centreU), limit(edgeLog[2] - edgeLog[1] - centreV));
  for (const spread of spreads) values.push(log2(spread + 0.05));
  values.push(2 * near / n - 1);
  for (const p of [0.005, 0.02, 0.1, 0.25, 0.75, 0.9, 0.98, 0.995]) values.push(0.5 * (quantile(sorted, p) - middleLuma));
  // The picture's own black: the light of its darkest cells, per layer.
  const darkest = order.slice(0, Math.max(3, Math.round(DARKEST * n)));
  const black = [0, 0, 0];
  for (const i of darkest) {
    const green = luma[i] - LUMA[0] * u[i] - LUMA[2] * v[i];
    black[0] += (green + u[i]) / darkest.length;
    black[1] += green / darkest.length;
    black[2] += (green + v[i]) / darkest.length;
  }
  // And its own white: the luminance of its brightest cells.
  const brightest = order.slice(-Math.max(3, Math.round(BRIGHTEST * n)));
  const white = brightest.reduce((sum, i) => sum + luma[i], 0) / brightest.length;
  return { centre: [centreU, centreV, middleLuma], values, black, white };
}

/**
 * What only a measured film base can say: its colour (stops of red and blue
 * over green, `base` in linear light) and where the picture lies on the film's
 * own scale.
 */
export function baseInputs(statistics, base) {
  const [r, g, b] = base.map(log2);
  return [r - g, b - g, ...statistics.centre];
}

// The greys the model answers for, in stops of print light around middle grey.
export const PRINT_GREYS = Object.freeze([-3.2, -1.6, 0, 1.6]);

// The network as fitted, in units.
let network = null;
function balanceNetwork() {
  network ??= Object.fromEntries(Object.entries(BALANCE_MODEL).map(([key, values]) => [key, Float64Array.from(values, (value) => value / 1000)]));
  return network;
}

/**
 * The light each layer received from the four PRINT_GREYS: `greys` in stops,
 * one row per grey (red, green, blue), and `spread`, the expected error of their
 * balance. `base`, the light of the film base (sensorLight), is null unless it was
 * measured on bare film.
 */
export function estimateGreys(statistics, base) {
  const net = balanceNetwork();
  const inputs = [...statistics.values, ...(base ? baseInputs(statistics, base) : [])]
    .map((value, i) => Math.max(-3, Math.min(3, (value - net.mean[i]) / net.scale[i])));
  while (inputs.length < net.mean.length) inputs.push(0);
  inputs.push(base ? 1 : 0);
  const unit = Array.from(net.hiddenBias, (bias, h) => Math.tanh(inputs.reduce((sum, x, i) => sum + x * net.hidden[h * inputs.length + i], bias)));
  const out = Array.from(net.bias, (bias, k) => unit.reduce((sum, x, h) => sum + x * net.out[k * unit.length + h], bias)
    + inputs.reduce((sum, x, i) => sum + x * net.direct[k * inputs.length + i], 0));
  const [centreU, centreV, middle] = statistics.centre;
  const greys = PRINT_GREYS.map((_, k) => {
    const luma = middle + out[k * 3], u = centreU + out[k * 3 + 1], v = centreV + out[k * 3 + 2];
    const green = luma - LUMA[0] * u - LUMA[2] * v;
    return [green + u, green, green + v];
  });
  return { greys, spread: Math.pow(2, Math.max(-4, Math.min(1, out[PRINT_GREYS.length * 3]))) };
}

// The picture is read whole and in five windows. Where they agree on a grey it is
// surer than any one reading; the exposure is the whole picture's alone.
const WINDOWS = Object.freeze([[0, 0, 0.5], [0.5, 0, 0.5], [0, 0.5, 0.5], [0.5, 0.5, 0.5], [0.25, 0.25, 0.5]]);

function windowOf(stops, columns, rows, [left, top, size]) {
  const width = Math.floor(columns * size), height = Math.floor(rows * size);
  const x = Math.floor(columns * left), y = Math.floor(rows * top);
  const cells = new Float64Array(width * height * 3);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * columns + x) * 3;
    cells.set(stops.subarray(from, from + width * 3), row * width * 3);
  }
  return { cells, width, height };
}

const lumaOf = (grey) => LUMA[0] * grey[0] + LUMA[1] * grey[1] + LUMA[2] * grey[2];

/** Red and blue over green that a reading gives a grey of `luma` stops. */
function castAt(greys, luma) {
  let k = 0;
  while (k + 2 < greys.length && lumaOf(greys[k + 1]) < luma) k++;
  const low = lumaOf(greys[k]), high = lumaOf(greys[k + 1]);
  const t = Math.max(0, Math.min(1, (luma - low) / Math.max(1e-6, high - low)));
  const mix = (c) => greys[k][c] - greys[k][1] + (greys[k + 1][c] - greys[k + 1][1] - greys[k][c] + greys[k][1]) * t;
  return [mix(0), mix(2)];
}

/**
 * The greys of a frame from its grid of stops, as estimateGreys() gives them, and
 * the picture's `black` and `white`; null for a picture too small to say.
 */
export function measureGreys(stops, columns, rows, base) {
  const statistics = balanceStatistics(stops, columns, rows);
  if (!statistics) return null;
  const whole = estimateGreys(statistics, base);
  const readings = [whole];
  for (const place of WINDOWS) {
    const { cells, width, height } = windowOf(stops, columns, rows, place);
    const part = balanceStatistics(cells, width, height);
    if (part) readings.push(estimateGreys(part, base));
  }
  const weights = readings.map((reading) => 1 / reading.spread);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const greys = whole.greys.map((grey) => {
    const luma = lumaOf(grey);
    const casts = readings.map((reading) => castAt(reading.greys, luma));
    const [red, blue] = [0, 1].map((axis) => casts.reduce((sum, cast, i) => sum + weights[i] * cast[axis], 0) / total);
    const green = luma - LUMA[0] * red - LUMA[2] * blue;
    return [green + red, green, green + blue];
  });
  return { greys, spread: readings.length / total, black: statistics.black, white: statistics.white };
}
