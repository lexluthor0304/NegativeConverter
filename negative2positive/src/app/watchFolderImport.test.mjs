import { studioSource } from './controllerTestSource.mjs';
// Watch-folder arrivals through the normal import path (#247 part 4), with the
// app's own handlers: batched, deduplicated before any read, never converted
// on arrival. Three or more at once are imported as a roll. A few get their
// recipe from the light-table lane (laneRecipeInputs.test.mjs), and the
// arrivals of one watch are matched as one roll while it grows.
// Run with: node negative2positive/src/app/watchFolderImport.test.mjs
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { orderedFileIndices } from './fileListOrder.js';

const source = studioSource('cameraScanning');
function functionSource(name) {
  const match = new RegExp(`^    (?:async )?function ${name}\\(`, 'm').exec(source);
  assert.ok(match, `${name} exists`);
  return source.slice(match.index, source.indexOf('\n    }', match.index) + '\n    }'.length);
}
const runtime = ['receiveHotFolderArrival', 'hotFolderHas', 'queueHotFolderBatch', 'hotFolderRoll', 'noteHotFolderRecipe', 'scheduleHotFolderRoll',
  'matchHotFolderRoll', 'endHotFolder'].map(functionSource).join('\n');
const MATCH = { prepared: true, again: true };
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(setImmediate); };

function fixture({ open = true } = {}) {
  const timers = new Map();
  let timerId = 0;
  const reads = [], queued = [], rolls = [], toasts = [], switched = [];
  const state = { fileQueue: [], originalImageData: open ? {} : null };
  const context = vm.createContext({
    state, console, orderedFileIndices,
    hotFolder: { session: 'S' }, hotFolderEpoch: 1, hotFolderImports: Promise.resolve(), hotFolderMatched: new WeakSet(), hotFolderQuiet: null, stopHotFolder() {},
    hotFolderBatch: [], hotFolderBatchTimer: null, hotFolderPaths: new Map(), liveLoupe: { scan: false, scanItems: [], scanPending: [] }, refreshScanStrip() {}, HOT_FOLDER_BATCH_MS: 1000,
    automaticRollPendingItems: new Set(),
    window: { __TAURI__: { core: { invoke: () => { throw new Error('reads go through readDesktopImportFile'); } } } },
    readDesktopImportFile: async payload => { reads.push(payload.name); return { name: payload.name, size: payload.size }; },
    addFilesToQueue: (files, options) => {
      queued.push({ names: Array.from(files, file => file.name), importId: options?.importId, automaticRoll: options?.automaticRoll });
      const items = files.map(file => ({ file, importId: options?.importId, settings: null }));
      state.fileQueue.push(...items);
      return items;
    },
    scheduleAutomaticRollImport: (items, options) => rolls.push({ names: Array.from(items, item => item.file.name), options: { ...options } }),
    switchToFile: async index => { switched.push(index); state.originalImageData = {}; },
    showToast: text => toasts.push(text),
    getInterpolatedText: (key, values, fallback) => fallback,
    getLocalizedText: (key, fallback) => fallback,
    processFileWithSettings: () => { throw new Error('arrivals are not converted on arrival'); },
    setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, ms }); return id; },
    clearTimeout: id => timers.delete(id)
  });
  vm.runInContext(runtime, context);
  const fire = async ms => {
    const entry = [...timers].find(([, timer]) => timer.ms === ms);
    assert.ok(entry, `timer ${ms} scheduled`);
    timers.delete(entry[0]); entry[1].fn(); await flush();
  };
  const arrive = async (name, size = 100) => { context.receiveHotFolderArrival({ name, size, session: 'S' }, 1); await flush(); };
  // One photo alone, and its recipe from the lane.
  const scanned = async name => {
    await arrive(name); await fire(1000);
    const item = state.fileQueue.find(entry => entry.file.name === name);
    item.settings = {}; context.noteHotFolderRecipe(item);
    return item;
  };
  const quiet = () => Array.from(timers.values(), timer => timer.ms);
  return { context, state, timers, reads, queued, rolls, toasts, switched, fire, arrive, scanned, quiet };
}

