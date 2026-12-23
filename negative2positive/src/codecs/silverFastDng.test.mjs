import assert from 'node:assert/strict';
import { encodeLinearDngBlob } from './linearDng.js';
import { isSilverFastNegativeDng } from './silverFastDng.js';
import { computeFilmStats } from './rawPostDecode.js';
import { detectFilmType, detectedImportSettings, readFilm } from '../analysis/filmTypeDetection.js';
import { cachedDetectFilmType, carryFilmStats, forgetFilmStats, primeFilmStats } from '../analysis/filmStatsCache.js';

const linear = { width: 96, height: 64, data: new Uint16Array(96 * 64 * 3) };
const field = (name, value) => '&lt;General_' + name + '&gt;' + value + '%20&lt;/General_' + name + '&gt;';
const negative = field('NegativeMode', 'TRUE');
const frame = negative + field('ColorMode', 3) + field('KodachromeMode', 'FALSE') + negative;
const packet = '<rdf:Description xmlns:Silverfast="LSI/" Silverfast:Company="LaserSoft Imaging" ' +
  'Silverfast:OriginalScanFrame="' + frame + '" Silverfast:ScanFrames="' + frame + '"/>';
const make = (xmp = packet, software = 'SilverFast 8.8.0') =>
  encodeLinearDngBlob(linear, { software, metadata: { xmp } }).arrayBuffer();

const dng = await make();
assert.equal(isSilverFastNegativeDng(dng), true);
assert.equal(isSilverFastNegativeDng(await make(packet.replaceAll('%20', ' '))), true);
for (const other of [
  packet.replace('OriginalScanFrame', 'History'),
  packet.replace('LaserSoft Imaging', 'Other'),
  packet.replace('LSI/', 'Other'),
  packet.replace('TRUE', 'FALSE'),
  packet.replaceAll('TRUE', 'FALSE'),
  packet.replace('FALSE', 'TRUE'),
  packet.replace(field('ColorMode', 3), field('ColorMode', 1)),
  packet.replace(field('ColorMode', 3), ''),
  packet.replace('&lt;/General_NegativeMode&gt;', ''),
  packet.slice(0, 130),
  packet + packet,
  packet + ' '.repeat(512 * 1024)
]) assert.equal(isSilverFastNegativeDng(await make(other)), false);
assert.equal(isSilverFastNegativeDng(await make(packet, 'Photo editor')), false);

function entry(buffer, tag) {
  const v = new DataView(buffer);
  const dir = v.getUint32(4, true);
  for (let i = 0; i < v.getUint16(dir, true); i++) {
    const at = dir + 2 + 12 * i;
    if (v.getUint16(at, true) === tag) return at;
  }
  throw new Error('Missing test tag ' + tag);
}
for (const change of [
  (v, b) => v.setUint16(entry(b, 262) + 8, 2, true), // rendered RGB
  (v, b) => v.setUint16(entry(b, 262) + 8, 32803, true), // mosaic
  (v, b) => v.setUint16(entry(b, 50706), 65000, true),
  (v, b) => v.setUint32(entry(b, 700) + 8, 0xffffffff, true),
  (v, b) => v.setUint32(entry(b, 305) + 4, 0xffffffff, true),
  v => v.setUint32(4, 0xffffffff, true),
  v => v.setUint16(8, 0xffff, true)
]) {
  const b = dng.slice(0);
  change(new DataView(b), b);
  assert.equal(isSilverFastNegativeDng(b), false);
}
for (const length of [0, 2, 9, 16, 128, 600]) assert.equal(isSilverFastNegativeDng(dng.slice(0, length)), false);

// Also exercise a big-endian scanner whose thumbnail precedes the raw sub-IFD.
const be = new ArrayBuffer(4096);
const v = new DataView(be);
v.setUint16(0, 0x4d4d);
v.setUint16(2, 42);
v.setUint32(4, 8);
function directory(at, tags) {
  v.setUint16(at, tags.length);
  let p = at + 2;
  for (const [tag, type, count, value] of tags) {
    v.setUint16(p, tag);
    v.setUint16(p + 2, type);
    v.setUint32(p + 4, count);
    if (type === 3) v.setUint16(p + 8, value);
    else v.setUint32(p + 8, value);
    p += 12;
  }
}
directory(8, [[256,3,1,256], [257,3,1,172], [262,3,1,2], [305,2,15,512], [330,4,1,256],
  [700,1,packet.length,768], [50706,1,4,0x01040000]]);
directory(256, [[256,3,1,10056], [257,3,1,6792], [262,3,1,34892]]);
new Uint8Array(be, 512).set(new TextEncoder().encode('SilverFast 8.8'));
new Uint8Array(be, 768).set(new TextEncoder().encode(packet));
assert.ok(isSilverFastNegativeDng(be));

const { width, height } = linear;
const data = new Uint8ClampedArray(width * height * 4);
for (let i = 0; i < data.length; i += 4) {
  const t = (i / 4) % 110;
  data.set([102 + t, 94 + (t * 7) % 120, 162 + (t * 3) % 36, 255], i);
}
const image16 = { width, height, data: Uint16Array.from(data, v => v * 257) };
const image = { width, height, data, __image16: image16 };
assert.equal(readFilm(image).reason, 'noMask');
image.__scannerNegative = true;
const expected = detectFilmType(image);
assert.deepEqual([expected.filmType, expected.reason], ['color', 'scannerNegative']);
// Whatever the picture looks like, the scanner's word counts for negative film.
const unsaid = detectFilmType({ width, height, data, __image16: image16 });
const towardsNegative = ({ evidence }) => evidence[0] - evidence[1];
assert.ok(Math.abs(towardsNegative(expected) - towardsNegative(unsaid) - 4) < .011, 'the scanner software says negative');
assert.deepEqual(cachedDetectFilmType(image), expected);
assert.deepEqual(detectFilmType(image, { filmEdge: { found: true, filmKind: 'positive' } }).filmType, 'positive');
assert.equal(detectedImportSettings(image, { automatic: false, filmType: 'positive' }).filmType, 'positive');
assert.equal(detectedImportSettings(image, { automatic: false, filmType: 'bw' }).filmType, 'bw');
assert.equal(detectFilmType({ width, height, data: data.map(() => 118), __scannerNegative: true }).filmType, 'bw');
const stats = computeFilmStats(image16, data, 10, true);
assert.deepEqual(stats.filmType, expected);
const roll = { width, height, data, __image16: image16 };
primeFilmStats(roll, stats);
const returned = { width, height, data, __image16: image16 };
carryFilmStats(roll, returned);
forgetFilmStats(returned);
assert.deepEqual(cachedDetectFilmType(returned), expected);
console.log('SilverFast: bounded scanner metadata, raw sub-IFD, no-mask fallback, roll and manual choices passed');
