import { isMonochromePositive } from './filmTypeOverride.js';
import { memberCorrection, rollCandidates, readMatch } from './rollMembership.js';
// Standalone Node test - run with:
// node negative2positive/src/app/expiredRollMatch.test.mjs
//
// The real main.js functions that keep a matched roll's record with its
// frames (docs/expired-film-rescue.md, "One correction for a roll"): a
// measurement landing for a frame of the roll takes the record, one of
// another film type does not, and unmatching removes it everywhere.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  aggregateExpiredRoll, analyzeExpiredFilm, attachExpiredRoll, defaultExpiredRescueParams, EXPIRED_RESCUE_DEFAULTS
} from '../pipeline/expiredRescue.js';

const source = readFileSync(new URL('./main.js', import.meta.url), 'utf8');
function functionSource(name) {
  const match = new RegExp(`^    (?:async )?function ${name}\\(`, 'm').exec(source);
  assert.ok(match, `${name} exists`);
  const end = source.indexOf('\n    }\n', match.index);
  return source.slice(match.index, end + 6);
}
const constSource = /^    const settingsInterpretation = .*$/m.exec(source);
assert.ok(constSource, 'settingsInterpretation exists');

// Frames of one aged roll: a neutral ramp under a cast, each with its own patch.
function frame(patch, gamma, cast = [0.06, -0.02, -0.04]) {
  const W = 96, H = 48, data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    const v = Math.pow(x / (W - 1), gamma);
    const rgb = y > 36 ? patch.map((c) => c / 255) : [v, v, v];
    for (let c = 0; c < 3; c++) data[o + c] = Math.round(255 * Math.max(0, Math.min(1, 0.12 + 0.8 * rgb[c] + cast[c])));
    data[o + 3] = 255;
  }
  return analyzeExpiredFilm({ width: W, height: H, data }, { borderBuffer: 0 });
}
const own = [frame([200, 60, 50], 0.9), frame([40, 90, 180], 1.2), frame([170, 150, 60], 1.0), frame([60, 140, 50], 1.1)];
for (const analysis of own) assert.ok(analysis, 'frame measured');
const roll = aggregateExpiredRoll(own);
assert.ok(roll && roll.frames === 4);
// A dark frame: on its own it is lifted, with the roll it takes the roll's brightness.
const night = { ...own[0], lumMedian: 0.2, leveledMedian: 0.1 };
assert.ok(defaultExpiredRescueParams(night).expiredBrightness > defaultExpiredRescueParams(attachExpiredRoll(night, roll)).expiredBrightness + 10);

const settingsOf = (analysis, extra = {}) => ({ filmType: 'positive', positiveMode: 'correct', ...EXPIRED_RESCUE_DEFAULTS, expiredEnabled: true, ...(analysis ? defaultExpiredRescueParams(analysis) : {}), expiredAnalysis: analysis, ...extra });
function harness() {
  const calls = [];
  const state = { ...settingsOf(attachExpiredRoll(own[0], roll)), fileQueue: [] };
  const open = { id: 'open', settings: structuredClone(settingsOf(attachExpiredRoll(own[0], roll))) };
  const stored = { id: 'stored', settings: settingsOf(attachExpiredRoll(own[1], roll)) };
  const unmeasured = { id: 'unmeasured', settings: settingsOf(null) };
  const other = { id: 'other', settings: settingsOf(own[2], { filmType: 'color' }) };
  const moved = { id: 'moved', settings: settingsOf(attachExpiredRoll(own[3], roll), { expiredBrightness: 33, expiredBrightnessUserOverride: true }) };
  state.fileQueue.push(open, stored, unmeasured, other, moved);
  const match = { id: 'a', interpretation: 'positive|correct', roll };
  for (const item of [open, stored, unmeasured, moved]) item.expiredMatch = match;
  const note = (name) => (...args) => { calls.push([name, ...args]); };
  const c = vm.createContext({
    state, structuredClone, console, isMonochromePositive, layerReading: () => '', memberCorrection, unmeasured, isDesktopBatchExportLocked: () => false, singleExportActive: false, EXPIRED_RESCUE_DEFAULTS, defaultExpiredRescueParams, attachExpiredRoll,
    cloneSettings: (settings) => structuredClone(settings),
    getCurrentQueueItem: () => open,
    persistCurrentFileSettings: () => { calls.push(['persist']); open.settings = structuredClone(Object.fromEntries(Object.entries(state).filter(([key]) => key !== 'fileQueue'))); },
    pushUndo: note('pushUndo'), syncAllSlidersFromState: note('sync'), markCurrentFileDirty: note('dirty'),
    schedulePreviewUpdate: note('preview'), scheduleFullUpdate: note('full'), updateExpiredRescueUI: note('ui'),
    updateFileListUI: note('list'), scheduleProjectRecovery: note('recovery'), showToast: note('toast'),
    getLocalizedText: (key, fallback) => fallback
  });
  vm.runInContext(`let expiredRollRunning = false;\n${constSource[0]}\n` + ['expiredInterpretation', 'matchedExpiredRollFor', 'applyExpiredAnalysisDefaults',
    'applyExpiredRollToOpenPhoto', 'applyExpiredRollToItem', 'changeExpiredRoll'].map(functionSource).join('\n'), c);
  return { c, state, calls, items: { open, stored, unmeasured, other, moved } };
}
const run = (h, code) => vm.runInContext(code, h.c);

