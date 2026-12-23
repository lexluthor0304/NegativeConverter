// Standalone Node test: node negative2positive/src/analysis/colourArea.test.mjs
// Where on its scan the colours of a photo are read, and the sample of the pictures of a strip.
import assert from 'node:assert/strict';
import { sampleAnalysisArea } from './analysisRegion.js';
import { colourAreaOf, picturesSampled, sampledArea, showsPictures, uncutArea } from './colourArea.js';

const box = (left, top, right, bottom) => [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
const places = [box(.05, .2, .3, .8), box(.35, .2, .6, .8), box(.65, .2, .9, .8)];
const pictures = places.map((corners) => ({ corners, clear: [210, 140, 90] }));
const asks = (meta) => [sampledArea(meta), picturesSampled(meta)];

assert.deepEqual(asks(null), [null, 1], 'all there is');
assert.deepEqual(asks({ pictures: pictures.slice(0, 1) }), [null, 1], 'one picture is no strip');
assert.deepEqual(asks({ imageArea: places[0], pictures }), [places[0], 1], 'the area a person confirmed comes first');
assert.deepEqual(asks({ analysisArea: places[1] }), [places[1], 1]);
assert.deepEqual(asks({ imageArea: null, pictures }), [places, 3], 'a strip is read in all its pictures');
assert.deepEqual(asks({ analysisArea: box(.04, .18, .91, .82), pictures }), [places, 3], 'its rim cut off, it still is');
assert.deepEqual(asks({ analysisArea: box(.04, .3, .62, .82), pictures }), [box(.04, .3, .62, .82), 1], 'cut through its pictures, it is read as it was cut');
assert.deepEqual(asks({ analysisArea: box(.04, .18, .61, .82), pictures }), [places.slice(0, 2), 2], 'two of them were kept');
assert.deepEqual(asks({ analysisArea: box(.34, .18, .61, .82), pictures }), [places[1], 1], 'or one');
assert.deepEqual(asks({ analysisArea: box(.4, .3, .5, .6), pictures }), [places[1], 1], 'a part of one is printed as that picture');
assert.deepEqual([box(.04, .18, .61, .82), box(.4, .3, .5, .6), box(.2, .3, .5, .6)].map((cut) => showsPictures({ pictures }, cut)), [true, true, false]);
assert.equal(showsPictures({}, box(.4, .3, .5, .6)), false, 'a photo that is no strip has its picture looked for');
assert.deepEqual(asks(uncutArea({ appliedMode: 'manual', analysisArea: box(.34, .18, .61, .82), pictures })), [places, 3], 'the whole strip again');
assert.deepEqual(uncutArea({ appliedMode: 'crop', imageArea: places[0], analysisArea: places[1] }), { appliedMode: 'none', imageArea: places[0], analysisArea: places[1] }, 'another photo knows its picture still');

const source = { width: 1000, height: 400 };
assert.deepEqual(colourAreaOf({ pictures }, source), { imageArea: null, pictures });
assert.ok(colourAreaOf({ angle: 0, cropRegion: { left: 100, top: 40, width: 500, height: 300 }, rotatedWidth: 1000, rotatedHeight: 400 }, source).imageArea);

// The sample holds the pictures one under another, each one's own pixels, all of one size.
{
  const plane = { ...source, data: new Uint16Array(1000 * 400 * 4) };
  for (let y = 0; y < 400; y++) for (let x = 0; x < 1000; x++) {
    const picture = places.findIndex(([a, , c]) => x >= a.x * 1000 && x < c.x * 1000 && y >= 80 && y < 320);
    plane.data.set(picture < 0 ? [65535, 0, 0, 65535] : [1000 * (picture + 1) + x % 7, y, x, 65535], (y * 1000 + x) * 4);
  }
  const scan = { ...source, data: Uint8ClampedArray.from(plane.data, (v) => v >>> 8), __image16: plane };
  const sample = sampleAnalysisArea(scan, places);
  assert.deepEqual([sample.width, sample.height], [250, 720]);
  for (let i = 0; i < 3; i++) {
    const one = sampleAnalysisArea(scan, places[i]);
    assert.deepEqual([one.width, one.height], [250, 240]);
    assert.deepEqual(sample.data.subarray(i * 250 * 240 * 4, (i + 1) * 250 * 240 * 4), one.data, `picture ${i + 1}`);
  }
  // A small one keeps enough of every picture to be measured, and a large one stays near its limit.
  const least = sampleAnalysisArea(scan, places, 16384), most = sampleAnalysisArea(scan, places, 60000);
  assert.ok(least.width * least.height / 3 > 16000 && least.width * least.height / 3 <= 16384, `${least.width} x ${least.height}`);
  assert.ok(most.width * most.height <= 60000 && most.width * most.height > 58000, `${most.width} x ${most.height}`);
  assert.equal(least.height % 3, 0);
  assert.equal(sampleAnalysisArea(scan, [places[0], null]), null);
  assert.equal(sampleAnalysisArea(scan, []), null);
}
console.log('colourArea: where colours are read on a photo, on a strip and on a cut strip, and the sample of its pictures');
