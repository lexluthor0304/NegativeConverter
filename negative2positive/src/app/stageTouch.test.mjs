// What fingers do on the photo: move it, magnify it, tap it, turn to the next one, and leave the tools alone.
import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { mountStageTouch } from './stageTouch.js';

const dom = createDom();
const print = dom.make('div', { class: 'print' }), button = dom.make('button', { id: 'zoomIn' });
const canvas = dom.make('canvas', {});
print.append(canvas);
const stage = dom.make('div', {}, print, button);
dom.document.body.append(stage);

const view = { zoom: 1, x: 0, y: 0, tool: '', roll: true };
let did = [];
mountStageTouch(stage, {
  print, tool: () => view.tool, zoom: () => view.zoom,
  zoomAt: (zoom, x, y) => { view.zoom = Math.max(1, zoom); did.push(['zoom', Math.round(view.zoom * 100) / 100, x, y]); },
  panBy: (x, y) => { view.x += x; view.y += y; },
  toFit: () => { view.zoom = 1; did.push(['fit']); },
  toggle: (x, y) => did.push(['toggle', x, y]), dropStroke: () => did.push(['drop']),
  sample: (target, x, y) => did.push(['sample', target, x, y]), canTurn: () => view.roll, turn: by => did.push(['turn', by])
});

let clock = 0;
function finger(type, id, x, y, { on = canvas, pointerType = 'touch' } = {}) {
  return on.fire(type, { pointerId: id, pointerType, clientX: x, clientY: y, timeStamp: clock });
}
const reset = (state = {}) => { Object.assign(view, { zoom: 1, x: 0, y: 0, tool: '', roll: true }, state); did = []; clock += 5000; };

// Two fingers magnify where they are, and the photo goes along with them.
reset();
finger('pointerdown', 1, 100, 100);
assert.equal(finger('pointerdown', 2, 200, 100).defaultPrevented, true);
finger('pointermove', 2, 300, 100);
assert.deepEqual(did, [['zoom', 2, 200, 100]], 'twice as far apart is twice as large, about the middle');
assert.deepEqual([view.x, view.y], [50, 0], 'whose way the photo goes');
finger('pointerup', 2, 300, 100);
finger('pointermove', 1, 120, 130);
assert.deepEqual([view.x, view.y], [70, 30], 'the finger that stays moves the photo on');
did = [];
finger('pointerup', 1, 120, 130);
assert.ok(!did.some(([what]) => what === 'toggle' || what === 'turn'), 'and is no tap when it goes');

// Let go next to the whole photo: the whole photo.
reset({ zoom: 2 });
finger('pointerdown', 1, 100, 100); finger('pointerdown', 2, 300, 100);
finger('pointermove', 2, 202, 100);
finger('pointerup', 1, 100, 100); finger('pointerup', 2, 202, 100);
assert.ok(did.some(([what]) => what === 'fit') && view.zoom === 1);

// One finger moves a magnified photo and turns no page.
reset({ zoom: 3 });
finger('pointerdown', 1, 200, 200);
finger('pointermove', 1, 205, 200);
assert.equal(view.x, 0, 'a finger that has hardly moved moves nothing');
finger('pointermove', 1, 100, 180);
finger('pointerup', 1, 100, 180);
assert.deepEqual([view.x, view.y, did], [-100, -20, []]);

// The whole photo: a swipe turns to its neighbour, a short or a slanted one does not.
const swipe = (dx, dy = 0) => {
  finger('pointerdown', 1, 200, 200);
  finger('pointermove', 1, 200 + dx / 2, 200 + dy / 2);
  const shown = print.style.translate;
  finger('pointermove', 1, 200 + dx, 200 + dy);
  finger('pointerup', 1, 200 + dx, 200 + dy);
  return shown;
};
reset();
assert.equal(swipe(-120), '-24px', 'the photo gives way');
assert.deepEqual(did, [['turn', 1]]);
assert.equal(print.style.translate, '', 'and stands where it stood');
reset(); swipe(120); assert.deepEqual(did, [['turn', -1]]);
reset(); swipe(40); assert.deepEqual(did, [], 'too short');
reset(); swipe(60, 90); assert.deepEqual(did, [], 'too steep');
reset({ roll: false }); swipe(-120); assert.deepEqual(did, [], 'there is no other photo');
reset();
finger('pointerdown', 1, 200, 200); finger('pointermove', 1, 100, 200); finger('pointercancel', 1, 100, 200);
assert.deepEqual([did, print.style.translate], [[], ''], 'a swipe the system took away turns nothing');

