// Only local, opt-in exports from the two desktop programs. Do not put
// licensed software, activation information or user catalogues in the site.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import * as pako from 'pako';
import { decodeTiffBuffer } from '../negative2positive/src/codecs/tiffFileLoader.js';
import { normalizeScanColor } from '../negative2positive/src/silvercore/color/iccTransform.js';
import { encodePng16BandsSerially } from '../negative2positive/src/codecs/png16Bands.js';
import { attachMetadataToBlob } from '../negative2positive/src/app/exportMetadata.js';
import { medianY16 } from '../negative2positive/blind/luminance.js';
import { verifyReversal } from './blind-rawtherapee.mjs';
globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const root = resolve(import.meta.dirname, '../negative2positive/blind/generated');
const dest = resolve(process.argv[2] || 'output/v3/comparison');
const method = process.argv[3] || 'nlp';
assert.ok(['nlp', 'filmlab'].includes(method));
const app = process.argv[4];
assert.ok(app, 'Supply the application version and settings.');
const hash = data => createHash('sha256').update(data).digest('hex');
const records = JSON.parse(await readFile(resolve(dest, 'manifest.json')));
const prior = JSON.parse(await readFile(resolve(root, 'set.json')));
const scenes = [];
async function read(folder, row) {
  assert.match(row.name, /^frame-0[1-4]\.tif$/);
  const bytes = await readFile(resolve(dest, folder, row.name));
  const image = decodeTiffBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  assert.equal(image.width, row.width);
  assert.equal(image.height, row.height);
  assert.ok(image.__image16 && image.__iccProfile?.length);
  await normalizeScanColor(image);
  return { data: image.__image16.data, digest: hash(bytes) };
}
assert.equal(new Set(records.map(x => x.name)).size, 4);
for (const row of records) {
  const scene = prior.find(x => x.type === 'software' && x.input === row.input);
  assert.ok(scene);
  const source = await read('input', row);
  assert.equal(source.digest, row.sha256);
  const positive = await read(method, row);
  async function entry(name, pixels, sourceSha256) {
    verifyReversal(source.data, pixels);
    const encoded = encodePng16BandsSerially(pixels, row.width, row.height, 3, pako);
    const bytes = Buffer.from(await (await attachMetadataToBlob(encoded, 'png')).arrayBuffer());
    const sha256 = hash(bytes), file = sha256.slice(0, 20) + '.png';
    await writeFile(resolve(root, file), bytes);
    return { name, file, sha256, sourceSha256, medianY: medianY16(pixels) };
  }
  const external = await entry(app, positive.data, positive.digest);
  const entries = [scene.entries[0], external];
  if (process.argv.includes('--float')) {
    const { developComparison } = await import('../negative2positive/src/analysis/floatNegative.js');
    const pixels = developComparison({ width: row.width, height: row.height, data: source.data });
    entries.splice(1, 0, await entry('Negative Converter · Float P3', pixels));
  }
  scenes.push({ ...scene, entries, negativeTiff: source.digest });
  console.log(row.name, entries.map(x => x.medianY));
}
await writeFile(resolve(root, method + '.json'), JSON.stringify(scenes, null, 2));
