// Standalone Node test: node negative2positive/src/pipeline/stripColour.test.mjs
// A strip is one film: its pictures are measured one by one and printed as one
// (docs/print-model.md). Checked on a sample of three pictures, one under another
// (analysis/analysisRegion.js), through the adapter that previews and exports use.
import assert from 'node:assert/strict';
import { chartErrors, chartScene, scanNegative } from '../../test-fixtures/colourNegative.mjs';
import { rollPrintData } from '../silvercore/print/printRoll.js';
import { analyzeSilverCoreFrame, convertBwWithSilverCore, convertColorWithSilverCore } from './silverAdapter.js';

globalThis.ImageData ||= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
const FULL = { forceFullProcess: true };
const W = 128, H = 96;

// Three scenes on one film: an ordinary one, a field of yellow flowers, and a dim one.
const SCENES = [
  { stops: 0, colour: [0, 0, 0] },
  { stops: .4, colour: [-.5, -.1, 1.6] },
  { stops: -1.2, colour: [.1, 0, -.2] },
];
const BASE = [52000, 34000, 21000];
function picture({ stops, colour }, size = [W, H]) {
  const [width, height] = size, data = new Uint16Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const cell = ((x >> 3) * 5 + (y >> 3) * 3) % 13, light = 2.2 + stops + 5 * cell / 12 + ((x * 31 + y * 17) % 11 - 5) * .02;
    const coloured = cell % 3 ? colour : [0, 0, 0];
    for (let c = 0; c < 3; c++) data[(y * width + x) * 4 + c] = BASE[c] * 2 ** (-.42 * Math.max(0, light - coloured[c]) * [.92, 1, 1.06][c]);
    data[(y * width + x) * 4 + 3] = 65535;
  }
  return { width, height, data };
}
const blank = { width: W, height: H, data: Uint16Array.from({ length: W * H * 4 }, (_, i) => (i % 4 === 3 ? 65535 : BASE[i % 4] * (1 - (i % 5) * .002))) };
const stack = (pictures) => {
  const data = new Uint16Array(W * H * 4 * pictures.length);
  pictures.forEach((one, i) => data.set(one.data, i * W * H * 4));
  return { width: W, height: H * pictures.length, data };
};
const near = (a, b, tolerance, message) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) <= tolerance, `${message}: ${a} for ${b}`));
const pictures = SCENES.map((scene) => picture(scene)), strip = stack(pictures);
const filmBase = { r16: BASE[0], g16: BASE[1], b16: BASE[2], r: BASE[0] / 257, g: BASE[1] / 257, b: BASE[2] / 257, method: 'rebate', bare: true };

