// Standalone Node test: node negative2positive/src/pipeline/printModel.test.mjs
// The print model through the adapter, on scans whose scene is known
// (test-fixtures/colourNegative.mjs): the mask, the film's own colour and the scan's
// light are gone, with or without bare film in view, from a camera's own colour or a
// developed sRGB file. docs/print-model.md has the larger measurements.
import assert from 'node:assert/strict';
import { chartErrors, chartScene, labOf, scanNegative } from '../../test-fixtures/colourNegative.mjs';
import { analyzeSilverCoreFrame, convertColorWithSilverCore, neutralPrintFilters, resolveSilverCoreParams } from './silverAdapter.js';
import { autoDetectFilmBase } from '../analysis/filmBaseDetection.js';
import { aggregateRollAnalysis, rollFrameLevels, sanitizeRollFrameForSettings } from '../app/rollAnalysis.js';
import { filmPresets } from '../silvercore/engine/FilmPresets.js';

globalThis.ImageData ||= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
const FULL = { forceFullProcess: true };
const scene = chartScene();
const settingsFor = (image, changes = {}) => ({ filmType: 'color', colorModel: 'print', borderBuffer: 10, filmBase: autoDetectFilmBase(image, 10), ...changes });

// ---- colour against the scene, and against the model it replaces ----
const worst = { grey: 0, hue: 0 };
for (const [label, options] of [
  ['bare film in view', { film: 'masked', rebate: 0.06 }],
  ['cropped to the picture', { film: 'masked' }],
  ['a warm light, a stop over', { film: 'masked', light: 'warm', exposure: 1 }],
  ['a dense mask, a stop under', { film: 'dense', rebate: 0.06, exposure: -1 }],
  ['film without a mask', { film: 'unmasked' }],
  ['a RAW in the camera\'s own colour', { film: 'masked', rebate: 0.06, camera: true }],
]) {
  const { image } = scanNegative(scene, options);
  const settings = settingsFor(image);
  if (options.camera) settings.filmBase.primaries = 'camera';
  const print = chartErrors(await convertColorWithSilverCore(image, settings, FULL), scene);
  const axis = chartErrors(await convertColorWithSilverCore(image, { ...settings, colorModel: 'neutral-axis' }, FULL), scene);
  assert.ok(print.grey < 6.5 && print.grey < axis.grey * 0.6, `${label}: greys ${print.grey} (neutral-axis ${axis.grey})`);
  assert.ok(print.hue < 15, `${label}: hue ${print.hue}`);
  assert.ok(print.chroma > 0.8 && print.chroma < 1.5, `${label}: chroma ${print.chroma}`);
  worst.grey = Math.max(worst.grey, print.grey); worst.hue = Math.max(worst.hue, print.hue);
}

const { image } = scanNegative(scene, { film: 'masked', rebate: 0.06 });
const settings = settingsFor(image);
assert.equal(settings.filmBase.bare, true, 'the rebate is bare film');
const pixel = (frame, { x, y }) => [0, 1, 2].map(c => frame.__image16.data[(y * frame.width + x) * 4 + c] / 65535);

// ---- the interactive frame is the exported one, and bare film is black ----
{
  const full = await convertColorWithSilverCore(image, settings, FULL);
  const preview = await convertColorWithSilverCore(image, settings, {});
  assert.deepEqual(preview.data, full.data);
  assert.ok(pixel(full, { x: 3, y: 3 }).every(value => value < 0.02), 'the rebate prints black');
}

