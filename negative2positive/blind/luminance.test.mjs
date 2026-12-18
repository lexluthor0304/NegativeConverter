import assert from 'node:assert/strict';
import { medianY16, matchedScenes, matchedPixels } from './luminance.js';
import { startSession, report, exportCsv } from './session.js';

const max = 65535;
const grey = v => Uint16Array.of(v, v, v, max);
const white = grey(max), mid = grey(32768);
const red = Uint16Array.of(max, 0, 0, max);
assert.equal(medianY16(grey(0)), 0);
assert.equal(medianY16(white), max);
assert.equal(medianY16(red), Math.round(.2126 * max));
assert.ok(Math.abs(medianY16(mid) / max - .21404) < .00003);
assert.equal(medianY16(Uint16Array.of(...white, ...grey(0), ...mid)), medianY16(mid));
assert.equal(medianY16(Uint16Array.of(...white, ...mid)), medianY16(mid));
for (const wrong of [new Uint8Array(4), new Uint16Array(), new Uint16Array(5), new Uint16Array(4)]) {
  assert.throws(() => medianY16(wrong));
}
const bright = { name: 'Bright', medianY: max, sha256: 'a'.repeat(64) };
const dim = { name: 'Dim', medianY: medianY16(mid), sha256: 'b'.repeat(64) };
const scenes = [{ id: '1', type: 'software', entries: [bright, dim] }, { type: 'studio' }];
const saved = structuredClone(scenes);
const matched = matchedScenes(scenes);
assert.equal(matched.length, 1);
const [lowered, same] = matched[0].entries;
assert.equal(lowered.previewGain, dim.medianY / max);
assert.equal(same.previewGain, 1);
assert.deepEqual(matchedPixels(white, lowered), matchedPixels(mid, same));
assert.deepEqual([...matchedPixels(white, lowered)], [128, 128, 128, 255]);
assert.deepEqual([...matchedPixels(red, { medianY: medianY16(red), previewGain: .25 })], [137, 0, 0, 255]);
assert.deepEqual(white, grey(max));
assert.deepEqual(scenes, saved);
for (const value of [undefined, 0, -1, 15.5, max + 1, '42', NaN]) {
  assert.deepEqual(matchedScenes([{ type: 'software', entries: [bright, { medianY: value }] }]), []);
}
for (const previewGain of [undefined, '1', 0, 1.1, -1, Infinity, NaN]) {
  assert.throws(() => matchedPixels(white, { ...bright, previewGain }));
}
assert.throws(() => matchedPixels(mid, lowered));
const session = startSession(matched, () => 0);
assert.equal(session[0].reason, '颜色自然');
session[0].vote = 'tie';
const result = report(session);
assert.equal(result.frames[0].type, 'matched');
assert.equal(result.frames[0].candidates.find(c => c.name === 'Bright').previewGain, lowered.previewGain);
assert.match(exportCsv(result), /"median_y16","preview_gain"/);
assert.ok(exportCsv(result).includes('"' + max + '","' + lowered.previewGain + '"'));
console.log('Matched preview: linear-light exposure, median reference, original pixels and independent report passed');
