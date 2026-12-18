// Optional first argument is a trusted checkout of the previous algorithm.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { evaluateDensity } from '../negative2positive/test-fixtures/densitySuite.mjs';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const summary = [];
for (const [version, dir] of [['baseline', process.argv[2]], ['current', resolve(import.meta.dirname, '..')]]) {
  if (!dir) continue;
  const get = file => import(pathToFileURL(resolve(dir, 'negative2positive/src', file)));
  const analysis = existsSync(resolve(dir, 'negative2positive/src/analysis/filmBaseDetection.js')) ? 'analysis' : 'app';
  const engine = { ...await get('pipeline/silverAdapter.js'), ...await get(analysis + '/filmBaseDetection.js'),
    ...await get(analysis + '/filmTypeDetection.js') };
  const all = [];
  for await (const row of evaluateDensity(engine)) all.push(row);
  for (const bits of [16, 8]) {
    const rows = all.filter(row => row.bits === bits);
    const mean = key => rows.reduce((s, row) => s + row[key], 0) / rows.length;
    summary.push({
      version, bits, cases: rows.length, detectedColor: rows.filter(row => row.detection.filmType === 'color').length,
      lowConfidence: rows.filter(row => row.detection.confidence === 'low').length,
      greyMean: mean('mean').toFixed(3), worstMean: Math.max(...rows.map(row => row.mean)).toFixed(3),
      worstP95: Math.max(...rows.map(row => row.p95)).toFixed(3), clippedPercent: mean('clippedPercent').toFixed(3),
    });
  }
}
console.log('Synthetic wedges. Detection scored separately. Automatic film base, 10% inset and forced colour-negative conversion.');
console.table(summary);
