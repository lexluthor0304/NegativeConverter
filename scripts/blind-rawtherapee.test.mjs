import assert from 'node:assert/strict';
import { checkFilmProfile, commonWindow, verifyReversal } from './blind-rawtherapee.mjs';

checkFilmProfile('[Film Negative]\r\nEnabled=true\r\n[Crop]\r\nEnabled=false');
assert.throws(() => checkFilmProfile('[Film Negative]\nEnabled=false\n[Crop]\nEnabled=true'));
assert.throws(() => checkFilmProfile('[Crop]\nEnabled=true'));
const width = 19, height = 12;
const data = Uint16Array.from({ length: width * height * 4 }, (_, i) => i * 67);
const view = commonWindow({ data, width, height });
assert.deepEqual([view.width, view.height], [13, 8]);
for (let y = 0; y < view.height; ++y) {
  const start = 4 * (width * (y + 2) + 3);
  assert.deepEqual(view.data.subarray(y * 52, y * 52 + 52), data.subarray(start, start + 52));
}
assert.notEqual(data.buffer, view.data.buffer);
verifyReversal(view.data, view.data.map(n => 65535 - n));
assert.throws(() => verifyReversal(view.data, view.data));
assert.throws(() => verifyReversal(view.data, view.data.map(() => 128)));
console.log('Offline software comparison: common crop, active profile and reversal checks passed');
