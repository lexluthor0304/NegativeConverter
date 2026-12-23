// Standalone Node test for textUtils.js - run with:
// node negative2positive/src/app/textUtils.test.mjs
import assert from 'node:assert/strict';
import { interpolateText, splitName, summarizePathForUi } from './textUtils.js';

// interpolateText
assert.equal(interpolateText('Exporting {current} / {total}', { current: 3, total: 9 }), 'Exporting 3 / 9');
assert.equal(interpolateText('{a}{a}', { a: 'x' }), 'xx');
assert.equal(interpolateText('no placeholders', {}), 'no placeholders');
assert.equal(interpolateText('{missing}', {}), '{missing}');
assert.equal(interpolateText(null, { a: 1 }), '');
assert.equal(interpolateText('v={v}', { v: null }), 'v=');
assert.equal(interpolateText('v={v}', { v: 0 }), 'v=0');
// A value is written as it is, whatever it holds.
assert.equal(interpolateText('Opening {name}', { name: '{count} $& {a|b}.dng', count: 3 }), 'Opening {count} $& {a|b}.dng');
// The word for the number before it.
assert.deepEqual([0, 1, 2, '1', '12'].map(count => interpolateText('{count} {photo|photos} added', { count })),
  ['0 photos added', '1 photo added', '2 photos added', '1 photo added', '12 photos added']);
assert.equal(interpolateText('{count} {picture|pictures} cut from {scans} {scan|scans}', { count: 6, scans: 1 }), '6 pictures cut from 1 scan');
assert.equal(interpolateText('{count} {photo is open, with its|photos are open, with their} edits.', { count: 1 }), '1 photo is open, with its edits.');
assert.equal(interpolateText('Exported {success} of {total} {photo|photos} to {folder}.', { success: 1, total: 12, folder: 'Roll 1' }), 'Exported 1 of 12 photos to Roll 1.');

// summarizePathForUi
assert.equal(summarizePathForUi('/Users/lex/Pictures/roll42'), 'roll42');
assert.equal(summarizePathForUi('/Users/lex/Pictures/roll42/'), 'roll42');
assert.equal(summarizePathForUi('C:\\scans\\batch\\'), 'batch');
assert.equal(summarizePathForUi('single'), 'single');
assert.equal(summarizePathForUi(''), '');
assert.equal(summarizePathForUi(null), '');
assert.equal(summarizePathForUi('///'), '');

// splitName
assert.deepEqual(splitName('roll-7-012.tif'), ['roll-7-', '012.tif']);
assert.deepEqual(splitName('a.jpg'), ['', 'a.jpg']);
assert.deepEqual(splitName('2026.12.20 portra roll'), ['2026.12.20 portra r', 'oll'], 'what follows that dot is no extension');
assert.deepEqual(splitName(''), ['', '']);
assert.deepEqual(splitName(null), ['', '']);
assert.deepEqual(splitName('海か\u3099える.jpg'), ['海', 'か\u3099える.jpg'], 'a mark stays on its letter');
assert.deepEqual(splitName('x\u{1F39E}ab.jpg'), ['x', '\u{1F39E}ab.jpg']);

console.log('textUtils tests: all passed');
