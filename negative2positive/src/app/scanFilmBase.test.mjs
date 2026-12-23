import assert from 'node:assert/strict';
import { scanFilmBase } from './scanFilmBase.js';
import { sanitizeFilmBaseForSettings } from '../analysis/filmBaseDetection.js';
import { pinRawColour, RAW_COLOUR_CAMERA } from '../codecs/rawColour.js';

const base = { r: 210, g: 140, b: 90, r16: 54000, g16: 36000, b16: 23000, method: 'manual' };
const camera = { name: 'a.dng', size: 10 }, developed = { name: 'b.tif', size: 10 };
pinRawColour(camera, RAW_COLOUR_CAMERA);
const tagged = scanFilmBase(base, camera);
assert.equal(tagged.primaries, 'camera');
assert.equal(base.primaries, undefined, 'the measured base is not written to');
assert.equal(scanFilmBase(base, developed), base);
assert.equal(scanFilmBase(null, camera), null);
assert.equal(scanFilmBase(base, null), base);
// It travels with the recipe.
assert.equal(sanitizeFilmBaseForSettings(JSON.parse(JSON.stringify(tagged))).primaries, 'camera');
assert.equal(sanitizeFilmBaseForSettings({ ...tagged, primaries: 'other' }).primaries, undefined);
console.log('scanFilmBase: a base says which primaries it was measured in');
