import { analysisPixelBounds } from '../analysis/analysisRegion.js';
import { estimateAutoWhiteBalance } from '../analysis/autoWhiteBalance.js';
import { readSlide } from '../print/slideTones.js';

export function identityPositiveChannels() {
  return ['Red', 'Green', 'Blue'].map(channel => ({
    whitePointOrigin: 0, blackPointOrigin: 65535, meanPoint: 0.5,
    settingName: `ToneCurvePV2012${channel}`,
  }));
}

// Analyse a bounded sample, independently of the output geometry/resolution.
// Positives have no orange mask. Never stretch their channels independently.
export function analyzePositive(image, params = {}) {
  if (params.positiveMode === 'edit') return { gain: 1, wb: [1, 1, 1] };
  const grid = positiveSampleGrid(image.width, image.height, params);
  const peaks = [], sample = [];
  collectPositiveSamples(image, grid, peaks, sample);
  return finishPositiveAnalysis(peaks, sample, params);
}

// The strided sample analyzePositive reads: about 40 000 points of the analysis crop.
export function positiveSampleGrid(width, height, params = {}) {
  const bounds = analysisPixelBounds(width, height, params.analysisRegion, (params.borderBuffer ?? 10) / 100);
  const stride = Math.max(1, Math.ceil(Math.sqrt(bounds.width * bounds.height / 40000)));
  return { bounds, stride };
}

// Appends the grid points of `image` to `peaks` and `sample`, in frame order.
// `image` may be a row band whose first row is frame row `rowOffset` (#256): a
// frame's bands, in order, append exactly the points and the order of the frame.
export function collectPositiveSamples(image, grid, peaks, sample, rowOffset = 0) {
  const { data, width } = image;
  const { bounds, stride } = grid;
  const rowEnd = rowOffset + image.height;
  let y = bounds.top;
  if (y < rowOffset) y += Math.ceil((rowOffset - y) / stride) * stride;
  for (; y < bounds.top + bounds.height && y < rowEnd; y += stride) {
    for (let x = bounds.left; x < bounds.left + bounds.width; x += stride) {
      const i = ((y - rowOffset) * width + x) * 4;
      if (!data[i + 3]) continue;
      peaks.push(Math.max(data[i], data[i + 1], data[i + 2]) / 65535);
      sample.push(data[i] >>> 8, data[i + 1] >>> 8, data[i + 2] >>> 8, 255);
    }
  }
}

// The positive gain and white balance from the collected points. A monochrome
// positive (params.monochrome: its channels were mixed to grey) has no colour
// to balance. Photos on the print model are read by slideTones.js (params.slide), which
// leaves alone what looks finished; the rest of this function is the reading of the models
// before it, which photos edited with them keep.
export function finishPositiveAnalysis(peaks, sample, params = {}) {
  if (params?.slide) return readSlide(sample, params);
  if (peaks.length < 64) return { gain: 1, wb: [1, 1, 1] };
  peaks.sort((a, b) => a - b);
  const p95 = peaks[Math.floor((peaks.length - 1) * .95)];
  // Bounded lift with a shoulder; 0 and 1 stay fixed, all intermediate values
  // remain ordered. A bright tail is retained rather than percentile-clipped.
  const gain = p95 > .02 ? Math.max(1, Math.min(3, .85 * (1 - p95) / (.15 * p95))) : 1;
  const estimate = estimateAutoWhiteBalance({ width: peaks.length, height: 1, data: Uint8ClampedArray.from(sample) });
  // Only strong neutral evidence can alter slide colours. Attenuation avoids
  // clipping channels; the common tone mapping subsequently restores brightness.
  const wb = !params?.monochrome && estimate.confidence === 'high' ? [estimate.wbR, estimate.wbG, estimate.wbB] : [1, 1, 1];
  const ceiling = Math.max(...wb);
  return { gain, wb: wb.map(value => value / ceiling) };
}

export function applyPositiveAnalysis(image, analysis) {
  if (!analysis || (analysis.gain === 1 && analysis.wb.every(value => value === 1))) return;
  const { data } = image;
  const { gain, wb } = analysis;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    const r = data[i] * wb[0], g = data[i + 1] * wb[1], b = data[i + 2] * wb[2];
    const peak = Math.max(r, g, b) / 65535;
    const scale = gain / (1 + (gain - 1) * peak);
    data[i] = Math.round(r * scale);
    data[i + 1] = Math.round(g * scale);
    data[i + 2] = Math.round(b * scale);
  }
}
