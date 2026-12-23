import assert from 'node:assert/strict';
import test from 'node:test';
import { createEditScope } from './editScope.js';
import { changesBetween, createSharedEdits, reframed } from './sharedEdits.js';

const recipe = (more = {}) => ({ coreExposure: 0, coreContrast: 0, coreColorModel: 'print', filmType: 'color', positiveMode: 'correct',
  filmBase: { r: 200, g: 130, b: 80 }, cropRegion: null, rotationAngle: 0, mirrored: false, autoFrameMeta: null,
  wbR: 1, wbG: 1, wbB: 1, wbUserOverride: false, grayPointSampled: false, wbAutoConfidence: null, wbSemanticApplied: false,
  expiredEnabled: false, expiredBrightness: 0, expiredBrightnessUserOverride: false, repairStrokes: [], semanticMap: null, expiredAnalysis: null,
  curvePoints: { r: [{ x: 0, y: 0 }], g: [], b: [] }, ...more });

function roll(count = 4) {
  const state = { picking: false, fileQueue: Array.from({ length: count }, (_, id) => ({ id, selected: true, settings: recipe() })), open: 0 };
  const current = () => state.fileQueue[state.open];
  return { state, current, scope: createEditScope({ state, current }) };
}

test('nothing selected: every photo counts for an export, an edit is for the open one', () => {
  const { state, scope } = roll();
  assert.equal(scope.active, false);
  assert.equal(scope.count, 1);
  assert.deepEqual(scope.others(), []);
  assert.ok(state.fileQueue.every(item => item.selected));
});

test('a selection holds the open photo, and ends with the last other one', () => {
  const { state, scope } = roll();
  scope.toggle(state.fileQueue[2]);
  assert.deepEqual(state.fileQueue.map(item => item.selected), [true, false, true, false]);
  scope.toggle(state.fileQueue[0]);
  assert.equal(scope.count, 2, 'the open photo cannot be taken out');
  scope.toggle(state.fileQueue[2]);
  assert.equal(scope.active, false);
  assert.ok(state.fileQueue.every(item => item.selected));
});

test('a run, the whole roll, and opening a photo outside the selection', () => {
  const { state, scope } = roll(6);
  scope.extend(state.fileQueue.slice(1, 4));
  assert.equal(scope.count, 4);
  assert.equal(scope.whole, false);
  state.open = 2; scope.opened(state.fileQueue[2]);
  assert.equal(scope.count, 4, 'inside the selection it stays');
  state.open = 5; scope.opened(state.fileQueue[5]);
  assert.equal(scope.active, false);
  scope.all();
  assert.equal(scope.whole, true);
  assert.equal(roll(1).scope.all(), undefined);
});

test('new photos join the selection only while it is the whole roll', () => {
  for (const whole of [true, false]) {
    const { state, scope } = roll();
    if (whole) scope.all(); else scope.toggle(state.fileQueue[1]);
    const fresh = { id: 9, selected: true };
    state.fileQueue.push(fresh);
    scope.settle([fresh]);
    assert.equal(fresh.selected, whole);
  }
  const { state, scope } = roll(2);
  scope.all();
  state.fileQueue.pop();
  scope.settle();
  assert.equal(scope.active, false, 'one photo is no selection');
});

