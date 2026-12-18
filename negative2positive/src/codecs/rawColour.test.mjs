// Standalone Node test for rawColour.js - run with:
// node negative2positive/src/codecs/rawColour.test.mjs
import assert from 'node:assert/strict';
import {
  starvedShare, settleRawColour, rawColourOf, rawColourRecord, pinRawColour, forgetRawColours, setRawColourPeers, probeRawColour,
  RAW_COLOUR_CAMERA, RAW_COLOUR_SRGB, RAW_COLOUR_SCANNER, STARVED_SHARE_MIN
} from './rawColour.js';
import { librawDecodeSettings } from './rawFileLoader.js';
import { nativeDecodeOptions } from './nativeRawDecoder.js';
import { buildRollProject } from '../app/rollProject.js';

const image = (pixels) => Uint8ClampedArray.from(pixels.flatMap(([r, g, b, n]) => Array.from({ length: n }, () => [r, g, b, 255]).flat()));
const file = (name, size = 1000) => ({ name, size, slice: () => ({}) });

// ---- the preview's signature ------------------------------------------------------
// A clipped orange base: red, some green, no blue; the holder is not counted.
assert.ok(starvedShare(image([[92, 34, 0, 800], [6, 5, 4, 1000], [250, 250, 250, 200]])) > 0.75);
// An orange base that kept its blue, a slide, a picture with a red subject.
assert.equal(starvedShare(image([[210, 140, 90, 1000]])), 0);
assert.ok(starvedShare(image([[200, 30, 5, 150], [90, 120, 200, 850]])) < STARVED_SHARE_MIN);
// Blue or green without red is not a film base.
assert.equal(starvedShare(image([[0, 90, 200, 500], [20, 200, 0, 500]])), 0);
// Nothing lit: nothing to say.
assert.equal(starvedShare(image([[5, 5, 5, 2000]])), null);

// ---- the decode settings ----------------------------------------------------------
assert.equal(librawDecodeSettings().outputColor, 1);
assert.equal(librawDecodeSettings({ cameraColour: true }).outputColor, 0);
assert.deepEqual({ ...librawDecodeSettings({ cameraColour: true }), outputColor: 1 }, librawDecodeSettings(), 'only the output colour differs');
assert.ok(nativeDecodeOptions(librawDecodeSettings()), 'sRGB decodes natively');
assert.equal(nativeDecodeOptions(librawDecodeSettings({ cameraColour: true })), null, 'camera colour decodes with libraw-wasm');

// ---- one roll, one decode ---------------------------------------------------------
const shares = new Map();
let probes = 0;
const probe = async (f) => { probes++; return shares.has(f.name) ? shares.get(f.name) : null; };
{
  // A clipped roll with two dense frames: all of it is camera colour.
  forgetRawColours();
  const roll = Array.from({ length: 12 }, (_, i) => file(`l${100 + i}.dng`));
  roll.forEach((f, i) => shares.set(f.name, i === 3 || i === 7 ? 0.05 : 0.9));
  assert.equal(await settleRawColour(roll[3], { probe, peers: roll }), RAW_COLOUR_CAMERA, 'a dense frame goes with its roll');
  assert.ok(roll.every((f) => rawColourOf(f) === RAW_COLOUR_CAMERA));
  const before = probes;
  assert.equal(await settleRawColour(roll[7], { probe, peers: roll }), RAW_COLOUR_CAMERA);
  assert.equal(probes, before, 'decided once');
}
{
  // An ordinary roll: sRGB, and one saturated picture does not change it.
  forgetRawColours(); shares.clear();
  const roll = Array.from({ length: 8 }, (_, i) => file(`n${i}.nef`));
  roll.forEach((f, i) => shares.set(f.name, i === 0 ? 0.6 : 0.01));
  assert.equal(await settleRawColour(roll[0], { probe, peers: roll }), RAW_COLOUR_SRGB);
  assert.equal(await settleRawColour(roll[1], { probe, peers: roll }), RAW_COLOUR_SRGB);
  assert.equal(rawColourOf(roll[5]), null, 'the others decide when they are decoded');
}
{
  // Alone: its own preview decides; without a preview it stays sRGB.
  forgetRawColours(); shares.clear();
  shares.set('one.dng', 0.8);
  assert.equal(await settleRawColour(file('one.dng'), { probe, peers: [] }), RAW_COLOUR_CAMERA);
  assert.equal(await settleRawColour(file('none.dng'), { probe, peers: [] }), RAW_COLOUR_SRGB);
  // Not LibRaw's file: never probed.
  const count = probes;
  assert.equal(await settleRawColour(file('scan.tif'), { probe, peers: [] }), RAW_COLOUR_SRGB);
  assert.equal(await settleRawColour(file('photo.jpg'), { probe, peers: [] }), RAW_COLOUR_SRGB);
  assert.equal(probes, count);
}
{
  // A project's record wins over the preview, both ways, and a photo added
  // to a decided roll follows it.
  forgetRawColours(); shares.clear();
  const roll = Array.from({ length: 6 }, (_, i) => file(`p${i}.dng`));
  roll.forEach((f) => shares.set(f.name, 0.9));
  for (const f of roll.slice(0, 5)) pinRawColour(f, RAW_COLOUR_SRGB);
  assert.equal(await settleRawColour(roll[0], { probe, peers: roll }), RAW_COLOUR_SRGB, 'a saved recipe keeps its decode');
  assert.equal(await settleRawColour(roll[5], { probe, peers: roll }), RAW_COLOUR_SRGB, 'and a photo added later is decoded as its roll is');
  forgetRawColours();
  for (const f of roll.slice(0, 5)) pinRawColour(f, RAW_COLOUR_CAMERA);
  shares.set('p5.dng', 0.0);
  assert.equal(await settleRawColour(roll[5], { probe, peers: roll }), RAW_COLOUR_CAMERA);
  // Same name and size is the same file.
  assert.equal(rawColourOf(file('P0.DNG')), RAW_COLOUR_CAMERA);
  assert.equal(rawColourOf(file('p0.dng', 999)), null);
}
{
  // Concurrent decodes of one file share one decision; the queue is the default roll.
  forgetRawColours(); shares.clear();
  const roll = Array.from({ length: 4 }, (_, i) => file(`q${i}.dng`));
  roll.forEach((f) => shares.set(f.name, 0.9));
  setRawColourPeers(() => roll);
  const count = probes;
  const [a, b] = await Promise.all([settleRawColour(roll[0], { probe }), settleRawColour(roll[0], { probe })]);
  assert.equal(a, RAW_COLOUR_CAMERA); assert.equal(b, RAW_COLOUR_CAMERA);
  assert.equal(probes - count, 4);
  setRawColourPeers(null);
}

