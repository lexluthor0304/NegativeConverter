import assert from 'node:assert/strict';
import { createCropPrints } from './cropPrint.js';
import { picturesSampled } from '../analysis/colourArea.js';

const scan = (width, height, value = 30000) => {
  const data = new Uint16Array(width * height * 4).fill(value);
  return { width, height, data: new Uint8ClampedArray(4), __image16: { width, height, data } };
};
function desk(image = scan(3600, 2400)) {
  const f = {
    state: { currentStep: 3, autoFrame: { lastDiagnostics: null }, cropRegion: { left: 360, top: 240, width: 2880, height: 1920 }, rotationAngle: 0, mirrored: false, coreExposure: 0 },
    image, space: 'base', converted: [], closed: 0, pauses: 0, gate: null,
  };
  f.prints = createCropPrints({
    state: f.state, source: () => (f.image ? { image: f.image, space: f.space } : null),
    buildRouterSettings: (settings, picture) => ({ exposure: settings.coreExposure, crop: settings.cropRegion, turned: settings.rotationAngle, mirrored: settings.mirrored,
      area: settings.autoFrameMeta?.imageArea ?? null, pictures: picturesSampled(settings.autoFrameMeta), size: picture.width, flatField: { big: true } }),
    buildAdjustmentSettings: settings => ({ expiredAnalysis: settings.expiredAnalysis ?? null }),
    analysisSample: () => null,
    convert: async job => { f.converted.push(job); if (f.gate) await f.gate; return { width: job.imageData.width, height: job.imageData.height }; },
    surfaceOf: async picture => ({ ...picture, close: () => { f.closed++; } }),
    keyOf: value => JSON.stringify(value), pause: async () => { f.pauses++; },
  });
  return f;
}

// The whole scan is printed, with the photo's own settings and the picture measured where it is.
{
  const f = desk();
  assert.equal(f.prints.current(), null);
  const print = await f.prints.prepare();
  assert.deepEqual([print.width, print.height], [1800, 1200], 'reduced once for the screen');
  const { settings, imageData, options } = f.converted[0];
  assert.deepEqual([settings.crop, settings.turned, settings.mirrored], [null, 0, false], 'neither cut nor turned: the crop view does that');
  assert.ok(settings.area, 'the light is measured in the picture, not on the holder');
  assert.deepEqual([imageData.data.constructor, imageData.data[0]], [Uint16Array, 30000]);
  assert.equal(options.scratch, true, 'the open photo\'s own conversion is left alone');
  assert.equal(f.prints.current(), print);
  assert.equal(await f.prints.prepare(), print);
  assert.equal(f.converted.length, 1, 'the same settings are printed once');

  // Another setting: only the reduced scan is converted again, and the earlier print is let go.
  f.state.coreExposure = 10;
  assert.equal(f.prints.current(), null);
  const next = await f.prints.prepare();
  assert.notEqual(next, print);
  assert.deepEqual([f.converted.length, f.converted[1].imageData, f.closed], [2, imageData, 1]);
}

// A strip that is cut keeps the light of its pictures, not that of the film between them.
{
  const f = desk(), picture = left => ({ corners: [{ x: left, y: .1 }, { x: left + .3, y: .1 }, { x: left + .3, y: .9 }, { x: left, y: .9 }], clear: null });
  f.state.autoFrame.lastDiagnostics = { imageArea: null, pictures: [picture(.1), picture(.5)] };
  await f.prints.prepare();
  assert.deepEqual([f.converted[0].settings.area, f.converted[0].settings.pictures], [null, 2]);
}

// Two that ask at once get one print; one that is overtaken gives nothing.
{
  const f = desk();
  let go;
  f.gate = new Promise(resolve => { go = resolve; });
  const [a, b] = [f.prints.prepare(), f.prints.prepare()];
  f.state.coreExposure = 5;
  const later = f.prints.prepare();
  go();
  assert.deepEqual([await a, await b], [null, null]);
  const print = await later;
  assert.ok(print);
  assert.equal(f.prints.current(), print);
}

// A small scan is not copied. A fog map of the present crop does not fit the whole scan.
{
  const f = desk(scan(900, 600));
  f.state.expiredAnalysis = { bands: 1, spatial: { grid: 1 } };
  await f.prints.prepare();
  assert.equal(f.converted[0].imageData, f.image.__image16);
  assert.deepEqual(f.converted[0].adjust.expiredAnalysis, { bands: 1, spatial: null });
}

// Nothing to print: not converted yet, no photo, or only a turned frame is at hand.
{
  const f = desk();
  f.state.currentStep = 1;
  assert.equal(await f.prints.prepare(), null);
  f.state.currentStep = 3; f.space = 'working';
  assert.equal(await f.prints.prepare(), null);
  f.image = null;
  assert.equal(await f.prints.prepare(), null);
  // A scan given back to memory while it is being reduced.
  f.image = scan(3600, 2400); f.space = 'base';
  const pending = f.prints.prepare();
  f.image.released = true;
  assert.equal(await pending, null);
}
console.log('cropPrint: the whole scan as a print, reduced once, printed once per setting, given up when the photo changes');