// The photos a folder already held: they reach addFilesToQueue in one call, as a roll;
// a name and size already queued (or read for this batch) is never read again.
{
  const f = fixture();
  for (const name of ['a.dng', 'b.dng', 'c.dng', 'b.dng']) await f.arrive(name);
  assert.deepEqual(f.reads, ['a.dng', 'b.dng', 'c.dng'], 'a duplicate within the batch is not read');
  assert.equal(f.queued.length, 0, 'nothing is queued before the batch window closes');
  await f.fire(1000);
  assert.deepEqual(f.queued, [{ names: ['a.dng', 'b.dng', 'c.dng'], importId: 'watch:S', automaticRoll: false }]);
  assert.deepEqual(f.toasts, ['Imported 3 files']);
  assert.deepEqual(f.rolls, [{ names: ['a.dng', 'b.dng', 'c.dng'], options: MATCH }]);
  for (const item of f.state.fileQueue) { item.settings = {}; f.context.noteHotFolderRecipe(item); }
  assert.equal(f.timers.size, 0, 'and matched once');
  await f.arrive('a.dng');
  assert.equal(f.reads.length, 3, 'an arrival whose name and size are queued makes no read');
  await f.arrive('a.dng', 101);
  assert.equal(f.reads.length, 4, 'a changed size is a new file');
}
{
  // The photos a folder already held come as the system lists them.
  const f = fixture({ open: false });
  for (const name of ['roll-10.jpg', 'roll-2.jpg', 'roll-1.jpg']) await f.arrive(name);
  await f.fire(1000);
  assert.deepEqual(f.queued[0].names, ['roll-1.jpg', 'roll-2.jpg', 'roll-10.jpg']);
}

// A roll that is scanned frame by frame. It is matched when there are three, then each time it
// has doubled, and else once nothing has come for a while; always the whole roll.
{
  const f = fixture({ open: false });
  await f.arrive('1.dng'); await f.fire(1000);
  assert.deepEqual(f.switched, [0], 'the first arrival opens when nothing is open');
  f.state.fileQueue[0].settings = {};
  await f.scanned('2.dng');
  assert.deepEqual(f.quiet(), [], 'two photos are no roll');
  await f.scanned('3.dng');
  await f.fire(2500);
  assert.deepEqual(f.rolls, [{ names: ['1.dng', '2.dng', '3.dng'], options: MATCH }]);
  await f.scanned('4.dng'); await f.scanned('5.dng');
  assert.deepEqual(f.quiet(), [45_000], 'each match measures the whole roll, so the next one waits');
  await f.scanned('6.dng');
  await f.fire(2500);
  assert.deepEqual(f.rolls[1].names, ['1.dng', '2.dng', '3.dng', '4.dng', '5.dng', '6.dng']);
  await f.scanned('7.dng');
  await f.fire(45_000);
  assert.equal(f.rolls[2].names.length, 7);
  f.context.noteHotFolderRecipe(f.state.fileQueue[6]);
  assert.deepEqual(f.quiet(), [], 'nothing new, nothing to match');
  await f.scanned('8.dng');
  f.context.endHotFolder();
  assert.equal(f.rolls[3].names.length, 8, 'who ends the watch does not wait for it');
  assert.deepEqual(f.switched, [0], 'later arrivals do not take the editor');
  assert.deepEqual(f.queued.map(entry => entry.automaticRoll), Array(8).fill(false));
}
{
  // Photos somebody edited keep their edits. Several at once join the roll before them.
  const f = fixture();
  for (const name of ['1.dng', '2.dng', '3.dng', '4.dng']) await f.scanned(name);
  await f.fire(2500);
  f.state.fileQueue[0].userEdited = true;
  f.state.fileQueue[1].savedSettings = {};
  for (const name of ['5.dng', '6.dng', '7.dng']) await f.arrive(name);
  await f.fire(1000);
  assert.deepEqual(f.rolls[1].names, ['3.dng', '4.dng', '5.dng', '6.dng', '7.dng']);
  // One more while they are measured: they count, although they have no recipe yet.
  for (const item of f.state.fileQueue.slice(4)) f.context.automaticRollPendingItems.add(item);
  await f.scanned('8.dng');
  assert.deepEqual(f.quiet(), [45_000]);
  f.context.automaticRollPendingItems.clear();
}
{
  // “Treat each on its own” holds for the photos that come after it, too.
  const f = fixture();
  for (const name of ['1.dng', '2.dng', '3.dng']) await f.scanned(name);
  await f.fire(2500);
  for (const item of f.state.fileQueue) item.onItsOwn = true;
  for (const name of ['4.dng', '5.dng', '6.dng']) await f.scanned(name);
  await f.fire(2500);
  assert.equal(f.rolls.length, 1);
  // Matched again by hand, they are a roll again.
  for (const item of f.state.fileQueue) item.settings.rollFrame = {};
  for (const name of ['7.dng', '8.dng', '9.dng', '10.dng', '11.dng', '12.dng']) await f.scanned(name);
  await f.fire(2500);
  assert.equal(f.rolls[1].names.length, 12);
}
{
  // A stopped watch (new epoch) queues nothing it read before, and a recipe
  // of another watch session does not count.
  const f = fixture();
  await f.arrive('late.dng');
  f.context.hotFolderEpoch = 2;
  await f.fire(1000);
  assert.equal(f.queued.length, 0);
  f.state.fileQueue.push(...['a', 'b', 'c'].map(name => ({ file: { name }, importId: 'watch:T', settings: {} })));
  f.context.noteHotFolderRecipe(f.state.fileQueue[0]);
  f.context.hotFolder = null;
  f.context.noteHotFolderRecipe({ file: { name: 'stopped.dng' }, importId: 'watch:S', settings: {} });
  assert.equal(f.timers.size, 0);
}

