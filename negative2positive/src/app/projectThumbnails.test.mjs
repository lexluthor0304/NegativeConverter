import { listed, sentences } from './wording.js';
import { studioSource } from './controllerTestSource.mjs';
// Light-table tiles saved in and restored from roll projects (#247 part 5),
// through the app's own buildCurrentProject and applyPendingProject.
// Run with: node negative2positive/src/app/projectThumbnails.test.mjs
import { rawColourRecord, pinRawColour, RAW_COLOUR_CAMERA, RAW_COLOUR_SRGB } from '../codecs/rawColour.js';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {
  buildRollProject, serializeRollProject, parseRollProject, matchProjectFiles, projectThumbnailContext, restorableProjectThumbnail
} from './rollProject.js';
import { declinedFlatFieldId, packFlatFieldMap, unpackFlatFieldMap } from '../pipeline/flatField.js';

const source = studioSource('recipeValues', 'settingsValidation');
function functionSource(name) {
  const match = new RegExp(`^    (?:async )?function ${name}\\(`, 'm').exec(source);
  assert.ok(match, `${name} exists`);
  return source.slice(match.index, source.indexOf('\n    }', match.index) + '\n    }'.length);
}
const runtime = ['buildCurrentProject', 'frameThumbnailContext', 'dustRemovalOfItem', 'sanitizeDustRemoval', 'savedProjectThumbnail', 'applyPendingProject', 'sanitizeProjectSettings']
  .map(functionSource).join('\n');
const tile = n => 'data:image/jpeg;base64,' + Buffer.alloc(3000 + n, n).toString('base64');
const noop = () => {};

function session({ dust = false, automatic = false } = {}) {
  const files = Array.from({ length: 5 }, (_, i) => ({ name: `f${i}.dng`, size: 100 + i, lastModified: i }));
  const items = files.map((file, i) => ({ id: i, file, hash: `h${i}`, selected: true, automaticSettings: automatic,
    // Dust removal is each photo's own switch.
    settings: { id: i, filmType: i === 4 ? 'bw' : 'color', ...(i === 3 ? { repairStrokes: [{ size: 1, points: [] }] } : {}),
      ...(dust ? { dustRemoval: { enabled: true, strength: 3, maxParticleSize: 40 } } : {}) } }));
  const state = {
    fileQueue: items, currentFileIndex: 0, originalImageData: {}, rollMetadata: {}, rollAnalysis: {},
    lensCorrection: {}, flatFields: {}, dustRemoval: { enabled: dust, strength: 3, maxParticleSize: 40, ai: false }
  };
  const switched = [];
  const context = vm.createContext({
    state, console, structuredClone,
    rawColourRecord, pinRawColour, RAW_COLOUR_CAMERA, RAW_COLOUR_SRGB, restoreScanCells: async () => {},
    projectThumbnailContext, restorableProjectThumbnail, buildRollProject, matchProjectFiles,
    declinedFlatFieldId, packFlatFieldMap, unpackFlatFieldMap, updateFlatFieldUI: noop,
    pendingProject: null, recalledRoll: null, listed, sentences, currentLang: 'en',
    getCurrentQueueItem: () => state.fileQueue[state.currentFileIndex],
    persistCurrentFileSettings: noop, extractCurrentSettings: () => ({ live: true }),
    photoSettingsKey: item => JSON.stringify([item.settings, item.studioColors ?? null, state.dustRemoval.enabled]),
    sanitizeSettings: settings => structuredClone(settings), perPhotoSettingsFallback: () => ({}),
    frameWantsAutoWhiteBalance: settings => settings.filmType === 'color',
    sanitizeFilmTypeOverride: value => value || null, cloneSettings: value => structuredClone(value),
    queueItemHash: async item => item.hash, interruptedRollFrames: () => [],
    sanitizeRollMetadata: value => value || {}, sanitizeLensCorrection: value => value, createDefaultLensCorrectionSettings: () => ({}),
    updateFileListUI: noop, updateExportButtons: noop, updateMetadataUI: noop, updateRollAnalysisUI: noop,
    syncBatchUIState: noop, getInterpolatedText: (_key, _args, fallback) => fallback, showToast: noop, appAlert: noop,
    switchToFile: async index => { switched.push(index); }, scheduleProjectRecovery: noop,
    offerInterruptedJobResume: async () => {}, notifyExportError: noop
  });
  vm.runInContext(runtime, context);
  return { context, state, items, files, switched };
}

