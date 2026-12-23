import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCommands, CommandError } from './commands.js';
import { installPageTools } from './pageTools.js';
import { studioCommands } from './studioCommands.js';
import { createEditScope } from './editScope.js';

const quiet = async run => {
  const said = { warn: [], error: [] }, kept = { warn: console.warn, error: console.error };
  console.warn = (...args) => said.warn.push(args); console.error = (...args) => said.error.push(args);
  try { await run(said); } finally { Object.assign(console, kept); }
};

// A studio of three photos behind the real commands.
function studio() {
  const settings = () => ({ filmType: 'color', coreColorModel: 'print', coreExposure: 0, coreContrast: 0, coreTemperature: 0, coreTint: 0, coreCyan: 0, coreSaturation: 100,
    rotationAngle: 0, mirrored: false, cropRegion: null, dustRemoval: { enabled: false }, expiredEnabled: false, size: { width: 300, height: 200 } });
  const state = { ...settings(), currentStep: 3, originalImageData: {}, fileQueue: ['a', 'b', 'c'].map(name => ({ file: { name: `${name}.dng` }, selected: true, settings: settings() })) };
  const f = { state, open: state.fileQueue[0], log: [], undone: 0, busy: false, exporting: false };
  const scope = createEditScope({ state, current: () => f.open });
  const put = changes => { for (const item of [f.open, ...scope.others()]) Object.assign(item.settings, changes); Object.assign(state, changes); };
  f.studio = {
    state, scope, current: () => f.open, order: () => [0, 1, 2], exporting: () => f.exporting, busy: () => f.busy,
    settled: async signal => { signal?.throwIfAborted?.(); }, settleShared() { f.log.push('shared'); },
    open: async item => { f.open = item; Object.assign(state, item.settings); scope.opened(item); f.log.push(`open ${item.file.name}`); },
    settingsOf: item => item.settings, review: () => [], measure: async items => items.map(item => ({ name: item.file.name, average_light: .4 })),
    adjust: put, style: model => put({ coreColorModel: model }), film: type => put({ filmType: type }), reset: () => put({ coreExposure: 0 }),
    dust: () => put({ dustRemoval: { enabled: !state.dustRemoval.enabled } }), include: changes => put(changes), correctFading: () => put({ expiredEnabled: !state.expiredEnabled }),
    turn: angle => { put({ rotationAngle: angle }); f.log.push(`turn ${angle}`); }, mirror: () => { put({ mirrored: !state.mirrored }); f.log.push('mirror'); },
    autoFrame: async () => { f.log.push('find'); }, fullFrame: () => f.log.push('whole'), cropTo: crop => { f.log.push(`crop ${crop.width}`); },
    canUndo: () => true, canRedo: () => false, undo: () => { f.undone++; }, redo() {}, markChecked: item => f.log.push(`checked ${item.file.name}`),
    exportPhotos: async (items, options) => ({ saved: items.map(item => item.file.name), ...options }),
    picturesTogether: item => item.settings.autoFrameMeta?.pictures,
    split: async scans => scans.filter(scan => scan.settings.autoFrameMeta).flatMap(scan => [1, 2].map(n => {
      const item = { file: { name: `${scan.file.name}-${n}` }, settings: settings(), scanCell: { parent: { name: scan.file.name } } };
      state.fileQueue.push(item);
      return item;
    })),
  };
  f.scope = scope;
  f.commands = createCommands(studioCommands(f.studio));
  return f;
}

