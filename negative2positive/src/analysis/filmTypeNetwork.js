import { FILM_KINDS } from './filmTypeEvidence.js';
import { FILM_TYPE_MODEL } from './filmTypeModel.js';

// What a picture looks like to somebody holding the film: a colour negative, a colour
// positive, a black and white negative or a black and white positive. A small convolution
// network (scripts/print-model/fit_film_type.py) reads a 96 px copy of the frame, where the
// sky is in it and which way the faces' light falls; the rules in filmTypeDetection.js only
// read the colours of the film. docs/print-model.md has its measurements.

const LONG_SIDE = 96;
// It looks three times: at the whole scan, and at the middle of it. A camera scan shows a
// good deal beside the picture (the holder, bare light, the rows of perforations).
const VIEWS = [1, .8, .6];
// At most this many samples across one cell of the small copy.
const SAMPLES = 8;

let layers = null;

function loadLayers() {
  const { channels, scales, offsets, hidden, weights } = FILM_TYPE_MODEL;
  const bytes = Uint8Array.from(atob(weights), (c) => c.charCodeAt(0));
  const signed = new Int8Array(bytes.buffer);
  const shapes = [[channels[0], 5 * 9]];
  for (let i = 1; i < channels.length; i++) shapes.push([channels[i - 1], 9], [channels[i], channels[i - 1]]);
  shapes.push([hidden, channels.at(-1) * 2], [FILM_KINDS.length, hidden]);
  let at = 0;
  return shapes.map(([outputs, inputs], layer) => {
    const values = new Float32Array(outputs * inputs);
    for (let o = 0; o < outputs; o++) {
      const scale = scales[layer][o];
      for (let i = 0; i < inputs; i++) values[o * inputs + i] = signed[at++] * scale;
    }
    return { outputs, inputs, values, offsets: Float32Array.from(offsets[layer]) };
  });
}

// The middle of the frame, `share` of each side, as the network sees it: averaged down to
// 96 px on its long side, display coded, planar, with two more planes that say where a pixel
// is (how far down, how far from the nearest edge).
export function filmTypeInput(source, share = 1) {
  const { data } = source, stride = source.width;
  const maximum = data instanceof Uint16Array ? 65535 : 255;
  const width = Math.max(1, Math.round(stride * share)), height = Math.max(1, Math.round(source.height * share));
  const start = ((source.height - height) >> 1) * stride + ((stride - width) >> 1);
  const shrink = Math.max(1, Math.max(width, height) / LONG_SIDE);
  const w = Math.max(8, Math.round(width / shrink)), h = Math.max(8, Math.round(height / shrink));
  const input = new Float32Array(5 * w * h);
  const area = w * h;
  for (let y = 0; y < h; y++) {
    const top = Math.floor(y * height / h), bottom = Math.max(top + 1, Math.floor((y + 1) * height / h));
    const down = Math.max(1, Math.floor((bottom - top) / SAMPLES));
    for (let x = 0; x < w; x++) {
      const left = Math.floor(x * width / w), right = Math.max(left + 1, Math.floor((x + 1) * width / w));
      const along = Math.max(1, Math.floor((right - left) / SAMPLES));
      let r = 0, g = 0, b = 0, n = 0;
      for (let v = top; v < bottom && v < height; v += down) {
        for (let u = left; u < right && u < width; u += along) {
          const i = (start + v * stride + u) * 4;
          r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
        }
      }
      const at = y * w + x, scale = 2 / (Math.max(1, n) * maximum);
      input[at] = r * scale - 1; input[area + at] = g * scale - 1; input[2 * area + at] = b * scale - 1;
      const fromTop = h > 1 ? y / (h - 1) * 2 - 1 : 0, fromLeft = w > 1 ? x / (w - 1) * 2 - 1 : 0;
      input[3 * area + at] = fromTop;
      input[4 * area + at] = Math.max(Math.abs(fromTop), Math.abs(fromLeft)) * 2 - 1;
    }
  }
  return { input, width: w, height: h };
}

