// Run the actual factories with two open sessions. Neither initialization nor
// the recipe and scheduling decisions below need a DOM, a worker or a decoder.
import assert from 'node:assert/strict';
import { createFrameDevelopment } from './frameDevelopment.js';
import { createBatchRenderer } from './batchRenderer.js';
import { createImportFilmTypes } from './importFilmTypes.js';

function session(mode) {
  const state = {
    importFilmTypeAuto: true,
    fileQueue: Array.from({ length: 3 }, () => ({
      importId: 1, settings: { filmTypeSource: 'auto' }, touchedKeys: new Set(['wbR']),
    })),
  };
  let revision = 1;
  const film = createImportFilmTypes({
    state,
    queue: { getRollRevision: () => revision, getCurrentQueueItem: () => state.fileQueue[0] },
    learning: {}, photo: {}, preview: {}, ui: {},
  });
  const development = createFrameDevelopment({
    state, source: film, recipe: {}, geometry: {}, analysis: {}, repair: {},
    conversion: { usesSilverCoreConversion: () => true },
  });
  const batch = createBatchRenderer({
    state, development, memory: {}, border: {}, output: {}, scheduling: {},
    safeStorageGet: key => key === 'nc_batch_pipeline_v1' ? mode : null,
  });
  return { state, film, development, batch, bump: () => ++revision };
}

const a = session('serial');
const b = session(null);
const [first, second] = a.state.fileQueue;
const rollA = a.film.createImportFilmTypeRoll([first, second]);
assert.equal(b.film.importFilmTypeRoll(first), null);
const rollB = b.film.createImportFilmTypeRoll(b.state.fileQueue);
assert.notEqual(rollA, rollB);
a.bump();
assert.equal(a.film.createImportFilmTypeRoll(a.state.fileQueue), rollA);
assert.deepEqual(rollA.items, a.state.fileQueue);
assert.equal(rollA.revision, 2);
assert.equal(rollB.revision, 1);
assert.equal(a.film.importFilmTypeLocked(first), false);
a.state.originalImageData = {};
a.state.filmTypeSource = 'manual';
assert.equal(a.film.importFilmTypeLocked(first), true);
assert.equal(a.film.importFilmTypeLocked(second), false);

const wb = a.development.frameWantsAutoWhiteBalance;
const standard = { filmType: 'color', coreColorModel: 'standard' };
assert.equal(wb(standard), true);
for (const overrides of [
  { coreColorModel: 'neutral-axis' }, { wbUserOverride: true }, { wbSemanticApplied: true },
  { grayPointSampled: true }, { expiredEnabled: true }, { filmType: 'bw' },
]) assert.equal(wb({ ...standard, ...overrides }), false);

assert.equal(a.batch.batchPipelineMode(), 'serial');
assert.equal(b.batch.batchPipelineMode(), 'default');
assert.equal(a.batch.mayLearnFromExport(first), true);
first.savedSettings = true;
assert.equal(a.batch.mayLearnFromExport(first), false, 'a recipe that came from a project teaches nothing');
assert.equal(b.batch.mayLearnFromExport(b.state.fileQueue[0]), true);
assert.notEqual(a.batch.batchPipelineDiagnostics, b.batch.batchPipelineDiagnostics);
console.log('Studio development controllers keep per-session decisions and roll state independent');