test('an edit is what it changed, without what belongs to the frame', () => {
  const before = recipe();
  assert.equal(changesBetween(before, recipe(), 'coreExposure'), null);
  assert.deepEqual(changesBetween(before, recipe({ coreExposure: 12, repairStrokes: [{}], semanticMap: {} }), 'coreExposure'), { patch: { coreExposure: 12 } });
  // The base read again by a new film type stays with its frame; a sampled one is the roll's.
  const base = { r: 1, g: 2, b: 3 };
  assert.deepEqual(changesBetween(before, recipe({ filmType: 'bw', filmBase: base }), 'filmType'), { filmType: { filmType: 'bw', positiveMode: 'correct' } });
  assert.deepEqual(changesBetween(before, recipe({ filmBase: base }), 'filmBase'), { patch: { filmBase: base } });
  // An automatic balance is this frame's; one a person picked is not.
  assert.equal(changesBetween(before, recipe({ wbR: 1.2, wbAutoConfidence: 'high' }), 'coreExposure'), null);
  assert.equal(changesBetween(before, recipe({ wbR: 1.2, grayPointSampled: true }), 'whiteBalance').patch.wbR, 1.2);
  assert.deepEqual(changesBetween(before, recipe({ expiredEnabled: true, expiredBrightness: 4 }), 'colorCorrect'), { corrected: true });
});

const frameOf = (size, angle) => (Math.round(angle / 90) % 2 ? { width: size.height, height: size.width } : size);
const turnCrop = (crop, from, to, degrees) => (degrees === 90
  ? { left: from.height - crop.top - crop.height, top: crop.left, width: crop.height, height: crop.width }
  : { left: crop.top, top: from.width - crop.left - crop.width, width: crop.height, height: crop.width });

test('a turn is a turn on every photo, whatever way it lies', () => {
  const size = { width: 600, height: 400 }, tools = { frameOf, turnCrop };
  const crop = { left: 10, top: 20, width: 300, height: 200 };
  assert.deepEqual(reframed({ cropRegion: crop }, { turn: 90 }, size, tools), { cropRegion: { left: 180, top: 10, width: 200, height: 300 }, rotationAngle: 90, mirrored: false });
  assert.equal(reframed({ rotationAngle: 180, mirrored: true }, { turn: 90 }, size, tools).rotationAngle, 90, 'stored on the unmirrored base');
  assert.equal(reframed({ rotationAngle: 90 }, { turn: 90 }, size, tools).rotationAngle, 180);
  assert.deepEqual(reframed({ cropRegion: crop }, { mirrored: true }, size, tools).cropRegion, { left: 290, top: 20, width: 300, height: 200 });
  assert.equal(reframed({ mirrored: true }, { mirrored: true }, size, tools).mirrored, true);
});

function desk(count = 3) {
  const { state, current, scope } = roll(count);
  const live = () => current().settings;
  const calls = [];
  const shared = createSharedEdits({
    scope, current, read: source => structuredClone(source || live()), sizeOf: () => ({ width: 600, height: 400 }), frameOf, turnCrop,
    framing: () => ({ cropRegion: live().cropRegion, rotationAngle: live().rotationAngle, mirrored: live().mirrored, autoFrameMeta: live().autoFrameMeta }),
    keep: (entry, kept) => { entry.kept = kept; },
    correct: (item, on) => { calls.push([item.id, on]); item.settings = { ...item.settings, expiredEnabled: on }; },
    capture: items => items.map(item => [item, structuredClone(item.settings), structuredClone(item.pendingEdits)]),
    restore: frames => { for (const [item, settings, pending] of frames) { item.settings = settings && structuredClone(settings); if (pending) item.pendingEdits = structuredClone(pending); else delete item.pendingEdits; } },
  });
  return { state, scope, shared, calls, edit(label, change) { const entry = { label, settings: structuredClone(live()) }; shared.begin(entry); Object.assign(live(), change); shared.changed(); return entry; } };
}

test('the others follow the edit, and the step that undoes it knows how they were', () => {
  const d = desk();
  d.state.fileQueue[1].settings.coreContrast = 7;
  d.scope.all();
  const entry = d.edit('coreExposure', { coreExposure: 20 });
  assert.equal(d.shared.share(), 2);
  assert.equal(d.state.fileQueue[1].settings.coreExposure, 20);
  assert.equal(d.state.fileQueue[1].settings.coreContrast, 7, 'its own contrast stays');
  assert.equal(entry.kept[0][1].coreExposure, 0);
  // The same drag goes on, and comes back.
  Object.assign(d.state.fileQueue[0].settings, { coreExposure: 0 });
  d.shared.changed(); d.shared.share();
  assert.equal(d.state.fileQueue[1].settings.coreExposure, 0);
});

