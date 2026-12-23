// The ring of a brush, the hand the space bar lends, and the steps of a brush's size.
import assert from 'node:assert/strict';
import { createDom, makeEvent } from './testDom.mjs';
import { brushStep, mountBrushRing, mountHand } from './brushPointer.js';

const dom = createDom(), restore = dom.install(), { document } = dom;
const timers = new Map();
const { setTimeout: laterKept, clearTimeout: dropKept } = globalThis;
globalThis.setTimeout = run => { timers.set(timers.size + 1, run); return timers.size; };
globalThis.clearTimeout = id => { timers.delete(id); };

const stage = dom.make('div', { id: 'stage' }), print = dom.make('canvas', { id: 'print' }), button = dom.make('button');
const ring = dom.make('div', { id: 'ring' });
stage.append(print, button, ring);
document.body.append(stage);
stage.box = { left: 100, top: 50, width: 800, height: 600 };
const pointer = (type, x, y, more = {}) => ({ type, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, bubbles: true, ...more });
const fire = (el, type, x, y, more) => el.fire(type, pointer(type, x, y, more));

// The ring.
let radius = 0;
const photo = { left: 200, top: 100, width: 600, height: 400 };
const brush = mountBrushRing({ ring, stage, radius: () => radius, photo: () => photo });
fire(print, 'pointermove', 400, 300);
assert.equal(ring.hidden, true, 'no brush, no ring');
radius = 12;
brush.draw();
assert.equal(ring.hidden, false, 'a brush that is taken up under the pointer shows at once');
assert.equal(ring.style.width, '24px');
assert.equal(ring.style.transform, 'translate(288px, 238px)', 'its middle is where the pointer is');
fire(print, 'pointermove', 410, 300);
assert.equal(ring.style.transform, 'translate(298px, 238px)');
fire(button, 'pointermove', 120, 60);
assert.equal(ring.hidden, true, 'not over a button that lies on the photo');
fire(print, 'pointermove', 400, 300);
stage.fire('pointerleave', pointer('pointerleave', 0, 0));
assert.equal(ring.hidden, true);
fire(print, 'pointermove', 400, 300, { pointerType: 'touch' });
assert.equal(ring.hidden, true, 'a finger has none');

// A size that is being tried stands in the middle of what is seen of the photo, for a moment.
radius = 20;
brush.tryOut();
assert.equal(ring.hidden, false);
assert.equal(ring.style.transform, 'translate(380px, 230px)');
Object.assign(photo, { left: -900, top: 100, width: 1800, height: 400 });
brush.tryOut();
assert.equal(timers.size, 1, 'one moment, from the last change');
assert.equal(ring.style.transform, 'translate(380px, 230px)', 'the photo reaches beyond the stage on both sides');
for (const run of timers.values()) run();
timers.clear();
assert.equal(ring.hidden, true);

// The hand.
let magnified = true;
const moved = [];
let taps = 0, changes = 0;
const hand = mountHand({ stage, magnified: () => magnified, move: (dx, dy) => moved.push([dx, dy]), tapped: () => { taps++; }, changed: () => { changes++; } });
const reached = [];
print.addEventListener('pointerdown', () => reached.push('down'));
print.addEventListener('pointermove', () => reached.push('move'));
fire(print, 'pointerdown', 300, 300);
fire(print, 'pointermove', 310, 300);
assert.deepEqual([reached.length, moved.length], [2, 0], 'without it the tool has the pointer');

hand.take();
assert.ok(hand.taken && stage.classList.contains('hand-out') && changes === 1);
reached.length = 0;
const down = fire(print, 'pointerdown', 300, 300);
assert.ok(down.defaultPrevented);
fire(print, 'pointermove', 320, 295);
fire(print, 'pointermove', 325, 290);
fire(print, 'pointermove', 900, 900, { pointerId: 2 });
assert.deepEqual(moved, [[20, -5], [5, -5]]);
assert.ok(stage.classList.contains('zoom-panning'));
const up = code => document.body.fire('keyup', { code });
up('KeyA');
assert.ok(hand.taken);
up('Space');
assert.ok(!hand.taken && !stage.classList.contains('hand-out'));
fire(print, 'pointermove', 330, 290);
assert.deepEqual(moved.at(-1), [5, 0], 'a drag that has begun goes on after the key');
fire(print, 'pointerup', 330, 290);
assert.ok(!stage.classList.contains('zoom-panning'));
assert.equal(taps, 0, 'the photo was moved: the key was the hand');
fire(print, 'pointermove', 340, 290);
assert.deepEqual([reached, moved.length], [['move', 'move'], 3], 'after it the tool has the pointer again');

// Let go without a drag, the key is what it always is.
hand.take();
up('Space');
assert.equal(taps, 1);
up('Space');
assert.equal(taps, 1, 'and only once');
// Another window takes the keyboard while it is held.
hand.take();
dom.window.run(makeEvent('blur'), false);
assert.deepEqual([hand.taken, taps], [false, 1]);
// The middle button is the hand at any time, a finger never, and a photo that is seen whole has nowhere to go.
fire(print, 'pointerdown', 10, 10, { button: 1 });
fire(print, 'pointermove', 15, 10);
fire(print, 'pointercancel', 15, 10);
assert.deepEqual(moved.at(-1), [5, 0]);
const count = moved.length;
hand.take();
fire(print, 'pointerdown', 10, 10, { pointerType: 'touch' });
fire(print, 'pointermove', 15, 10);
magnified = false;
fire(print, 'pointerdown', 10, 10);
fire(print, 'pointermove', 15, 10);
assert.equal(moved.length, count);

// Each press shows, small or large, and one back undoes one forth but for the rounding.
assert.deepEqual([1, 5, 8, 20, 40].map(size => brushStep(size, 1)), [2, 6, 9, 23, 46]);
assert.deepEqual([2, 5, 8, 23, 46].map(size => brushStep(size, -1)), [1, 4, 7, 20, 40]);

Object.assign(globalThis, { setTimeout: laterKept, clearTimeout: dropKept });
restore();
console.log('brush pointer: ring, hand and steps passed');