// ---- window.negativeConverter ----
{
  const f = studio(), target = {};
  const remove = installPageTools({ commands: f.commands, version: '2.0.0', target, context: null });
  const page = target.negativeConverter;
  assert.equal(page.version, '2.0.0');
  assert.ok(Object.isFrozen(page));
  const tools = page.tools();
  assert.equal(tools.length, 16);
  for (const tool of tools) {
    assert.equal(tool.input.type, 'object');
    assert.ok(tool.description.length > 40 && tool.changes, tool.name);
  }
  assert.equal(tools.find(tool => tool.name === 'read_roll').changes, 'nothing');

  const roll = await page.run('read_roll');
  assert.deepEqual([roll.photos.map(photo => photo.name), roll.edits_reach], [['a.dng', 'b.dng', 'c.dng'], 'the open photo']);
  assert.ok(roll.amounts.brightness.includes('-100 to 100'));

  // An edit for other photos than the open one: it is made there, and the person's own selection
  // is what it was.
  const edited = await page.run('adjust_print', { photos: [2, 'c'], brightness: 8 });
  assert.deepEqual(edited.photos.map(photo => [photo.name, photo.amounts.brightness]), [['b.dng', 8], ['c.dng', 8]]);
  assert.deepEqual([f.state.fileQueue[0].settings.coreExposure, f.scope.active, f.open.file.name], [0, false, 'b.dng']);
  assert.ok(f.log.includes('shared'), 'it reaches them before the answer');
  await page.run('adjust_print', { photos: 'open', brightness: 5, relative: true });
  assert.equal(f.state.fileQueue[1].settings.coreExposure, 13);
  await page.run('adjust_print', { photos: 'open', brightness: 95, relative: true });
  assert.equal(f.state.fileQueue[1].settings.coreExposure, 100, 'never beyond the end of the scale');
  f.scope.extend([f.state.fileQueue[2]]);
  await page.run('set_style', { photos: 'all', style: 'warm' });
  assert.deepEqual(f.state.fileQueue.map(item => item.settings.coreColorModel), ['print-warm', 'print-warm', 'print-warm']);
  assert.deepEqual(f.scope.others().map(item => item.file.name), ['c.dng'], 'the selection is put back');
  f.scope.clear();

  // Framing in its fixed order, whatever the order of the words.
  f.log.length = 0;
  await page.run('frame_photo', { photos: 'open', crop: { left: .1, top: .1, width: .5, height: .5 }, frame: 'find_picture', turn: 'left', mirror: true });
  assert.deepEqual(f.log.filter(line => line !== 'shared'), ['mirror', 'turn -90', 'find', 'crop 0.5']);
  await page.run('remove_dust', { photos: 'all', on: true });
  assert.deepEqual(f.state.fileQueue.map(item => item.settings.dustRemoval.enabled), [true, true, true]);
  assert.deepEqual(await page.run('export_photos', { format: 'jpeg', quality: 90 }), { saved: ['a.dng', 'b.dng', 'c.dng'], format: 'jpeg', quality: 90 });
  // A scan of two pictures becomes two photos; the answer has their new numbers.
  assert.match((await page.run('split_scans')).error, /No scan of these/);
  const square = left => ({ corners: [[left, .1], [left + .4, .1], [left + .4, .9], [left, .9]].map(([x, y]) => ({ x, y })), clear: [215, 150, 95] });
  f.state.fileQueue[2].settings.autoFrameMeta = { pictures: [square(.05), square(.55)] };
  assert.deepEqual((await page.run('read_roll')).photos.map(photo => photo.photos_on_scan), [undefined, undefined, 2]);
  f.studio.order = () => f.state.fileQueue.map((_, index) => index);
  const split = (await page.run('split_scans')).photos;
  assert.deepEqual(split.map(photo => [photo.number, photo.name, photo.cut_from, photo.photos_on_scan]), [[4, 'c.dng-1', 'c.dng', undefined], [5, 'c.dng-2', 'c.dng', undefined]]);
  f.state.fileQueue.length = 3;
  assert.equal((await page.run('undo')).photos.length, 1);
  assert.equal(f.undone, 1);

  // What does not work is said in the answer, never thrown.
  await quiet(async said => {
    assert.match((await page.run('adjust_print', { warm: 3 })).error, /cannot take warm; it takes photos, relative, brightness/);
    assert.match((await page.run('adjust_print', { photos: 'open' })).error, /Name at least one amount/);
    assert.match((await page.run('frame_photo', { crop: { left: .6, top: 0, width: .6, height: 1 } })).error, /within the scan/);
    assert.match((await page.run('fly')).error, /no command called fly/);
    assert.match((await page.run('redo')).error, /nothing to redo/);
    f.busy = true;
    assert.match((await page.run('set_film', { film: 'color_negative' })).error, /still being prepared/);
    f.busy = false; f.exporting = true;
    assert.match((await page.run('measure_photos')).error, /export is running/);
    f.exporting = false;
    assert.equal(said.error.length, 0, 'a refusal is no fault of the page');
    f.studio.measure = async () => { throw new TypeError('broken'); };
    assert.equal((await page.run('measure_photos')).error, 'broken');
    assert.equal(said.error.length, 1, 'a fault is');
  });
  remove();
  assert.ok(!('negativeConverter' in target));
}