// ---- the probe never throws, and reads the smallest preview -----------------------
{
  const blob = { name: 'x.dng', size: 10, slice: (a, b, type) => ({ a, b, type }) };
  const sliced = [];
  const share = await probeRawColour(blob, {
    locate: async () => ({ previews: [{ offset: 500, length: 9000, width: 6000, height: 4000 }, { offset: 100, length: 200, width: 320, height: 214 }] }),
    decode: async (part) => { sliced.push(part); return image([[92, 34, 0, 900], [250, 250, 250, 100]]); }
  });
  assert.ok(share > 0.85);
  assert.deepEqual(sliced, [{ a: 100, b: 300, type: 'image/jpeg' }], 'the small preview only');
  assert.equal(await probeRawColour(blob, { locate: async () => null }), null);
  assert.equal(await probeRawColour(blob, { locate: async () => { throw new Error('bad'); } }), null);
  assert.equal(await probeRawColour(null), null);
}

// ---- the project keeps it ---------------------------------------------------------
{
  const project = buildRollProject({ files: [{ name: 'a.dng', size: 1, rawColour: 'camera' }, { name: 'b.dng', size: 1 }, { name: 'c.dng', size: 1, rawColour: 'other' }] });
  assert.equal(project.files[0].rawColour, 'camera');
  assert.equal('rawColour' in project.files[1], false);
  assert.equal('rawColour' in project.files[2], false);
}

{
  forgetRawColours();
  const file = { name: 'silver.dng', size: 4096 };
  const opts = { scannerNegative: true, probe: () => assert.fail('explicit scanner scan should not vote from a JPEG') };
  assert.equal(await settleRawColour(file, opts), RAW_COLOUR_SCANNER);
  assert.equal(rawColourOf(file), RAW_COLOUR_SCANNER);
  const project = buildRollProject({ files: [{ ...file, rawColour: rawColourOf(file) }] });
  assert.equal(project.files[0].rawColour, 'scanner');
  for (const mode of [undefined, RAW_COLOUR_CAMERA, RAW_COLOUR_SCANNER]) {
    pinRawColour(file, mode);
    assert.equal(await settleRawColour(file, opts), mode || RAW_COLOUR_SRGB);
  }
  const camera = { name: 'orange.nef', size: 2048 };
  assert.equal(await settleRawColour(camera, { peers: [file], probe: () => 1 }), RAW_COLOUR_CAMERA);
  assert.equal(rawColourOf(file), RAW_COLOUR_SCANNER);
  forgetRawColours();
}

// A roll vote can precede an individual DNG header, even across a project
// save. Real recipes (including old sRGB projects) still have priority.
for (const order of ['unseen', 'camera-first', 'scanner-first']) {
  forgetRawColours();
  const scan = file('scan.DNG'), camera = file('orange.nef'), dense = file('thin.dng');
  const options = { peers: [camera, dense, scan], probe: f => f === scan ? null : .8 };
  const inspect = () => settleRawColour(scan, { ...options, scannerNegative: true });
  if (order === 'scanner-first') assert.equal(await inspect(), RAW_COLOUR_SCANNER);
  if (order !== 'unseen') assert.equal(await settleRawColour(camera, options), RAW_COLOUR_CAMERA);
  const save = f => buildRollProject({ files: [{ name: f.name, size: f.size, ...rawColourRecord(f) }] }).files[0];
  const record = save(scan);
  assert.equal(record.rawColourPending, order === 'scanner-first' ? undefined : true);
  assert.equal(save(camera).rawColourPending, undefined);
  assert.equal(await inspect(), RAW_COLOUR_SCANNER);
  assert.equal(save(scan).rawColourPending, undefined);
  assert.equal(await settleRawColour(dense, options), RAW_COLOUR_CAMERA);
  assert.equal(save(dense).rawColourPending, undefined);
  forgetRawColours();
  pinRawColour(scan, record.rawColour, record.rawColourPending);
  assert.equal(await inspect(), RAW_COLOUR_SCANNER);
  assert.equal(save(scan).rawColour, RAW_COLOUR_SCANNER);
  pinRawColour(scan, RAW_COLOUR_CAMERA);
  assert.equal(await inspect(), RAW_COLOUR_CAMERA);
  pinRawColour(scan);
  assert.equal(await inspect(), RAW_COLOUR_SRGB);
}

console.log('rawColour.test.mjs passed');