for (const [mode, convert, recipe] of [
  ['color', convertColorWithSilverCore, { filmType: 'color', colorModel: 'print', filmBase }],
  ['bw', convertBwWithSilverCore, { filmType: 'bw', colorModel: 'print', filmBase }],
  ['bw', convertBwWithSilverCore, { filmType: 'bw', colorModel: 'print' }],
]) {
  const label = `${mode}${recipe.filmBase ? '' : ', no base'}`, of = (count) => ({ ...recipe, analysisPictures: count });
  const all = await analyzeSilverCoreFrame(strip, of(3), mode);

  // One balance and one exposure: those of the three as a roll.
  if (recipe.filmBase) {
    const each = [];
    for (const one of pictures) each.push(await analyzeSilverCoreFrame(one, recipe, mode));
    const roll = rollPrintData(each)[0];
    for (let c = 0; c < 3; c++) {
      near(all[c].print.luma, roll[c].print.rollLuma, 1e-9, `${label}: the exposure, layer ${c}`);
      near(all[c].print.cast, roll[c].print.film, 1e-9, `${label}: the balance, layer ${c}`);
    }
    assert.equal(all[0].print.black, Math.min(...each.map(([red]) => red.print.black)), `${label}: no picture is darker than its black`);
    assert.equal(all[0].print.white, Math.max(...each.map(([red]) => red.print.white)), `${label}: nor lighter than its white`);
    assert.ok(all[0].print.spread <= Math.min(...each.map(([red]) => red.print.spread)), `${label}: surer than any of them`);
  }

  // It does not depend on their order, nor on a frame that nobody exposed.
  const turned = await analyzeSilverCoreFrame(stack([pictures[2], pictures[0], pictures[1]]), of(3), mode);
  const more = await analyzeSilverCoreFrame(stack([pictures[0], blank, pictures[1], pictures[2]]), of(4), mode);
  for (let c = 0; c < 3; c++) {
    near(turned[c].print.luma, all[c].print.luma, 1e-9, `${label}: another order`);
    if (recipe.filmBase) {
      near(more[c].print.luma, all[c].print.luma, 1e-9, `${label}: an empty frame, the exposure`);
      near(more[c].print.cast, all[c].print.cast, 1e-9, `${label}: an empty frame, the balance`);
    }
  }

  // The preview is the export, and the number of pictures is part of what was measured.
  const settings = of(3);
  const preview = await convert(pictures[0], settings, { preview: true, analysisImageData: strip });
  const full = await convert(pictures[0], settings, { ...FULL, analysisImageData: strip });
  assert.deepEqual(preview.data, full.data, `${label}: preview and export`);
  const asOne = await convert(pictures[0], recipe, { preview: true, analysisImageData: strip });
  assert.notDeepEqual(asOne.data, preview.data, `${label}: the same sample read as one picture`);
  assert.deepEqual((await convert(pictures[0], settings, { preview: true, analysisImageData: strip })).data, full.data, `${label}: and as three again`);
}

// A film whose scenes are known: beside a field of yellow flowers, a colour chart keeps its greys.
{
  const chart = chartScene(), { width, height } = chart, flowers = { width, height, linear: new Float64Array(width * height * 3) };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const shade = .25 + .75 * (((x * 7 + y * 13) >> 4) % 9) / 8, colour = ((x >> 4) + (y >> 4)) % 3 ? [.8, .6, .04] : [.2, .08, .3];
    colour.forEach((value, c) => { flowers.linear[(y * width + x) * 3 + c] = value * shade; });
  }
  const scans = [[chart, 0], [flowers, .5], [chart, -1]].map(([scene, exposure]) => scanNegative(scene, { film: 'masked', exposure })), planes = scans.map(({ image }) => image.__image16);
  const all = { width, height: height * 3, data: new Uint16Array(width * height * 12) };
  planes.forEach(({ data }, i) => all.data.set(data, i * width * height * 4));
  const settings = { filmType: 'color', colorModel: 'print', filmBase: { ...scans[0].base, method: 'rebate', bare: true } };
  const greys = async (sample, analysisPictures) => chartErrors(await convertColorWithSilverCore(scans[0].image, { ...settings, analysisPictures }, { ...FULL, analysisImageData: sample }), chart).grey;
  const [byFlowers, byStrip, byItself] = [await greys(planes[1], 1), await greys(all, 3), await greys(planes[0], 1)];
  assert.ok(byStrip < byFlowers / 2 && byStrip < byItself + 2, `colour left in the greys: ${byFlowers} by the flowers, ${byStrip} by the strip, ${byItself} by itself`);
}

// The older models read the sample as one picture, up to its edges.
for (const colorModel of ['standard', 'neutral-axis']) {
  const settings = { filmType: 'color', colorModel, filmBase, borderBuffer: 10 };
  const all = await convertColorWithSilverCore(pictures[0], { ...settings, analysisPictures: 3 }, { ...FULL, analysisImageData: strip });
  const flat = await convertColorWithSilverCore(pictures[0], { ...settings, borderBuffer: 0 }, { ...FULL, analysisImageData: strip });
  assert.deepEqual(all.data, flat.data, colorModel);
}
console.log('stripColour: the pictures of a strip are measured one by one and printed as one, colour and B&W, preview and export');
