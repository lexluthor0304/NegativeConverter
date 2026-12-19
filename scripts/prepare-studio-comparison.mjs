// Convert the verified common PNG crops of the local blind set to RGB TIFF16
// without resampling, then verify every channel before handing them to another app.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { loadPngFile } from '../negative2positive/src/codecs/pngFileLoader.js';
import { decodeTiffBuffer } from '../negative2positive/src/codecs/tiffFileLoader.js';
import { encodeTiffBlob } from '../negative2positive/src/codecs/imageEncoders.js';
import { SRGB_PROFILE } from '../negative2positive/src/silvercore/color/profiles.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const root = resolve(import.meta.dirname, '../negative2positive/blind/generated');
const dest = resolve(process.argv[2] || 'output/v3/comparison');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const set = JSON.parse(await readFile(resolve(root, 'set.json'))).filter(x => x.type === 'software');
assert.equal(set.length, 4);
await mkdir(resolve(dest, 'input'), { recursive: true });
const manifest = [];
for (const item of set) {
  assert.match(item.inputFile, /^[0-9a-f]{20}\.png$/);
  const bytes = await readFile(resolve(root, item.inputFile));
  assert.equal(hash(bytes), item.input);
  const scan = loadPngFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  assert.deepEqual(scan.__iccProfile, SRGB_PROFILE);
  const { data, width, height } = scan.__image16;
  const buffer = await encodeTiffBlob(data, width, height, 16, null, { colorSpace: 'srgb' }).arrayBuffer();
  const decoded = decodeTiffBuffer(buffer);
  assert.deepEqual(decoded.__iccProfile, SRGB_PROFILE);
  assert.equal(decoded.width, width);
  assert.equal(decoded.height, height);
  assert.ok(decoded.__image16.data.every((v, i) => v === data[i]));
  const name = 'frame-0' + (manifest.length + 1) + '.tif';
  await writeFile(resolve(dest, 'input', name), new Uint8Array(buffer), { flag: 'wx' });
  manifest.push({ name, source: item.id, input: item.input, sha256: hash(new Uint8Array(buffer)), width, height, credit: item.credit });
  console.log(name, width, height, item.input);
}
await writeFile(resolve(dest, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