// Save: final tiles current for the saved recipe, with their context. Not
// the ones whose key holds this session's AI-repair revision (repair
// strokes, or dust removal on), and not the open photo's in the recovery copy.
const saved = session();
for (const item of saved.items) {
  item.thumbnail = tile(item.id);
  item.thumbnailKind = 'processed';
  item.thumbnailKey = saved.context.photoSettingsKey(item);
}
saved.items[2].thumbnailKey = 'stale';
{
  const project = saved.context.buildCurrentProject({ persist: true });
  assert.deepEqual(project.files.map(entry => Boolean(entry.thumbnail)), [true, true, false, false, true]);
  assert.deepEqual(project.files[0].thumbnailContext, projectThumbnailContext({ dust: [false, 3, 40, false], autoWhiteBalance: false }));
  const recovery = saved.context.buildCurrentProject();
  assert.equal(recovery.files[0].thumbnail, undefined, 'the open photo is left out of the recovery copy');
  assert.equal(recovery.files[1].thumbnail, tile(1));
  const dusty = session({ dust: true });
  for (const item of dusty.items) Object.assign(item, { thumbnail: tile(item.id), thumbnailKind: 'processed', thumbnailKey: dusty.context.photoSettingsKey(item) });
  assert.ok(dusty.context.buildCurrentProject({ persist: true }).files.every(entry => !entry.thumbnail), 'dust removal on: no tiles');
}
const text = serializeRollProject(saved.context.buildCurrentProject({ persist: true }));

// Restore: matched frames only, once their recipes are back; every one of
// them is ready with its restored recipe's key, so the lane decodes nothing.
{
  const reopened = session();
  for (const item of reopened.items) { item.settings = null; item.thumbnail = null; }
  // f4.dng changed on disk since the save: same name, other content.
  reopened.items[4].hash = 'changed';
  reopened.items[4].file = { ...reopened.items[4].file, size: 999 };
  reopened.context.pendingProject = parseRollProject(text);
  await reopened.context.applyPendingProject();
  const [f0, f1, f2, f3, f4] = reopened.state.fileQueue;
  for (const item of [f0, f1]) {
    assert.equal(item.thumbnail, tile(item.id));
    assert.equal(item.thumbnailKind, 'processed');
    assert.equal(item.thumbnailKey, reopened.context.photoSettingsKey(item), 'the key of the restored recipe');
  }
  assert.equal(f2.thumbnail, null, 'a stale tile was never saved');
  assert.equal(f3.thumbnail, null, 'repair strokes: rendered again');
  assert.equal(f4.thumbnail, null, 'a changed original is rendered again');
  assert.deepEqual(Array.from(reopened.switched), [0]);
  // After the reopen a recipe change still invalidates the tile.
  f1.settings = { ...f1.settings, coreExposure: 5 };
  assert.notEqual(f1.thumbnailKey, reopened.context.photoSettingsKey(f1));
}

// Frames whose tile had the automatic gray point reopen without it (their
// recipe is restored as saved), so those tiles are rendered again.
{
  const auto = session({ automatic: true });
  for (const item of auto.items) Object.assign(item, { thumbnail: tile(item.id), thumbnailKind: 'processed', thumbnailKey: auto.context.photoSettingsKey(item) });
  const project = parseRollProject(serializeRollProject(auto.context.buildCurrentProject({ persist: true })));
  assert.equal(project.files[0].thumbnailContext.autoWhiteBalance, true);
  assert.equal(project.files[4].thumbnailContext.autoWhiteBalance, false, 'B&W: no automatic gray point');
  const reopened = session();
  for (const item of reopened.items) { item.settings = null; item.thumbnail = null; }
  reopened.context.pendingProject = project;
  await reopened.context.applyPendingProject();
  assert.deepEqual(Array.from(reopened.state.fileQueue, item => Boolean(item.thumbnail)), [false, false, false, false, true]);
}

