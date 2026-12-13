import assert from 'node:assert/strict';
import { refineGate, straightGate, inspectCapture, reviewRoll, sceneOf, scenePatch } from './scanQuality.js';
import { assessScans, fixedMask, readProfile } from './scanWorkflow.js';
import { calibrateLight, trainLook, exportCube } from './stationProfiles.js';
import { plan } from '../../../scripts/agent-plan.mjs';

function plane(pixel, w = 384, h = 256) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = pixel(x, y);
      data.set([v, v, v, 255], 4 * (y * w + x));
    }
  return { data, width: w, height: h };
}
// Four aligned borders in the same colour negative base, including a
// partial border and a full-frame gradient that should never trigger a crop.
const gate = plane(() => 195, 900, 600);
const fill = (x, y, color) => gate.data.set(color, (y * 900 + x) * 4);
for (let y = 0; y < 600; y++)
  for (let x = 0; x < 900; x++) {
    const inside = x >= 27 && x < 873 && y >= 50 && y < 550;
    fill(x, y, inside ? [110, 100, 90, 255] : [220, 190, 120, 255]);
  }
assert.deepEqual(straightGate(gate).cropRegion, { left: 27, top: 50, width: 846, height: 500 });
const contour = {
  angle: 0,
  diagnostics: { method: 'contour' },
  confidence: 0.78,
  confidenceLevel: 'high',
  cropRegion: { left: 14, top: 41, width: 872, height: 518 }
};
assert.deepEqual(refineGate(gate, contour)?.cropRegion, straightGate(gate).cropRegion);
for (const blocked of [
  { angle: 1 },
  { requiresReview: true },
  { confidence: 0.99 },
  { cropRegion: { left: 30, top: 0, width: 850, height: 500 } }
]) {
  assert.equal(refineGate(gate, { ...contour, ...blocked }), null);
}
for (let y = 0; y < 600; y++) for (let x = 0; x < 27; x++) fill(x, y, [110, 100, 90, 255]);
assert.equal(straightGate(gate), null);
assert.equal(straightGate(plane((x) => x / 4, 900, 600)), null);
const uniform = plane(() => 204);
const flat = inspectCapture(uniform);
assert.equal(flat.focus, null);
assert.deepEqual(flat.warnings, []);
const cal = calibrateLight(uniform, 'light');
assert.equal(cal.reference.falloff, 0);
assert.equal(readProfile({ ...cal, kind: 'nc-station-1' }).map.gains[0], 1);
assert.throws(() =>
  calibrateLight(
    plane(() => 255),
    'blown'
  )
);
assert.throws(() => readProfile({ kind: 'nc-station-1', map: {} }));
assert.ok(inspectCapture(plane((x, y) => 120 + 40 * Math.sin(y))).warnings.includes('banding'));
assert.ok(inspectCapture(plane((x) => 100 + 70 * Math.sin(x / 12))).warnings.includes('detail'));
const depth = plane(() => 50);
depth.__image16 = { data: Uint16Array.from(depth.data, (v, i) => (i % 4 === 0 ? 65535 : v * 257)) };
assert.deepEqual(inspectCapture(depth).highlights, [1, 0, 0]);
const frames = Array.from({ length: 5 }, (_, n) => {
  const capture = inspectCapture(
    plane((x, y) => (x === 80 && y === 70 ? 0 : 90 + ((x * 7 + y * 5 + n * 4) % 18))),
    true
  );
  return { capture, number: n + (n < 2 ? 1 : 2), tile: { light: 107 + n * 10, rg: 29 + n * 3, bg: -20 } };
});
const reports = reviewRoll(frames);
assert.equal(reports[0].fixed.length, 1);
assert.ok(reports[2].warnings.includes('gap'));
assert.equal(reports[0].scene, 'warm');
assert.equal(reports[0].patch.coreExposure, 2);
assert.deepEqual(scenePatch({ grayPointSampled: true }, reports[0].patch), { coreExposure: 2 });
assert.equal(sceneOf({ light: 45, rg: 45, bg: 1 }), 'night');
assert.equal(sceneOf({ light: 130, bg: 65, rg: 25 }), 'cool');
assert.equal(reviewRoll([frames[0], frames[0], frames[0]])[1].duplicateOf, 0);
assert.equal(reviewRoll([frames[0], frames[0], frames[0]])[1].fixed.length, 0);
const items = frames.map((frame, i) => ({
  ...frame,
  item: { file: { name: String(i) } },
  prepared: {},
  key: String(i % 2)
}));
const groups = assessScans(items);
assert.equal(groups.get(items[1].item).fixed.length, 0);
assert.equal(groups.get(items[0].item).fixed.length, 1);
assert.ok(!JSON.stringify(groups.get(items[0].item)).includes('signature'));
const mask = new Uint8Array(384 * 256);
mask[100] = 255;
mask[70 * 384 + 80] = 255;
const check = groups.get(items[0].item);
const kept = fixedMask(mask, uniform, check, { baseWidth: 384, baseHeight: 256 });
assert.equal(kept[100], 0);
assert.equal(kept[70 * 384 + 80], 255);
assert.equal(mask[100], 255);
assert.equal(fixedMask(mask, uniform, check, null).some(Boolean), false);
function match(n, shift) {
  const count = 1500;
  const src = Float32Array.from({ length: count * 3 }, (_, i) => 30 + ((i * 31 + i * i * 9 + n * 11) % 170));
  return { input: String(n), inliers: 100, pairs: { count, src, dst: src.map((v) => v + shift) } };
}
const fit = trainLook([match(0, 16), match(1, 16), match(2, 16)], 'lab');
assert.equal(fit.validation.holdout, '2');
assert.ok(fit.validation.deltaAfter < 1);
assert.equal(exportCube(fit.look, 5).trim().split('\n').length, 128);
assert.throws(() => trainLook([match(0, 16), match(1, 16), match(2, -10)], 'bad'), /validation/);
assert.throws(() => trainLook([match(0, 16)], 'short'), /pairs/);
assert.throws(() => plan(['--input', '.', '--output', '/tmp/test', '--masks']), /masks/);
console.log(
  'Capture evidence, scene safeguards, roll isolation, fixed masks, calibration, independent validation and cube passed'
);
