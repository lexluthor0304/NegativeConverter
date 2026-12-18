import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as pako from 'pako';
import { transformRgba, convertOutput16, normalizeScanColor } from './iccTransform.js';
import { outputProfile, P3_PROFILE, ADOBE_PROFILE, SRGB_PROFILE } from './profiles.js';
import { attachMetadataToBlob } from '../../app/exportMetadata.js';
import { encodePng16Blob, encodeTiffBlob } from '../../codecs/imageEncoders.js';
import { loadPngFile } from '../../codecs/pngFileLoader.js';
import { loadPngImageData } from '../../codecs/imageFileLoaders.js';
import { decodeTiffBuffer } from '../../codecs/tiffFileLoader.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const bytes = file => new Uint8Array(readFileSync(new URL('../../../public/color/' + file, import.meta.url)));
assert.deepEqual(P3_PROFILE, bytes('DisplayP3-v4.icc'));
assert.deepEqual(ADOBE_PROFILE, bytes('AdobeCompat-v4.icc'));
assert.equal(outputProfile('unknown').bytes, SRGB_PROFILE);
const source = Uint16Array.from([65535, 0, 0, 3456, 6000, 21000, 34441, 0, 32768, 32768, 32768, 65535]);
const before = source.slice();
for (const [space, red] of [['display-p3', [60128, 13108, 9073]], ['adobe-rgb', [56272, 0, 0]]]) {
  const converted = await convertOutput16(source, space);
  assert.deepEqual(source, before, 'caller retains working RGB');
  assert.deepEqual([...converted.slice(0, 4)], [...red, 3456]);
  assert.equal(converted[7], 0);
  assert.ok(converted[5] % 257, 'low bytes retained');
  const copy = source.slice();
  assert.equal(await convertOutput16(copy, space, { owned: true }), copy);
  assert.deepEqual(copy, converted);
  const wide8 = await convertOutput16(new Uint8ClampedArray([255, 0, 0, 33]), space);
  assert.deepEqual([...wide8], [...red, 33 * 257]);
  const file = new Uint16Array(4 * (16384 + 7));
  for (let i = 0; i < file.length; i++) file[i] = source[i % source.length];
  const blocks = await convertOutput16(file, space);
  assert.ok(blocks.every((v, i) => v === converted[i % source.length]), 'also applies after a WASM block boundary');
  // Studio 16-bit negative planes carry opaque coverage on disk.
  const photo = converted.map((v, i) => i % 4 === 3 ? 65535 : v);
  const png = await attachMetadataToBlob(encodePng16Blob(photo, 3, 1, pako), 'png', { xmp: '<x/>' }, space);
  const tiff = encodeTiffBlob(photo, 3, 1, 16, null, { colorSpace: space });
  const managed = await loadPngImageData(await png.arrayBuffer());
  for (const frame of [loadPngFile(await png.arrayBuffer()), decodeTiffBuffer(await tiff.arrayBuffer())]) {
    assert.deepEqual(frame.__iccProfile, outputProfile(space).bytes);
    assert.deepEqual(frame.__image16.data, photo, 'unmanaged samples match embedded profile');
    await normalizeScanColor(frame);
    assert.equal(frame.__iccProfile, undefined);
    assert.ok(frame.__image16.data.every((v, i) => i % 4 === 3 ? v === 65535 : Math.abs(v - source[i]) <= 68));
    assert.deepEqual(frame.__image16.data, managed.__image16.data, 'identical managed samples');
    assert.ok(frame.data.every((v, i) => v === frame.__image16.data[i] >>> 8), '8-bit mirror refreshed');
  }
}
const untagged = { data: source };
assert.equal(await normalizeScanColor(untagged), untagged);
const tagged = { data: source, __iccProfile: SRGB_PROFILE.slice() };
await normalizeScanColor(tagged);
assert.deepEqual(source, before, 'sRGB import is a byte-exact no-op');
await assert.rejects(transformRgba(source, new Uint8Array(127), SRGB_PROFILE), /length/);
await assert.rejects(transformRgba(source, new Uint8Array(256), SRGB_PROFILE), { code: 'ICC_PROFILE_ERROR' });
await assert.rejects(transformRgba(source, P3_PROFILE, SRGB_PROFILE, { signal: AbortSignal.abort() }), { name: 'AbortError' });
console.log('ICC import and 16-bit output, tagged PNG/TIFF, coverage and block boundaries passed');