// The flat-field maps the recipes name are saved with the roll and are back
// in the registry before the tiles are matched: a tile rendered under a map
// is restored under the same map, and a frame whose field was switched off
// can have it back.
{
  const gains = new Float32Array(64 * 64 * 3);
  for (let i = 0; i < 64 * 64; i++) gains.fill(1 + (i % 64) / 100, i * 3, i * 3 + 3);
  const map = id => ({ id, source: 'f0.dng – f1.dng', width: 64, height: 64, gains, transfer: 'rec709', stats: { roll: true, frames: 2, measured: true, cornerFalloff: 0.39 } });
  const rolled = session();
  rolled.state.flatFields = { 'flat-roll-a-0': map('flat-roll-a-0'), 'flat-roll-old-0': map('flat-roll-old-0'), unused: map('unused') };
  rolled.items[0].settings.flatFieldId = 'flat-roll-a-0';
  rolled.items[1].settings.flatFieldId = 'flat-roll-a-0';
  rolled.items[2].settings.flatFieldId = 'off:flat-roll-old-0';
  rolled.items[4].settings.flatFieldId = 'gone';
  // A blank frame's map beside them (its gains differ by channel).
  const blankGains = Float32Array.from({ length: 64 * 64 * 3 }, (_, i) => 1 + (i % 3) / 10 + (i % 64) / 200);
  rolled.state.flatFields.blank = { id: 'blank', source: 'blank.dng', width: 64, height: 64, gains: blankGains, stats: { cornerFalloff: 0.2 } };
  rolled.items[3].settings.flatFieldId = 'blank';
  for (const item of rolled.items) Object.assign(item, { thumbnail: tile(item.id), thumbnailKind: 'processed', thumbnailKey: rolled.context.photoSettingsKey(item) });
  const built = rolled.context.buildCurrentProject({ persist: true });
  assert.deepEqual(Array.from(built.roll.flatFields, packed => packed.id), ['flat-roll-a-0', 'flat-roll-old-0', 'blank'],
    'each map a recipe names, once: in use or switched off; not the one nobody names');
  assert.equal(built.files[0].thumbnailContext.flatFieldId, 'flat-roll-a-0');
  assert.equal(built.files[2].thumbnailContext.flatFieldId, null, 'a switched-off field renders without a map');
  const project = parseRollProject(serializeRollProject(built));

  const reopened = session();
  for (const item of reopened.items) { item.settings = null; item.thumbnail = null; }
  reopened.context.pendingProject = project;
  await reopened.context.applyPendingProject();
  assert.deepEqual(Object.keys(reopened.state.flatFields).sort(), ['blank', 'flat-roll-a-0', 'flat-roll-old-0']);
  assert.deepEqual(reopened.state.flatFields.blank.gains, blankGains, 'a blank frame\'s map keeps its three channels');
  assert.equal(reopened.state.flatFields.blank.transfer, undefined, 'and the power it was built with');
  assert.equal(reopened.state.flatFieldActiveId, 'blank', 'a blank frame\'s map is the drawer\'s again; the roll\'s own belong to their frames');
  assert.equal(reopened.state.fileQueue[3].settings.flatFieldId, 'blank');
  const back = reopened.state.flatFields['flat-roll-a-0'];
  assert.deepEqual(back.gains, gains, 'the gains are the ones saved');
  assert.equal(back.transfer, 'rec709');
  assert.equal(back.stats.cornerFalloff, 0.39);
  const [f0, f1, f2] = reopened.state.fileQueue;
  assert.equal(f0.settings.flatFieldId, 'flat-roll-a-0');
  assert.equal(f2.settings.flatFieldId, 'off:flat-roll-old-0');
  assert.equal(f0.thumbnail, tile(0), 'the tile rendered under the map is restored under it');
  assert.equal(f1.thumbnail, tile(1));
  assert.equal(f2.thumbnail, tile(2));

  // A project saved before the block existed, or with a damaged one, opens without maps.
  const plain = session();
  for (const item of plain.items) { item.settings = null; item.thumbnail = null; }
  const damaged = structuredClone(project);
  damaged.roll.flatFields = [{ ...damaged.roll.flatFields[0], gains: 'AAAA' }, null, 7];
  plain.context.pendingProject = damaged;
  await plain.context.applyPendingProject();
  assert.deepEqual(Object.keys(plain.state.flatFields), []);
  assert.equal(plain.state.fileQueue[0].settings.flatFieldId, 'flat-roll-a-0', 'the recipe keeps the name; the frame converts without the map');
  assert.equal(plain.state.fileQueue[0].thumbnail, null, 'and its tile, rendered under the map, is rendered again');
}

console.log('projectThumbnails: tiles saved with their context, restored for matched frames only, invalidated by recipe changes');