// ---- document.modelContext (WebMCP) ----
{
  const f = studio(), registered = new Map(), waited = [];
  const context = {
    registerTool(tool, { signal }) {
      registered.set(tool.name, tool);
      signal.addEventListener('abort', () => registered.delete(tool.name));
      return Promise.resolve();
    },
    waitForToolsUntil: promise => waited.push(promise),
  };
  const target = { document: { modelContext: context } };
  const remove = installPageTools({ commands: f.commands, version: '2.0.0', target });
  await Promise.all(waited);
  assert.equal(waited.length, 1, 'an agent is told to wait for them');
  assert.equal(registered.size, 16);
  for (const tool of registered.values()) {
    assert.match(tool.name, /^[A-Za-z0-9_.-]{1,128}$/);
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(tool.annotations.untrustedContentHint, true, 'file names are not the page\'s words');
    assert.equal(tool.annotations.readOnlyHint, ['read_roll', 'measure_photos'].includes(tool.name));
  }
  assert.equal((await registered.get('read_roll').execute({}, {})).photos.length, 3);
  assert.match((await registered.get('open_photo').execute({ photo: 9 }, {})).error, /no photo 9/);
  const stopped = await registered.get('set_style').execute({ style: 'vivid' }, { signal: AbortSignal.abort() });
  assert.match(stopped.error, /Canceled/);
  remove();
  assert.equal(registered.size, 0);
}

// All of them or none.
await quiet(async said => {
  const f = studio(), registered = new Set(), waited = [];
  const context = {
    registerTool(tool, { signal }) {
      if (tool.name === 'set_film') return Promise.reject(new Error('no more'));
      registered.add(tool.name);
      signal.addEventListener('abort', () => registered.delete(tool.name));
      return Promise.resolve();
    },
    waitForToolsUntil: promise => waited.push(promise),
  };
  const target = {};
  installPageTools({ commands: f.commands, version: '2.0.0', target, context });
  await Promise.all(waited);
  assert.equal(registered.size, 0, 'half a set leads into a dead end');
  assert.equal(said.warn.length, 1);
  assert.equal(target.negativeConverter.tools().length, 16, 'the page\'s own way in stays');
});

// The guide names every tool, and none that is gone.
{
  const guide = readFileSync(new URL('../../../docs/page-tools.md', import.meta.url), 'utf8');
  const rows = guide.slice(guide.indexOf('| Tool |')).split('\n\n')[0].split('\n').slice(2);
  const named = rows.flatMap(row => [...row.split('|')[1].matchAll(/`(\w+)`/g)].map(match => match[1]));
  assert.deepEqual(named.sort(), studio().commands.list().filter(command => command.about).map(command => command.id).sort());
}

assert.ok(new CommandError('input', 'x') instanceof Error);
console.log('pageTools: 16 tools under window.negativeConverter and document.modelContext, edits for named photos, answers instead of errors');
