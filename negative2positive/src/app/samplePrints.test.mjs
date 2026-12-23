// The small prints of the open photo (ring-around, looks, test strip): made from the display's
// negative, their colours read where the photo's are, with the photo's own adjustments on top.
import assert from 'node:assert/strict';
import { createSamplePrints, partShown, sampleOfLevel } from './samplePrints.js';
import { picturesSampled } from '../analysis/colourArea.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) {
    if (typeof data === 'number') [data, width, height] = [new Uint8ClampedArray(data * width * 4), data, width];
    Object.assign(this, { data, width, height });
  }
};
const level = (width, height) => {
  const data = new Uint16Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const x = i % width / width, y = Math.floor(i / width) / height;
    data.set([42000 - 26000 * x, 24000 - 15000 * x * y, 13000 - 8000 * y, 65535], i * 4);
  }
  return { width, height, data };
};

const byte = ({ data }, at) => (data instanceof Uint16Array ? data[at] >> 8 : data[at]);

const display = level(600, 400);
const small = sampleOfLevel(display, 120);
assert.deepEqual([small.width, small.height], [120, 80], 'the long side is what was asked for');
assert.equal(sampleOfLevel(small, 400), small, 'and nothing is made larger');

const state = { currentStep: 3, displayLevelImageData: display, conversionSourceImageData: level(20, 20), coreExposure: 5, autoFrame: { lastDiagnostics: null } };
const analysis = level(64, 48), asked = [], drawn = [];
const prints = createSamplePrints({
  state, baseSizeSource: () => ({ width: 6000, height: 4000 }), usesSilverCoreConversion: () => true, getColorAnalysisSample: () => analysis,
  buildRouterSettings: (settings, source) => { asked.push([settings.coreExposure, source.width]); return { filmType: 'color', colorModel: 'print', filmBase: { r: 180, g: 110, b: 60 }, exposure: settings.coreExposure }; },
  applyAdjustmentsToBuffer: (converted, of, print, quality) => { drawn.push([converted.width, of, quality]); print.data.fill(byte(converted, 0)); }
});
assert.ok(prints.ready());
const a = await prints.print({ coreExposure: 30 }, 120), b = await prints.print({ coreExposure: -30 }, 120);
assert.deepEqual([a.width, a.height], [120, 80]);
assert.deepEqual(asked, [[30, 6000], [-30, 6000]], 'each with its own change, measured as the whole scan');
assert.deepEqual(drawn.map(([width, , quality]) => [width, quality]), [[120, 'preview'], [120, 'preview']]);
assert.equal(drawn[0][1], state, 'and the adjustments of the photo');
assert.ok(a.data[0] > b.data[0], 'the lighter one is lighter');
assert.equal(state.coreExposure, 5, 'the photo keeps its settings');

// The same picture analysed elsewhere prints otherwise: the sample is what decides.
const elsewhere = createSamplePrints({
  state, baseSizeSource: () => null, usesSilverCoreConversion: () => true, getColorAnalysisSample: () => ({ ...analysis, data: analysis.data.map(v => v / 3) }),
  buildRouterSettings: () => ({ filmType: 'color', colorModel: 'print', filmBase: { r: 180, g: 110, b: 60 } }),
  applyAdjustmentsToBuffer: (converted, of, print) => print.data.fill(byte(converted, 40 * 120 * 4 + 240))
});
const here = createSamplePrints({
  state, baseSizeSource: () => null, usesSilverCoreConversion: () => true, getColorAnalysisSample: () => analysis,
  buildRouterSettings: () => ({ filmType: 'color', colorModel: 'print', filmBase: { r: 180, g: 110, b: 60 } }),
  applyAdjustmentsToBuffer: (converted, of, print) => print.data.fill(byte(converted, 40 * 120 * 4 + 240))
});
assert.notEqual((await elsewhere.print({}, 120)).data[0], (await here.print({}, 120)).data[0]);

// What a small print shows: all of a photo, the middle of a panorama, one picture of a strip.
assert.deepEqual(partShown({ width: 600, height: 400 }), { left: 0, top: 0, width: 1, height: 1 });
assert.deepEqual(partShown({ width: 400, height: 600 }), { left: 0, top: 0, width: 1, height: 1 });
assert.deepEqual(partShown({ width: 1200, height: 400 }), { left: .25, top: 0, width: .5, height: 1 });
assert.deepEqual(partShown({ width: 1200, height: 400 }, { left: .5, top: .1, width: .25, height: .8 }), { left: .5, top: .1, width: .25, height: .8 });
{
  const strip = level(1200, 200), corners = i => [[i / 4, .1], [(i + .8) / 4, .1], [(i + .8) / 4, .9], [i / 4, .9]].map(([x, y]) => ({ x, y }));
  const f = { ...state, rotationAngle: 0, mirrored: false, cropRegion: null, displayLevelImageData: strip, autoFrame: { lastDiagnostics: { pictures: [0, 1, 2, 3].map(i => ({ corners: corners(i), clear: null })) } } };
  const counts = [], small = createSamplePrints({
    state: f, baseSizeSource: () => ({ width: 1200, height: 200 }), usesSilverCoreConversion: () => true, getColorAnalysisSample: () => ({ width: 60, height: 160, data: level(60, 160).data }),
    buildRouterSettings: settings => { counts.push(picturesSampled(settings.autoFrameMeta)); return { filmType: 'color', colorModel: 'print', filmBase: { r: 180, g: 110, b: 60 }, analysisPictures: counts.at(-1) }; },
    // Every pixel tells its column.
    applyAdjustmentsToBuffer: (converted, of, print) => { for (let i = 0; i < print.width * print.height; i++) print.data[i * 4] = 255 * (i % print.width) / print.width; }
  });
  const cut = await small.print({}, 120, { cut: true }), whole = await small.print({}, 120);
  assert.deepEqual(counts, [4, 4], 'coloured as the photo is, by all four');
  assert.deepEqual([whole.width, whole.height], [120, 20]);
  assert.ok(Math.abs(cut.width - 120) < 2 && Math.abs(cut.height - 80) < 2, `the third picture alone: ${cut.width} x ${cut.height}`);
  assert.ok(Math.abs(cut.data[0] - 255 / 2) < 2 && Math.abs(cut.data[(cut.width - 1) * 4] - 255 * 2.8 / 4) < 2, `${cut.data[0]} to ${cut.data[(cut.width - 1) * 4]}`);
}

state.displayLevelImageData = state.conversionSourceImageData = null;
assert.equal(prints.ready(), false, 'without a negative there is nothing to print');
console.log('ok: small prints come from the display negative, read their colour where the photo does');