// A double tap, once, whatever the engine makes of it.
reset();
const tap = (x, y) => { finger('pointerdown', 1, x, y); clock += 60; finger('pointerup', 1, x, y); clock += 100; };
tap(150, 150);
assert.deepEqual(did, [], 'one tap is nothing');
tap(156, 148);
assert.deepEqual(did, [['toggle', 156, 148]]);
let clicks = 0;
stage.addEventListener('dblclick', () => clicks++);
finger('dblclick', 1, 156, 148);
assert.equal(clicks, 0, 'its double click is the same tap');
clock += 5000;
finger('dblclick', 1, 156, 148);
assert.equal(clicks, 1, 'a double click of the mouse goes through');
reset(); tap(150, 150); clock += 1000; tap(150, 150); assert.deepEqual(did, [], 'two slow taps are two taps');
reset(); tap(50, 50); tap(250, 150); assert.deepEqual(did, [], 'and so are two far apart');

// The tools keep their finger. Two magnify under a brush, whose stroke was the first of them.
reset({ tool: 'brush' });
let painted = 0;
canvas.addEventListener('pointerdown', () => painted++);
swipe(-120); tap(100, 100); tap(100, 100);
assert.deepEqual([did, painted], [[], 3]);
finger('pointerdown', 1, 100, 100);
finger('pointerdown', 2, 200, 100);
assert.deepEqual([did, painted], [[['drop']], 4], 'the second finger paints nothing');
finger('pointermove', 2, 300, 100);
assert.deepEqual(did.at(-1), ['zoom', 2, 200, 100]);
finger('pointerup', 1, 100, 100); finger('pointerup', 2, 300, 100);
reset({ tool: 'crop' });
finger('pointerdown', 1, 100, 100); finger('pointerdown', 2, 200, 100); finger('pointermove', 2, 300, 100);
finger('pointerup', 1, 100, 100); finger('pointerup', 2, 300, 100);
assert.deepEqual(did, [], 'the crop has all fingers to itself');
// Picking a colour: the finger looks for the spot, and lifting it takes the spot. A tap is a click already.
reset({ tool: 'sample' });
swipe(-120, 30);
assert.deepEqual(did, [['sample', canvas, 80, 230]]);
reset({ tool: 'sample' }); tap(100, 100); assert.deepEqual(did, []);

// The mouse, the pen and the buttons over the photo are none of its business.
reset();
finger('pointerdown', 1, 200, 200, { pointerType: 'mouse' }); finger('pointermove', 1, 50, 200, { pointerType: 'mouse' }); finger('pointerup', 1, 50, 200, { pointerType: 'mouse' });
finger('pointerdown', 1, 200, 200, { on: button }); finger('pointerup', 1, 200, 200, { on: button });
finger('pointerdown', 1, 200, 200, { on: button }); finger('pointerup', 1, 200, 200, { on: button });
assert.deepEqual(did, []);

// The pinch of a trackpad where WebKit has its own events for it.
const gesture = (type, scale) => stage.fire(type, { scale, clientX: 10, clientY: 20, timeStamp: clock });
reset({ zoom: 2 });
assert.ok(gesture('gesturestart', 1).defaultPrevented, 'the page itself is not magnified');
gesture('gesturechange', 1.5); gesture('gestureend', 1.5);
assert.deepEqual(did, [['zoom', 3, 10, 20]]);
reset();
finger('pointerdown', 1, 0, 0); finger('pointerdown', 2, 100, 0);
did = [];
gesture('gesturestart', 1); gesture('gesturechange', 2);
assert.deepEqual(did, [], 'fingers on the glass are counted once');
console.log('ok: fingers move, magnify and turn the photo, and leave the tools their own');
