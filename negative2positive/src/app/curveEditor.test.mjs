// The curves by hand: a press adds a point, a drag moves it, out of the box takes it away, the keys do
// the same, and each of these is one step to undo.
import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { mountCurveEditor } from './curveEditor.js';
import { getCurvePresetPoints } from './curveMath.js';

const dom = createDom(), restore = dom.install(), { document } = dom;
const canvas = dom.make('canvas', { id: 'curveCanvas', tabindex: '0' });
const noop = () => {};
canvas.getContext = () => new Proxy({}, { get: (target, name) => target[name] ?? noop, set: (target, name, value) => { target[name] = value; return true; } });
Object.assign(canvas, { width: 0, height: 0 });
// 200 px of curve inside a margin of 9: one step of the curve is 200 / 255 px.
canvas.box = { left: 100, top: 100, right: 318, bottom: 318, width: 218, height: 218 };
canvas.getBoundingClientRect = () => canvas.box;
canvas.setPointerCapture = noop;
const tabs = ['all', 'r', 'g', 'b'].map(name => dom.make('button', { class: 'curve-tab', 'data-channel': name }));
const preset = dom.make('button', { class: 'curve-preset-btn', 'data-preset': 'sCurve' });
document.body.append(canvas, ...tabs, preset, dom.make('button', { id: 'resetCurveBtn' }));

const state = { curvePoints: {}, curves: {} };
const straight = () => { for (const name of ['r', 'g', 'b']) { state.curvePoints[name] = getCurvePresetPoints('linear'); state.curves[name] = new Uint8Array(256).map((_, i) => i); } };
straight();
let steps = [], full = 0;
const editor = mountCurveEditor({
  state, uiDebugCounters: { curveCanvasResizes: 0 }, pushUndo: label => steps.push(label), captureSnapshot: label => label, commitUndoSnapshot: label => steps.push(label),
  markCurrentFileDirty: noop, scheduleFullUpdate: () => full++, schedulePreviewUpdate: noop, invalidateCurveTexture: noop,
  beginPreviewTierSession: noop, touchPreviewTierSession: noop, endPreviewTierSession: noop
});
editor.renderCurve();

let clock = 0;
const spot = (x, y) => ({ clientX: 109 + x / 255 * 200, clientY: 309 - y / 255 * 200 });
const point = (type, x, y, more = {}) => canvas.fire(type, { pointerId: 1, pointerType: 'mouse', button: 0, timeStamp: clock += 20, ...spot(x, y), ...more });
const key = (name, more = {}) => canvas.fire('keydown', { key: name, timeStamp: clock += 50, ...more });
const curve = (name = 'r') => state.curvePoints[name].map(({ x, y }) => [x, y]);
const begin = () => { steps = []; full = 0; clock += 5000; };

begin();
point('pointerdown', 128, 160); point('pointermove', 128, 190); point('pointerup', 128, 190);
assert.deepEqual(curve(), [[0, 0], [128, 190], [255, 255]]);
assert.deepEqual([curve('g'), curve('b')], [curve(), curve()], 'the first curve is for all three');
assert.equal(state.curves.r[128], 190);
assert.deepEqual([steps, full], [['curveEdit'], 1], 'one step to undo, one full render');

begin();
point('pointerdown', 128, 190); point('pointerup', 128, 190);
assert.deepEqual([steps, full], [[], 0], 'a press on a point changes nothing');
begin();
point('pointerdown', 128, 190); point('pointermove', 128, 190, { clientX: 400 }); point('pointerup', 128, 190, { clientX: 400 });
assert.deepEqual([curve(), steps], [[[0, 0], [255, 255]], ['curveEdit']], 'let go outside, the point is gone');
begin();
point('pointerdown', 0, 0); point('pointermove', 0, 0, { clientX: 20 }); point('pointerup', 0, 0, { clientX: 20 });
assert.equal(curve().length, 2, 'the ends stay');

// Twice on a point, and it is gone; a finger may miss it by more than the pointer.
begin();
point('pointerdown', 60, 90); point('pointerup', 60, 90);
begin();
const finger = { pointerType: 'touch' };
point('pointerdown', 60 + 18, 90, finger); point('pointerup', 60 + 18, 90, finger);
point('pointerdown', 60 + 18, 90, finger);
assert.deepEqual([curve(), steps], [[[0, 0], [255, 255]], ['curvePointDelete']]);
point('pointerup', 60 + 18, 90, finger);
// A second finger does not take over the first one's point.
begin();
point('pointerdown', 100, 100); point('pointerdown', 200, 20, { pointerId: 2 }); point('pointermove', 200, 20, { pointerId: 2 }); point('pointerup', 200, 20, { pointerId: 2 });
point('pointerup', 100, 100);
assert.deepEqual(curve(), [[0, 0], [100, 100], [255, 255]]);

// The same from the keyboard: choose, move, add, take away; quick presses are one step.
begin();
canvas.focus();
key('ArrowLeft'); key('ArrowLeft'); key('ArrowRight');
for (let i = 0; i < 5; i++) key('ArrowUp');
key('ArrowUp', { shiftKey: true });
assert.deepEqual([curve(), steps], [[[0, 0], [100, 115], [255, 255]], ['curveEdit']]);
begin();
assert.equal(key('Enter').defaultPrevented, true);
assert.deepEqual([curve().length, steps], [4, ['curveEditAdd']]);
key('Delete');
assert.deepEqual([curve(), steps], [[[0, 0], [100, 115], [255, 255]], ['curveEditAdd', 'curvePointDelete']]);
key('ArrowLeft'); key('ArrowLeft'); key('Delete');
assert.equal(curve().length, 3, 'an end cannot be taken away');
assert.equal(key('z', { metaKey: true }).defaultPrevented, false, 'undo is the app’s');

// One channel by itself, and then all three again: what was done to one stays under it.
begin();
document.getElementById('resetCurveBtn').click();
assert.deepEqual([curve(), curve('b'), steps], [[[0, 0], [255, 255]], [[0, 0], [255, 255]], ['curveReset']]);
tabs[1].click();
point('pointerdown', 128, 200); point('pointerup', 128, 200);
assert.deepEqual([curve('r').length, curve('g').length], [3, 2]);
const red = state.curves.r[128];
tabs[0].click();
point('pointerdown', 200, 150); point('pointerup', 200, 150);
assert.ok(state.curves.r[128] < red && state.curves.r[128] > state.curves.g[128], 'all go down, red stays above');
begin();
preset.click();
assert.deepEqual(steps, ['curvePreset']);
restore();
console.log('ok: curves are made with the pointer, a finger or the keys, one step to undo each');
