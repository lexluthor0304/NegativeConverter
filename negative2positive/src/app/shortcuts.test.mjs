// The keys: which press is which command, what a field or a button keeps for itself, and what a tooltip says.
import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { keyLabel, mountShortcuts, pressed, showKeys } from './shortcuts.js';

const dom = createDom(), restore = dom.install(), { document } = dom;
const press = (key, more = {}) => ({ key, code: key === ' ' ? 'Space' : `Key${key.toUpperCase()}`, ...more });

// One name, two keyboards.
assert.ok(pressed(press('e', { metaKey: true }), 'mod+e', { mac: true }));
assert.ok(!pressed(press('e', { ctrlKey: true }), 'mod+e', { mac: true }), 'Control on a Mac moves the cursor');
assert.ok(pressed(press('e', { ctrlKey: true }), 'mod+e', { mac: false }));
assert.ok(!pressed(press('e', { metaKey: true }), 'mod+e', { mac: false }));
assert.ok(pressed(press('Z', { metaKey: true, shiftKey: true }), 'mod+shift+z', { mac: true }));
assert.ok(!pressed(press('Z', { metaKey: true, shiftKey: true }), 'mod+z', { mac: true }), 'redo is not undo');
assert.ok(!pressed(press('g', { altKey: true }), 'g', { mac: true }));
// '+' and '[' need Shift or not by the keyboard; they are the same key to a person.
assert.ok(pressed(press('+', { shiftKey: true }), '+', { mac: true }) && pressed(press('+'), '+', { mac: true }));
assert.ok(pressed(press(' '), 'Space', { mac: true }) && !pressed(press(' ', { shiftKey: true }), 'Space', { mac: true }));
assert.equal(keyLabel('mod+shift+z', { mac: true }), '⇧⌘Z');
assert.equal(keyLabel('mod+shift+z', { mac: false }), 'Ctrl Shift Z');
assert.equal(keyLabel('Space', { mac: true, language: 'zh' }), '空格');
assert.equal(keyLabel('-', { mac: true }), '−');

// What the app does with them.
const ran = [];
let busy = null, dialog = false;
const list = [
  { id: 'find', keys: ['mod+k', '?'], typing: true },
  { id: 'next', keys: ['ArrowRight'], repeat: true },
  { id: 'crop', title: 'crop', button: 'cropBtn', keys: ['r'] },
  { id: 'compare', keys: ['Space'] },
  { id: 'apply', keys: ['Enter'] },
  { id: 'dust', keys: ['d'], input: {}, pressed: { on: 'toggle' } },
  { id: 'about', title: 'about' },
];
const commands = {
  list: () => list, whyNot: id => (busy === id ? 'It is busy.' : null),
  run: async (id, input) => { ran.push(Object.keys(input).length ? [id, input] : id); if (id === 'about') throw new Error('no'); },
};
const slider = dom.make('input', { type: 'range' }), words = dom.make('input', { type: 'text' }), box = dom.make('input', { type: 'checkbox' });
const cropBtn = dom.make('button', { id: 'cropBtn' }, 'Crop');
document.body.append(slider, words, box, cropBtn);
let unmount = mountShortcuts({ commands, blocked: () => dialog, target: document, mac: true });
const key = (name, { on = document.body, ...more } = {}) => { ran.length = 0; const event = on.fire('keydown', press(name, more)); return [ran.slice(), event.defaultPrevented]; };

assert.deepEqual(key('r'), [['crop'], true]);
assert.deepEqual(key('d'), [[['dust', { on: 'toggle' }]], true], 'a key can say how');
assert.deepEqual(key('x'), [[], false], 'the page keeps what is not ours');
// A key two commands have is the first one's that can do something now.
list.unshift({ id: 'brush_smaller', keys: ['r'], repeat: true });
{
  const undo = mountShortcuts({ commands, target: document, mac: true });
  unmount();
  assert.deepEqual(key('r'), [['brush_smaller'], true]);
  busy = 'brush_smaller';
  assert.deepEqual(key('r'), [['crop'], true]);
  busy = null;
  undo();
  list.shift();
  unmount = mountShortcuts({ commands, blocked: () => dialog, target: document, mac: true });
}
// Somebody writes.
assert.deepEqual(key('r', { on: words }), [[], false]);
assert.deepEqual(key('k', { on: words, metaKey: true }), [['find'], true], 'but looking for something works from there');
assert.deepEqual(key('?', { on: words }), [[], false], 'a question mark is one there');
assert.deepEqual(key('?', { shiftKey: true }), [['find'], true]);
// The arrows belong to a slider, and to nothing else.
assert.deepEqual(key('ArrowRight', { on: slider }), [[], false]);
assert.deepEqual(key('ArrowRight', { on: box }), [['next'], true]);
assert.deepEqual(key('r', { on: slider }), [['crop'], true], 'a letter works after a slider was moved');
// Space presses a button that was reached with the keyboard; one that was clicked gives it back.
cropBtn.focus();
assert.deepEqual(key(' ', { on: cropBtn }), [[], false]);
document.byPointer = true;
assert.deepEqual(key(' ', { on: cropBtn }), [['compare'], true]);
assert.notEqual(document.activeElement, cropBtn, 'and does not press it when the key comes up');
document.byPointer = false;
// Held down: only what is meant to go on goes on.
assert.deepEqual(key('ArrowRight', { repeat: true }), [['next'], true]);
assert.deepEqual(key('r', { repeat: true }), [[], true]);
// Not now: a letter goes on to the page, a command key does not become the browser's.
busy = 'crop';
assert.deepEqual(key('r'), [[], false]);
busy = 'find';
assert.deepEqual(key('k', { metaKey: true }), [[], true]);
busy = null;
dialog = true;
assert.deepEqual(key('r'), [[], false], 'a dialog has the keys');
dialog = false;
assert.deepEqual(key('r', { isComposing: true }), [[], false], 'and so has an input method');

// The tooltip names the key once, whatever was there.
showKeys({ commands, text: name => ({ crop: '裁切' })[name], language: 'zh' });
assert.equal(cropBtn.title, `裁切（R）`);
assert.equal(cropBtn.getAttribute('aria-keyshortcuts'), 'r');
showKeys({ commands, text: () => 'Crop', language: 'en' });
assert.equal(cropBtn.title, 'Crop (R)');

unmount();
assert.deepEqual(key('r'), [[], false]);
restore();
console.log('ok: a key is one command, and a field, a slider, a button and a dialog keep their own');
