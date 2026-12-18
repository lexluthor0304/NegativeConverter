// Compare final 16-bit planes after the production colour conversion.
import { base, chart, measure, scenes } from '../negative2positive/test-fixtures/neutralAxisChart.mjs';
import { convertColorWithSilverCore } from '../negative2positive/src/pipeline/silverAdapter.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const rows = [];
for (const scene of Object.keys(scenes)) {
  for (const colorModel of ['standard', 'neutral-axis']) {
    const plane = chart(scene);
    const image = new ImageData(Uint8ClampedArray.from(plane.data, v => v >>> 8), plane.width, plane.height);
    image.__image16 = plane;
    const result = await convertColorWithSilverCore(image, { filmBase: base, borderBuffer: 0, colorModel }, { forceFullProcess: true });
    const { mean, p95, clippedPercent, rgb } = measure(result.__image16);
    rows.push({ scene, colorModel, mean: mean.toFixed(3), p95: p95.toFixed(3), clippedPercent: clippedPercent.toFixed(3), rgb: rgb.join(' ') });
  }
}
console.table(rows);
