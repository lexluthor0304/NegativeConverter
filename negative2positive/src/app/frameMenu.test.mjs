import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { createFrameMenu } from './frameMenu.js';

const dom = createDom();
const restore = dom.install();
const { document, window, make } = dom;
const opener = make('button', { box: { left: 1400, top: 860, width: 30, height: 24 } });
document.body.append(opener);
const ran = [];
const { open, close } = createFrameMenu({
  itemsFor: item => (item.none ? [] : [{ label: 'Turn', run: () => ran.push('turn') }, null, { label: 'Leave out', disabled: true, run: () => ran.push('out') }, { label: 'Remove', run: () => ran.push('remove') }]),
  label: item => `More for ${item.name}`,
});
const menu = document.querySelector('.frame-menu');
menu.box = { left: 0, top: 0, width: 200, height: 120 };
const press = key => document.activeElement.fire('keydown', { key });

assert.equal(menu.hidden, true);
opener.focus();
open({ name: 'a.dng' }, opener);
assert.equal(menu.hidden, false);
assert.equal(menu.getAttribute('aria-label'), 'More for a.dng');
const buttons = menu.querySelectorAll('button');
assert.deepEqual(buttons.map(button => [button.textContent, button.disabled, button.getAttribute('role')]),
  [['Turn', false, 'menuitem'], ['Leave out', true, 'menuitem'], ['Remove', false, 'menuitem']]);
assert.equal(document.activeElement, buttons[0]);
// From the corner of the window it opens inward.
assert.deepEqual([menu.style.left, menu.style.top], ['1230px', '736px']);

// The arrows go around past what cannot be done, Escape goes back.
press('ArrowDown');
assert.equal(document.activeElement, buttons[2]);
press('ArrowDown');
assert.equal(document.activeElement, buttons[0]);
press('End');
assert.equal(document.activeElement, buttons[2]);
const escape = press('Escape');
assert.deepEqual([menu.hidden, document.activeElement, escape.stopped !== false], [true, opener, true], 'and nothing else hears it');

// Under the pointer.
open({ name: 'a.dng' }, { x: 300, y: 200 });
assert.deepEqual([menu.style.left, menu.style.top], ['300px', '200px']);
menu.querySelectorAll('button')[2].click();
assert.deepEqual([ran, menu.hidden], [['remove'], true]);
open({ none: true }, opener);
assert.equal(menu.hidden, true, 'nothing to offer, no menu');

// A press elsewhere, a scroll, another size and another window close it.
for (const leave of [() => document.body.fire('pointerdown'), () => document.body.fire('scroll'), () => window.run({ type: 'resize' }, false), () => window.run({ type: 'blur' }, false), () => close()]) {
  open({ name: 'a.dng' }, opener);
  assert.equal(menu.hidden, false);
  leave();
  assert.equal(menu.hidden, true);
}
open({ name: 'a.dng' }, opener);
menu.fire('pointerdown');
assert.equal(menu.hidden, false, 'a press in it does not');
restore();
console.log('frameMenu: entries, place, keys, and what closes it');