test('a crop goes to the others, what each scan shows does not', () => {
  const d = desk(), area = left => [[left, 0], [left + .3, 0], [left + .3, 1], [left, 1]].map(([x, y]) => ({ x, y }));
  const strip = left => ({ appliedMode: 'crop', pictures: [{ corners: area(left) }, { corners: area(left + .4) }], analysisArea: area(left) });
  d.state.fileQueue[0].settings.autoFrameMeta = strip(0);
  d.state.fileQueue[1].settings.autoFrameMeta = strip(.2);
  d.scope.all();
  d.edit('crop', { cropRegion: { left: 1, top: 2, width: 30, height: 20 }, autoFrameMeta: { ...strip(0), appliedMode: 'manual', imageArea: area(.1) } });
  d.shared.settle();
  const [, other, plain] = d.state.fileQueue.map(item => item.settings);
  assert.deepEqual([other.cropRegion.width, other.autoFrameMeta], [30, { ...strip(.2), appliedMode: 'manual', imageArea: area(.1) }]);
  assert.deepEqual(plain.autoFrameMeta, { appliedMode: 'manual', imageArea: area(.1) }, 'a photo of one picture gets no others');
});

test('a base picked by hand is for all; one measured again only takes the place of a picked one', () => {
  const d = desk(4), base = (r, method) => ({ r, g: 130, b: 80, method });
  d.state.fileQueue.forEach((item, i) => { item.settings.filmBase = base(200 + i, 'rebate'); });
  d.scope.toggle(d.state.fileQueue[1]); d.scope.toggle(d.state.fileQueue[2]);
  d.edit('filmBase', { filmBase: base(90, 'picked') });
  d.shared.settle();
  const held = () => d.state.fileQueue.map(item => item.settings.filmBase.r);
  assert.deepEqual(held(), [90, 90, 90, 203]);
  d.scope.all();
  d.edit('autoDetectBase', { filmBase: base(200, 'rebate') });
  d.shared.settle();
  assert.deepEqual(held(), [200, 200, 200, 203]);
});

test('whole scans: every photo shows its own, standing as it stands', () => {
  const d = desk(4), crop = { left: 20, top: 10, width: 300, height: 200 };
  const own = { appliedMode: 'crop', imageArea: [{ x: .1, y: .1 }], pictures: [{}, {}] };
  Object.assign(d.state.fileQueue[1].settings, { cropRegion: crop, rotationAngle: 91.4, mirrored: true, autoFrameMeta: own, semanticMap: {}, expiredAnalysis: {} });
  Object.assign(d.state.fileQueue[2].settings, { cropRegion: crop, rotationAngle: -.6 });
  Object.assign(d.state.fileQueue[3], { settings: null, pendingEdits: { rotationAngle: 180 } });
  d.scope.all();
  // The open photo showed all of its scan already.
  d.edit('restoreFullFrame', { cropRegion: null, rotationAngle: 0 });
  d.shared.settle();
  const [, turned, tilted, waiting] = d.state.fileQueue;
  const place = ({ cropRegion, rotationAngle, mirrored }) => [cropRegion, rotationAngle, mirrored];
  assert.deepEqual(place(turned.settings), [null, 90, true]);
  assert.deepEqual(turned.settings.autoFrameMeta, { ...own, appliedMode: 'none' });
  assert.deepEqual([turned.settings.semanticMap, turned.settings.expiredAnalysis], [null, null], 'measured on the crop');
  assert.deepEqual([...place(tilted.settings), tilted.settings.autoFrameMeta], [null, 0, false, null]);
  assert.deepEqual(place(waiting.pendingEdits), [null, 180, false]);
});

