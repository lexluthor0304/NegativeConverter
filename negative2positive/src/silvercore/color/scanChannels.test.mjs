import assert from 'node:assert/strict';
import * as pako from 'pako';
import { normalizeScanColor } from './iccTransform.js';
import { P3_PROFILE, ADOBE_PROFILE, SRGB_PROFILE } from './profiles.js';
import { attachMetadataToBlob } from '../../app/exportMetadata.js';
import { encodePng16Blob, encodeTiffBlob } from '../../codecs/imageEncoders.js';
import { loadPngImageData, loadRawImageData } from '../../codecs/imageFileLoaders.js';
import { setScanChannels, scanChannelsOf, pinRawColour, rawColourRecord } from '../../codecs/rawColour.js';
import { buildRollProject, serializeRollProject, parseRollProject } from '../../app/rollProject.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const source = new Uint16Array([60000, 30000, 3000, 65535, 60000, 30000, 6000, 65535, 60000, 30000, 9000, 65535]);
const blue = image => [...image.__image16.data].filter((_, i) => i % 4 === 2);
const png = await attachMetadataToBlob(encodePng16Blob(source, 3, 1, pako), 'png', { xmp: '<x/>' }, 'display-p3');
const tiff = encodeTiffBlob(source, 3, 1, 16, null, { colorSpace: 'display-p3' });
const file = { name: 'test.TIFF', size: tiff.size };
const decode = async f => loadRawImageData(await tiff.arrayBuffer(), f.name, { sourceBlob: f });
assert.deepEqual(blue(await decode(file)), [0, 0, 0]);
setScanChannels(file, true);
assert.deepEqual(blue(await decode(file)), [3000, 6000, 9000]);
assert.deepEqual(blue(await decode({ ...file })), [0, 0, 0], 'file identity beats a name/size collision');
assert.deepEqual(blue(await loadPngImageData(await png.arrayBuffer())), [0, 0, 0]);
const preserved = await loadPngImageData(await png.arrayBuffer(), { scanChannels: true });
assert.deepEqual(preserved.__image16.data, source);
assert.equal(preserved.__scannerNegative, true);
assert.equal((await decode(file)).__scannerNegative, true);
assert.equal((await decode({ ...file })).__scannerNegative, undefined);
const untagged = { __image16: { data: source.slice() } };
await normalizeScanColor(untagged, null, true);
assert.equal(untagged.__scannerNegative, undefined);
const eight = { data: new Uint8ClampedArray([230, 110, 72, 255]), __iccProfile: P3_PROFILE };
await normalizeScanColor(eight, null, true);
assert.equal(eight.__scannerNegative, undefined);
assert.ok(preserved.data.every((v, i) => v === source[i] >>> 8));
const project = buildRollProject({ files: [{ ...file, ...rawColourRecord(file) }] });
const saved = parseRollProject(serializeRollProject(project)).files[0];
assert.equal(saved.scanChannels, true);
pinRawColour(file, 'srgb');
assert.equal(scanChannelsOf(file), false, 'old projects default to colourimetric decoding');
pinRawColour(file, saved.rawColour, false, saved.scanChannels);
assert.equal(scanChannelsOf(file), true);
const camera = { name: 'test.dng', size: file.size };
setScanChannels(camera, true);
assert.equal(scanChannelsOf(camera), false);
for (const profile of [SRGB_PROFILE, P3_PROFILE, ADOBE_PROFILE]) {
  const data = new Uint16Array(65536 * 4);
  for (let i = 0; i <= 65535; i++) data.set([i, i, i, 65535 - i], i * 4);
  const scan = { __iccProfile: profile, __image16: { data }, data: new Uint8ClampedArray(data.length) };
  await normalizeScanColor(scan, null, true);
  for (let i = 0; i <= 65535; i++) {
    const v = data[4 * i];
    assert.equal(data[4 * i + 3], 65535 - i);
    assert.ok(!i || v >= data[4 * i - 4], 'monotone across all four blocks');
    assert.equal(v, data[4 * i + 1]);
    assert.equal(v, data[4 * i + 2]);
    if (profile === P3_PROFILE) assert.ok(Math.abs(v - i) <= 3, 'P3 transfer round trip');
  }
}
console.log('Scan import, ICC curves, channel separation, alpha and project replay passed');
