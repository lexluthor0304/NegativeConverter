// Synthetic transmission wedges with dye crossover. A quarter of each row
// is grey. The three quarters of coloured subject must keep their hue. A
// log-polynomial layer and an independent smooth toe test different shapes.
import { base, scenes } from './neutralAxisChart.mjs';

const response = {
  crossover: d => 0.18 * (d - 0.18) * (d - 0.78),
  toe: d => 0.032 * Math.tanh((d - 0.40) * 5) - 0.012,
  strong: d => -0.32 * (d - 0.26) * (d - 0.74),
};
export const stocks = Object.keys(response);

export function wedge(scene, stock, {
  width = 128, height = 192, seed = 53, mask = base, noise = 23,
  low = 0.13, high = 0.80, strength = 1, greyFrom = 0, greyTo = 1,
} = {}) {
  const data = new Uint16Array(width * height * 4);
  const layers = [mask.r16, mask.g16, mask.b16];
  const random = () => { seed = Math.imul(1664525, seed) + 1013904223 >>> 0; return seed / 4294967296; };
  for (let y = 0; y < height; y++) {
    const k = (y + 0.5) / height;
    const t = low + k * (high - low);
    for (let x = 0; x < width; x++) {
      const rgb = x < width / 4 && k >= greyFrom && k < greyTo ? scenes.neutral : scenes[scene];
      const p = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const d = -Math.log10(t * rgb[c]);
        const shift = response[stock](d) * [1, 0, -0.72][c] * strength;
        const value = layers[c] * 10 ** (-d - shift) + noise * (2 * random() - 1);
        data[p + c] = Math.round(Math.max(0, Math.min(65535, value)));
      }
      data[p + 3] = 65535;
    }
  }
  return { width, height, data };
}
