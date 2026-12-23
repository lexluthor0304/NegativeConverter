// A tap while the dust found is shown: taken out where something is marked, marked where nothing is.
import assert from 'node:assert/strict';
import { dustTap, wandered } from './dustTap.js';

const width = 400, height = 300, mask = new Uint8Array(width * height);
for (let x = 100; x < 110; x++) mask[150 * width + x] = 255;
const mouse = { clientX: 50, clientY: 60, pointerType: 'mouse' };
const finger = { ...mouse, pointerType: 'touch' };
const tap = (x, y, more = {}) => dustTap({ mask, width, height, point: { x, y }, perPixel: 2, down: mouse, brushRadius: 10, ...more });

const at = (x, y) => ({ x, y });
assert.deepEqual(tap(104, 150), { mode: 'restore', point: at(104, 150), brushRadius: 0 });
assert.deepEqual(tap(104, 156), { mode: 'restore', point: at(104, 150), brushRadius: 0 }, 'three pixels of the screen beside it');
assert.deepEqual(tap(104, 158), { mode: 'speck', point: at(104, 158), brushRadius: 16 });
assert.deepEqual(tap(104, 158, { down: finger }), { mode: 'restore', point: at(104, 150), brushRadius: 0 }, 'a finger is less exact');
assert.deepEqual(tap(300, 40, { down: finger }), { mode: 'speck', point: at(300, 40), brushRadius: 28 });
// Zoomed in to four pixels of the screen a pixel, the same distances cover less of the photo.
assert.deepEqual(tap(104, 152, { perPixel: 0.25 }), { mode: 'speck', point: at(104, 152), brushRadius: 2 });
// Shift only takes out, whatever the brush touches.
assert.deepEqual(tap(104, 159, { erase: true }), { mode: 'restore', point: at(104, 159), brushRadius: 10 });
assert.equal(tap(300, 40, { erase: true }), null);

assert.equal(wandered(mouse, { clientX: 52, clientY: 62 }), false);
assert.equal(wandered(mouse, { clientX: 54, clientY: 60 }), true);
assert.equal(wandered(finger, { clientX: 57, clientY: 66 }), false);
assert.equal(wandered(finger, { clientX: 50, clientY: 71 }), true);
console.log('dustTap.test.mjs passed');
