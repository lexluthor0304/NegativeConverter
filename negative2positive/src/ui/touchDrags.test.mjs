// Which moving fingers the page takes for itself, and which it leaves to the browser.
import assert from 'node:assert/strict';
import { createDom } from '../app/testDom.mjs';
import { takeTouchDrags } from './touchDrags.js';

function surface(options) {
  const { make, document } = createDom();
  const canvas = make('canvas', {}), button = make('button', {});
  const element = make('div', {}, canvas, button);
  document.body.append(element);
  takeTouchDrags(element, options);
  const touch = (type, x, y, { on = canvas, cancelable = true } = {}) =>
    on.fire(type, { cancelable, changedTouches: [{ clientX: x, clientY: y }] }).defaultPrevented;
  return { button, touch };
}

// A tap that wanders stays a tap; a drag is the page's from there on, back to where it began too.
{
  const { touch } = surface();
  assert.equal(touch('touchstart', 100, 100), false, 'a finger that comes down is left alone: it may tap');
  assert.equal(touch('touchmove', 106, 94), false);
  assert.equal(touch('touchmove', 100, 111), true);
  assert.equal(touch('touchmove', 101, 101), true);
  assert.equal(touch('touchstart', 300, 300), false, 'the next one is a new one');
  assert.equal(touch('touchmove', 301, 300), false);
}
// What the browser no longer lets go is not asked for, and a control keeps its own touches.
{
  const { touch, button } = surface();
  touch('touchstart', 0, 0);
  assert.equal(touch('touchmove', 50, 0, { cancelable: false }), false);
  touch('touchstart', 0, 0, { on: button });
  assert.equal(touch('touchmove', 50, 0, { on: button }), false);
}
// Along the strip of film to the side is the loupe's; up and down scrolls the page, however it goes on.
{
  const { touch } = surface({ sideways: true });
  touch('touchstart', 0, 0);
  assert.equal(touch('touchmove', 20, 5), true);
  assert.equal(touch('touchmove', 20, 60), true);
  touch('touchstart', 0, 0);
  assert.equal(touch('touchmove', 5, 20), false);
  assert.equal(touch('touchmove', 90, 20), false);
}
console.log('touchDrags: a drag is the page\'s, a tap and a scroll are the browser\'s');