// 1. A frame of the roll measured for the first time (opened later, or in an
//    export lane on a copy of its settings) takes the record from the queue.
{
  const h = harness();
  h.c.target = structuredClone(h.items.unmeasured.settings);
  h.c.analysis = structuredClone(night);
  run(h, 'applyExpiredAnalysisDefaults(target, analysis, {item: unmeasured})');
  assert.deepEqual(h.c.target.expiredAnalysis.roll, roll, 'the lane\'s measurement carries the roll\'s record');
  assert.equal(h.c.target.expiredBrightness, defaultExpiredRescueParams(attachExpiredRoll(night, roll)).expiredBrightness, 'and its strengths are the roll\'s');
  assert.equal(h.c.analysis.roll, undefined, 'the measurement handed in is not written to');
  // Without the open photo's record the stored frames still hand it on.
  h.state.expiredAnalysis = structuredClone(own[0]);
  h.items.open.settings.expiredAnalysis = structuredClone(own[0]);
  h.c.target = structuredClone(h.items.unmeasured.settings);
  run(h, 'applyExpiredAnalysisDefaults(target, analysis, {item: unmeasured})');
  assert.deepEqual(h.c.target.expiredAnalysis.roll, roll, 'from another frame of the queue');
}

// 2. The open photo measured again (a crop, Analyse again, the fog surface)
//    keeps the record its measurement carried; a first measurement of the
//    open photo takes the queue's.
{
  const h = harness();
  h.c.analysis = structuredClone(own[3]);
  run(h, 'applyExpiredAnalysisDefaults(state, analysis)');
  assert.deepEqual(h.state.expiredAnalysis.roll, roll);
  assert.deepEqual(attachExpiredRoll(h.state.expiredAnalysis, null), own[3], 'the new reading, the old record');
  h.state.expiredAnalysis = null;
  h.items.open.settings.expiredAnalysis = null;
  run(h, 'applyExpiredAnalysisDefaults(state, analysis)');
  assert.deepEqual(h.state.expiredAnalysis.roll, roll, 'a first measurement takes the roll\'s record');
}

// 3. Another film type, or another positive mode, is not of this roll.
{
  const h = harness();
  for (const patch of [{ filmType: 'color' }, { filmType: 'bw' }, { positiveMode: 'edit' }]) {
    h.c.target = { ...structuredClone(h.items.unmeasured.settings), ...patch };
    h.c.analysis = structuredClone(own[2]);
    run(h, 'applyExpiredAnalysisDefaults(target, analysis, {item: unmeasured})');
    assert.equal(h.c.target.expiredAnalysis.roll, undefined, `${JSON.stringify(patch)} stays on its own`);
  }
  h.items.unmeasured.expiredMatch = null;
  for (const item of h.state.fileQueue) if (item.settings.expiredAnalysis) item.settings.expiredAnalysis = attachExpiredRoll(item.settings.expiredAnalysis, null);
  h.state.expiredAnalysis = attachExpiredRoll(h.state.expiredAnalysis, null);
  h.c.target = structuredClone(h.items.unmeasured.settings);
  run(h, 'applyExpiredAnalysisDefaults(target, analysis, {item: unmeasured})');
  assert.deepEqual(h.c.target.expiredAnalysis, own[2], 'no record, no change');
}