// ---- the gray point ----
{
  const grey = scene.chart[21], cast = { ...settings, colorCyan: 14, temperature: 22 };
  const before = labOf(pixel(await convertColorWithSilverCore(image, cast, FULL), grey));
  const filters = await neutralPrintFilters(image, cast, 'color', {}, { x: (grey.x + 0.5) / image.width, y: (grey.y + 0.5) / image.height });
  const after = labOf(pixel(await convertColorWithSilverCore(image, { ...cast, colorCyan: 14 + filters.cyan, tint: filters.tint, temperature: 22 + filters.temperature }, FULL), grey));
  assert.ok(Math.hypot(before[1], before[2]) > 10 && Math.hypot(after[1], after[2]) < 1, `the picked grey is grey: ${after}`);
  assert.ok(Math.abs(after[0] - before[0]) < 6, 'and keeps its lightness');
  const at = { x: 0.01, y: 0.01 };
  assert.equal(await neutralPrintFilters(image, settings, 'color', {}, at), null, 'black shows no colour');
  assert.equal(await neutralPrintFilters(image, { ...settings, colorModel: 'neutral-axis' }, 'color', {}, at), null, 'other models keep their gains');
  assert.equal(await neutralPrintFilters(image, settings, 'bw', {}, at), null);
}

// ---- what a recipe resolves to ----
assert.equal(resolveSilverCoreParams('color', settings).colorModel, 'print');
assert.equal(resolveSilverCoreParams('bw', settings).colorModel, 'print');
assert.equal(resolveSilverCoreParams('bw', { ...settings, colorModel: 'neutral-axis' }).colorModel, 'mono');
assert.equal(resolveSilverCoreParams('positive', settings).colorModel, 'none');
assert.equal(resolveSilverCoreParams('color', { ...settings, colorModel: 'neutral-axis' }).printBase, undefined, 'recipes from before convert as they did');
{
  const preset = Object.keys(filmPresets).find(id => filmPresets[id].category === 'color' && filmPresets[id].settings.shadows < 0);
  const strong = filmPresets[preset].settings, taken = resolveSilverCoreParams('color', { ...settings, filmPreset: preset }, filmPresets);
  assert.equal(taken.toneProfile, 'print');
  assert.ok(taken.shadows > strong.shadows && taken.shadows < 0, 'a film preset seasons the print');
  assert.equal(resolveSilverCoreParams('color', { ...settings, colorModel: 'standard', filmPreset: preset }, filmPresets).shadows, strong.shadows);
  const frontier = resolveSilverCoreParams('color', { ...settings, colorModel: 'print-frontier', contrast: 10 });
  assert.equal(frontier.colorModel, 'print');
  assert.equal(frontier.enhancedProfile, 'frontier');
  assert.ok(frontier.contrast > 10 && frontier.contrast < 25);
}

// ---- a roll ----
{
  const frames = [];
  for (const exposure of [-0.5, 0, 0.6, 1]) {
    const scan = scanNegative(scene, { film: 'masked', rebate: 0.06, exposure }).image;
    const own = settingsFor(scan);
    own.filmBase = { ...own.filmBase, method: 'rebate' }; // read beside the picture, as an import does
    frames.push({ scan, settings: own, id: exposure, filmBase: own.filmBase, negativeMean: 100, channelData: await analyzeSilverCoreFrame(scan, own, 'color') });
  }
  const roll = aggregateRollAnalysis(frames, { print: true });
  assert.deepEqual([roll.usable, roll.films], [4, 1]);
  for (const [i, frame] of frames.entries()) assert.equal(roll.frames[i].filmBase, frame.filmBase, 'each over the bare film it shows');
  for (const [i, frame] of frames.entries()) {
    const record = sanitizeRollFrameForSettings({ rollId: 'r', locked: true, equalize: true, channelData: roll.frames[i].channelData, offsetStops: 0 });
    const locked = { ...frame.settings, filmBase: roll.frames[i].filmBase, analysisOverride: rollFrameLevels(record) };
    const errors = chartErrors(await convertColorWithSilverCore(frame.scan, locked, FULL), scene);
    assert.ok(errors.grey < 6, `frame at ${frame.id} stops: greys ${errors.grey}`);
    // One exposure for all of them, as on a contact sheet.
    const sheet = rollFrameLevels({ ...record, equalize: false });
    assert.deepEqual(sheet[0].print.luma, roll.frames[0].channelData[0].print.rollLuma);
  }
}
console.log(`print model: known scenes within grey ${worst.grey.toFixed(1)}, hue ${worst.hue.toFixed(1)}°; gray point, looks, presets and roll passed`);
