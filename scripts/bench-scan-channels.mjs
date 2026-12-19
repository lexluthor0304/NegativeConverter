// Compare the same encoded scan using both import policies. These wedges
// model transmission in the scanner's channels, not a rendered positive.
// Also report pre-rendered controls, for which normal ICC is appropriate.
import { P3_PROFILE, ADOBE_PROFILE } from '../negative2positive/src/silvercore/color/profiles.js';
import { normalizeScanColor, convertOutput16 } from '../negative2positive/src/silvercore/color/iccTransform.js';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { wedge, stocks } from '../negative2positive/test-fixtures/densityWedge.mjs';
import { measure, scenes } from '../negative2positive/test-fixtures/neutralAxisChart.mjs';
import { srgbToLinear } from '../negative2positive/src/silvercore/color/transfer.js';
globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};

// Compare against a trusted checkout with the same input and ICC transform.
const reference = process.argv.find(arg => arg.startsWith('--engine='));
const root = reference ? resolve(reference.slice(9)) : resolve(import.meta.dirname, '..');
const load = file => import(pathToFileURL(resolve(root, 'negative2positive/src', file)));
const { autoDetectFilmBase } = await load('analysis/filmBaseDetection.js');
const { detectFilmType } = await load('analysis/filmTypeDetection.js');
const { convertColorWithSilverCore } = await load('pipeline/silverAdapter.js');
const validation = process.argv.includes('--validation');
// Freeze a separate, harder set with a rotated subject, reduced exposure,
// higher noise and unequal stray-light floors. Undo rotation only to score.
const stress = process.argv.includes('--stress');
function rotate(data) {
  return data.map((_, i) => data[data.length - 4 - (i & ~3) + i % 4]);
}
const masks = stress ? [
  [56800, 29000, 8600], [53200, 32000, 15700], [42000, 24400, 10200],
  [58500, 35800, 19100], [48900, 35100, 22800], [47000, 24300, 8150],
] : validation ? [
  [55500, 29300, 12600], [49600, 27100, 9700], [61500, 34800, 18000],
  [52000, 32800, 14200], [53600, 38700, 25900],
] : [[59000, 30800, 10500], [59000, 32000, 16300], [52700, 36200, 23500]];
const cases = [];
for (const space of ['display-p3', 'adobe-rgb']) {
  const profile = space === 'display-p3' ? P3_PROFILE : ADOBE_PROFILE;
  for (const [r16, g16, b16] of masks) for (const stock of stocks) for (const scene of Object.keys(scenes)) {
    const { width, height, data: raw } = wedge(scene, stock, {
      mask: { r16, g16, b16 }, seed: b16, width: 192, height: 192,
      ...(validation ? { width: 268, height: 215, seed: g16, low: 0.095, high: 0.76,
        noise: 83, strength: 0.84 } : {}),
      ...(stress ? { width: 172, height: 231, seed: r16, low: 0.082, high: 0.67,
        noise: 119, strength: 1.12 } : {}),
    });
    const floor = [340, 210, 125, 0];
    const data = stress ? rotate(raw).map((v, i) => Math.min(65535, v + floor[i % 4])) : raw;
    for (const kind of ['scanner', 'rendered']) {
      // P3 and sRGB use the same transfer. An Adobe-compatible scan uses gamma 563/256.
      const input = kind === 'rendered' ? await convertOutput16(data, space)
        : space === 'display-p3' ? data
        : data.map((v, i) => i % 4 === 3 ? v : Math.round(65535 * srgbToLinear(v / 65535) ** (256 / 563)));
      for (const protect of [false, true]) {
        const image = new ImageData(new Uint8ClampedArray(input.length), width, height);
        image.__image16 = { data: input.slice(), width, height };
        image.__iccProfile = profile;
        await normalizeScanColor(image, null, protect);
        let lost = 0;
        for (let i = 2; i < input.length; i += 4) if (input[i] > 0 && !image.__image16.data[i]) lost++;
        const detection = detectFilmType(image);
        const filmBase = autoDetectFilmBase(image, 10, { detection });
        const result = await convertColorWithSilverCore(image, {
          filmType: 'color', colorModel: 'neutral-axis', borderBuffer: 10, filmBase,
        }, { forceFullProcess: true });
        const { mean, p95, rgb, clippedPercent } = measure(stress
          ? { width, height, data: rotate(result.__image16.data) } : result.__image16);
        const [r, g, b] = rgb;
        const hue = { blue: b > Math.max(r, g) + 10, green: g > Math.max(r, b) + 10,
          amber: r > g + 10 && g > b + 10, neutral: Math.max(...rgb) - Math.min(...rgb) < 5 }[scene];
        cases.push({ space, kind, stock, scene, mask: [r16, g16, b16], protect, hue, clippedPercent,
          blueLostPct: 100 * lost / (width * height), mean, p95, rgb, detected: detection.filmType });
      }
    }
  }
}
if (process.argv.includes('--json')) console.log(JSON.stringify(cases, null, 2));
else {
  const summary = [];
  for (const kind of ['scanner', 'rendered']) for (const protect of [false, true]) {
    const rows = cases.filter(x => x.protect === protect && x.kind === kind);
    const mean = k => +(rows.reduce((sum, r) => sum + r[k], 0) / rows.length).toFixed(3);
    summary.push({ kind, protect, n: rows.length, blueLostPct: mean('blueLostPct'),
      greyMean: mean('mean'), greyMeanP95: mean('p95'), hue: rows.filter(r => r.hue).length, clippedPct: mean('clippedPercent'), detected: rows.filter(r => r.detected === 'color').length });
  }
  console.table(summary);
}