// 4. Unmatching: one undo step, every frame of the film type on its own
//    again with its own strengths; a strength the user moved stays, a frame
//    of another film type is not touched.
{
  const h = harness();
  const otherBefore = structuredClone(h.items.other.settings);
  run(h, 'changeExpiredRoll(null)');
  assert.deepEqual(h.calls.filter(([name]) => name === 'pushUndo'), [['pushUndo', 'expiredRoll']]);
  assert.deepEqual(h.state.expiredAnalysis, own[0], 'the open photo is on its own');
  assert.equal(h.state.expiredBrightness, defaultExpiredRescueParams(own[0]).expiredBrightness);
  assert.deepEqual(h.items.stored.settings.expiredAnalysis, own[1]);
  assert.equal(h.items.stored.settings.expiredBrightness, defaultExpiredRescueParams(own[1]).expiredBrightness, 'automatic strengths follow');
  assert.equal(h.items.stored.status, 'pending');
  assert.deepEqual(h.items.moved.settings.expiredAnalysis, own[3]);
  assert.equal(h.items.moved.settings.expiredBrightness, 33, 'a strength the user moved stays');
  assert.deepEqual(h.items.other.settings, otherBefore);
  assert.equal(h.items.unmeasured.settings.expiredAnalysis, null);
  assert.ok(h.calls.some(([name]) => name === 'preview') && h.calls.some(([name]) => name === 'full'), 'the open photo is drawn again');
  // Nothing in the queue hands a record on any more.
  h.c.target = structuredClone(h.items.unmeasured.settings);
  h.c.analysis = structuredClone(own[2]);
  run(h, 'applyExpiredAnalysisDefaults(target, analysis, {item: unmeasured})');
  assert.equal(h.c.target.expiredAnalysis.roll, undefined);
  // A second press has nothing to remove.
  const undoCount = h.calls.filter(([name]) => name === 'pushUndo').length;
  run(h, 'changeExpiredRoll(null)');
  assert.equal(h.calls.filter(([name]) => name === 'pushUndo').length, undoCount);
}

// 5. Matching again with another record replaces the old one on a frame.
{
  const h = harness();
  const second = aggregateExpiredRoll([own[1], own[2], own[3]]);
  h.c.second = second;
  h.c.item = h.items.stored;
  run(h, 'applyExpiredRollToItem(item, second)');
  assert.deepEqual(h.items.stored.settings.expiredAnalysis.roll, second);
  assert.deepEqual(attachExpiredRoll(h.items.stored.settings.expiredAnalysis, null), own[1]);
  run(h, 'applyExpiredRollToOpenPhoto(second)');
  assert.deepEqual(h.state.expiredAnalysis.roll, second);
  assert.deepEqual(h.items.open.settings.expiredAnalysis.roll, second, 'the open photo is persisted with it');
}

console.log('expiredRollMatch.test.mjs passed');

{
  const h = harness();
  h.c.target = settingsOf(null);
  h.c.analysis = night;
  run(h, 'applyExpiredAnalysisDefaults(target, analysis)');
  assert.equal(h.c.target.expiredAnalysis.roll, undefined, 'no match by interpretation alone');
  const second = { id: 'b', expiredMatch: readMatch({ ...h.items.open.expiredMatch, id: 'b' }), settings: structuredClone(h.items.open.settings) };
  h.state.fileQueue.push(second);
  run(h, 'changeExpiredRoll(null)');
  assert.equal(second.expiredMatch.id, 'b');
  assert.deepEqual(second.settings.expiredAnalysis.roll, roll);
  assert.equal(h.items.unmeasured.expiredMatch, null);
  const a = { selected: true, importId: '1' };
  const queue = [a, { ...a, selected: false }, { ...a, importId: '2' }, { ...a, settings: { filmEdge: {filmName:'X'} } }, { ...a }];
  assert.deepEqual(rollCandidates(queue,a), [a, queue.at(-1)]);
  // The roll was just said to be a slide: the open photo stands so, its recipe in the queue not yet.
  const open = { selected: true, importId: '1', settings: { positiveMonochrome: false } }, other = { selected: true, importId: '1', settings: { positiveMonochrome: true } };
  assert.deepEqual(rollCandidates([open, other, { ...other }], open), [open]);
  assert.equal(rollCandidates([open, other, { ...other }], open, { positiveMonochrome: true, filmEdge: null }).length, 3);
}
