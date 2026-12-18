// Independent masks, intensity scales, grain and sample precision. Only the
// generator knows the base. The colour engine receives the automatic estimate.
import { wedge, stocks } from './densityWedge.mjs';
import { base, measure, scenes } from './neutralAxisChart.mjs';

const masks = [
  base,
  { r16: 51000, g16: 34600, b16: 23200 },
  { r16: 61000, g16: 38000, b16: 23000 },
  { r16: 53000, g16: 40000, b16: 27000 },
  { r16: 44000, g16: 30200, b16: 18700 },
];

export async function* evaluateDensity({ convertColorWithSilverCore, autoDetectFilmBase, detectFilmType }) {
  for (const [mask, layers] of masks.entries()) for (const stock of stocks) {
    for (const scene of Object.keys(scenes)) for (const bits of [16, 8]) {
      const plane = wedge(scene, stock, {
        width: 256, height: 240, mask: layers, noise: bits === 8 ? 90 : 29, seed: mask * 23 + 18,
      });
      const image = new ImageData(Uint8ClampedArray.from(plane.data, i => i >>> 8), plane.width, plane.height);
      if (bits === 16) image.__image16 = plane;
      const detection = detectFilmType(image);
      const filmBase = autoDetectFilmBase(image, 10, { detection });
      // Score polarity separately. A reviewer can override it in Studio.
      const settings = { filmType: 'color', colorModel: 'neutral-axis', borderBuffer: 10, filmBase };
      const result = await convertColorWithSilverCore(image, settings, { forceFullProcess: true });
      yield { mask, stock, scene, bits, detection, ...measure(result.__image16) };
    }
  }
}