// Once a folder is watched, one notice says what happens from now on. What was in the
// folder before is offered there, with its number; no choice has to be made first.
{
  const calls = [], notices = [];
  let holds = 0;
  const watched = importExisting => ({ path: '/Users/me/Scans', session: `S${calls.length}`, existing: importExisting ? 0 : holds });
  const context = vm.createContext({
    console, document: { getElementById: () => null }, hotFolder: null, hotFolderEpoch: 0, hotFolderMatched: new WeakSet(), hotFolderQuiet: null, hotFolderBatch: [], hotFolderBatchTimer: null,
    hotFolderRemembered: null, hotFolderUnlisten: null, watchRollSamples: new Map(), clearTimeout() {}, warmImportPipeline() {}, updateHotFolderUI() {}, isTauriRuntime: () => true,
    folderName: path => path.split('/').pop(), receiveHotFolderArrival() {},
    window: { __TAURI__: { event: { listen: async () => () => {} }, core: { invoke: async (name, input) => {
      calls.push(input ? [name, input.importExisting] : [name]);
      if (name === 'watch_remembered_import_folder') return context.hotFolderRemembered ? watched(input.importExisting) : null;
      return name === 'watch_import_folder' ? watched(input.importExisting) : null;
    } } } },
    showToast: (text, duration, options) => notices.push({ text, action: options?.action }),
    getInterpolatedText: (key, values, fallback) => fallback, getLocalizedText: (key, fallback) => fallback
  });
  vm.runInContext(['stopHotFolder', 'startHotFolder', 'tellHotFolder'].map(functionSource).join('\n'), context);
  await context.startHotFolder();
  assert.deepEqual(calls, [['watch_remembered_import_folder', false], ['watch_import_folder', false]], 'the picker, since no folder is remembered');
  assert.deepEqual(notices.map(notice => [notice.text, Boolean(notice.action)]), [['New photos in “Scans” are added as they arrive.', false]]);
  await context.stopHotFolder();
  holds = 14; calls.length = notices.length = 0;
  await context.startHotFolder();
  assert.equal(notices[0].text, 'New photos in “Scans” are added as they arrive. 14 are there already.');
  await notices[0].action.onClick();
  assert.deepEqual(calls, [['watch_remembered_import_folder', false], ['stop_watch_import_folder'], ['watch_remembered_import_folder', true]], 'the same folder, now with what it holds and without a picker');
  assert.equal(notices.length, 1, 'which needs no second notice');
  const offer = notices[0];
  await context.stopHotFolder();
  calls.length = 0;
  await offer.action.onClick();
  assert.deepEqual(calls, [], 'an offer about a folder that is no longer watched does nothing');
  await context.startHotFolder({ scan: true });
  assert.equal(notices.length, 1, 'a camera scan says itself where its photos go');
}

console.log('watchFolderImport: batched arrivals, reads skipped for queued files, several at once are a roll, single ones a roll that grows, one notice about the folder');