test('without a selection, and for a step of its own, nothing leaves the photo', () => {
  const d = desk();
  d.edit('coreExposure', { coreExposure: 20 });
  assert.equal(d.shared.share(), 0);
  d.scope.all();
  d.edit('dodgeBurn', { coreExposure: 30 });
  assert.equal(d.shared.share(), 0);
  assert.ok(d.state.fileQueue.slice(1).every(item => item.settings.coreExposure === 0));
});

test('photos without a recipe keep the edit until they have one', () => {
  const d = desk();
  d.state.fileQueue[2].settings = null;
  d.scope.all();
  d.edit('filmType', { filmType: 'bw' });
  d.shared.settle();
  assert.equal(d.state.fileQueue[2].pendingEdits.filmType, 'bw');
  assert.equal(d.state.fileQueue[2].filmTypeOverride.filmType, 'bw');
  assert.equal(d.state.fileQueue[1].settings.filmTypeSource, 'manual');
  d.edit('colorCorrect', { expiredEnabled: true });
  d.shared.settle();
  assert.deepEqual(d.calls, [[1, true], [2, true]]);
});

test('a slider commits its step when it is let go: the photo already has the new value', () => {
  const d = desk();
  d.scope.all();
  const entry = { label: 'coreExposure', settings: recipe() };
  d.state.fileQueue[0].settings.coreExposure = 33;
  d.shared.begin(entry);
  d.shared.settle();
  assert.equal(d.state.fileQueue[1].settings.coreExposure, 33);
});

test('a choice the open photo already had still reaches the others', () => {
  const d = desk();
  d.state.fileQueue[1].settings = recipe({ filmType: 'positive', rollFrame: { locked: true } });
  d.scope.all();
  d.edit('filmType', {});
  d.shared.include({ filmType: { filmType: 'color', positiveMode: 'correct' } });
  d.shared.settle();
  assert.equal(d.state.fileQueue[1].settings.filmType, 'color');
  assert.equal(d.state.fileQueue[1].settings.rollFrame, null, 'measured as another film');
});

test('colours for a photo without a recipe wait where a project keeps them', () => {
  const d = desk();
  d.state.fileQueue[1].settings = null;
  d.state.fileQueue[2].settings = null;
  d.state.fileQueue[2].pendingEdits = { coreExposure: 3 };
  d.scope.all();
  d.edit('coreExposure', { coreExposure: 20 });
  d.shared.settle();
  assert.equal(d.state.fileQueue[1].studioColors.coreExposure, 20);
  assert.equal(d.state.fileQueue[1].pendingEdits, undefined);
  assert.equal(d.state.fileQueue[2].pendingEdits.coreExposure, 20, 'an edit already waiting speaks last');
});

test('a crop is the same frame on every photo; its measurements are not', () => {
  const d = desk();
  d.state.fileQueue[1].settings.semanticMap = { sky: 1 };
  d.scope.all();
  const cropRegion = { left: 5, top: 6, width: 300, height: 200 };
  d.edit('crop', { cropRegion });
  d.shared.settle();
  assert.deepEqual(d.state.fileQueue[1].settings.cropRegion, cropRegion);
  assert.equal(d.state.fileQueue[1].settings.semanticMap, null);
});

test('a new edit, another photo or an export settles the one before', () => {
  const d = desk();
  d.scope.all();
  d.edit('coreExposure', { coreExposure: 20 });
  d.edit('coreContrast', { coreContrast: 5 });
  assert.equal(d.state.fileQueue[1].settings.coreExposure, 20);
  d.shared.settle();
  assert.equal(d.state.fileQueue[1].settings.coreContrast, 5);
  d.edit('coreExposure', { coreExposure: 40 });
  d.state.open = 1;
  d.shared.settle();
  assert.equal(d.state.fileQueue[2].settings.coreExposure, 20, 'the photo it was made on is no longer open');
});