// A 3 x 3 convolution with one pixel of zeros around the picture, then a ramp. With `alone`
// every channel is filtered on its own.
function convolve(from, channels, width, height, layer, stride, alone) {
  const w = Math.floor((width - 1) / stride) + 1, h = Math.floor((height - 1) / stride) + 1;
  const { outputs, values, offsets } = layer, area = width * height, size = w * h;
  const to = new Float32Array(outputs * size);
  for (let o = 0; o < outputs; o++) {
    const sums = to.subarray(o * size, (o + 1) * size);
    for (let c = alone ? o : 0; c < (alone ? o + 1 : channels); c++) {
      const base = c * area, kernel = (alone ? o : o * channels + c) * 9;
      for (let ky = 0; ky < 3; ky++) for (let kx = 0; kx < 3; kx++) {
        const weight = values[kernel + ky * 3 + kx];
        if (weight === 0) continue;
        // Pixels outside the picture are zeros: leave them out.
        const first = kx === 0 ? 1 : 0, last = Math.min(w - 1, Math.floor((width - kx) / stride));
        for (let y = 0; y < h; y++) {
          const row = y * stride + ky - 1;
          if (row < 0 || row >= height) continue;
          const at = base + row * width + kx - 1;
          for (let x = first; x <= last; x++) sums[y * w + x] += weight * from[at + x * stride];
        }
      }
    }
    const offset = offsets[o];
    for (let i = 0; i < size; i++) { const v = sums[i] + offset; sums[i] = v > 0 ? v : 0; }
  }
  return { planes: to, channels: outputs, width: w, height: h };
}

// Every pixel's channels mixed into new ones, then a ramp.
function mix(from, channels, width, height, layer) {
  const { outputs, values, offsets } = layer, size = width * height;
  const to = new Float32Array(outputs * size);
  for (let o = 0; o < outputs; o++) {
    const sums = to.subarray(o * size, (o + 1) * size);
    for (let c = 0; c < channels; c++) {
      const weight = values[o * channels + c], base = c * size;
      for (let i = 0; i < size; i++) sums[i] += weight * from[base + i];
    }
    const offset = offsets[o];
    for (let i = 0; i < size; i++) { const v = sums[i] + offset; sums[i] = v > 0 ? v : 0; }
  }
  return to;
}

const normalised = (raw) => {
  const most = Math.max(...raw), total = Math.log(raw.reduce((sum, v) => sum + Math.exp(v - most), 0)) + most;
  return Array.from(raw, (v) => v - total);
};

// Log-likelihoods of FILM_KINDS (natural logarithms, they sum to 1 as probabilities). The
// views are of one scan, so what they say is averaged, not added up.
export function filmTypeOdds(source) {
  const views = VIEWS.map((share) => lookAt(filmTypeInput(source, share)));
  return normalised(FILM_KINDS.map((_, k) => views.reduce((sum, view) => sum + view[k], 0) / views.length));
}

export function lookAt(small) {
  layers ??= loadLayers();
  const { strides } = FILM_TYPE_MODEL;
  const { width, height } = small;
  let step = convolve(small.input, 5, width, height, layers[0], 2, false);
  for (let i = 0; i < strides.length; i++) {
    step = convolve(step.planes, step.channels, step.width, step.height, layers[1 + i * 2], strides[i], true);
    const mixing = layers[2 + i * 2];
    step = { ...step, planes: mix(step.planes, step.channels, step.width, step.height, mixing), channels: mixing.outputs };
  }
  const size = step.width * step.height, features = new Float32Array(step.channels * 2);
  for (let c = 0; c < step.channels; c++) {
    let sum = 0, peak = -Infinity;
    for (let i = c * size, end = i + size; i < end; i++) { const v = step.planes[i]; sum += v; if (v > peak) peak = v; }
    features[c] = sum / size; features[step.channels + c] = peak;
  }
  const [toHidden, toKinds] = layers.slice(-2);
  const dense = (input, layer) => Float64Array.from({ length: layer.outputs }, (_, o) => {
    let sum = layer.offsets[o];
    for (let i = 0; i < layer.inputs; i++) sum += layer.values[o * layer.inputs + i] * input[i];
    return sum;
  });
  const hidden = dense(features, toHidden).map((v) => Math.max(0, v));
  return normalised(dense(hidden, toKinds));
}
