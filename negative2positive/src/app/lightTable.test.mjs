import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createDom } from './testDom.mjs';
import { mountLightTable } from './lightTable.js';

function table({ calm = false, complete = true } = {}) {
  const dom = createDom();
  dom.Element.prototype.decode = async () => {};
  dom.document.readyState = complete ? 'complete' : 'loading';
  dom.window.matchMedia = () => ({ matches: calm });
  dom.window.requestAnimationFrame = run => run();
  const slider = dom.make('input', { class: 'table-loupe-at', type: 'range' });
  const view = dom.make('div', { class: 'table-loupe-view' }), loupe = dom.make('div', { class: 'table-loupe' }, view);
  const root = dom.make('div', { class: 'light-table' }, dom.make('div', { class: 'film-strip', box: { left: 100, top: 50, width: 580, height: 175 } }), loupe, slider);
  dom.document.body.append(root);
  mountLightTable(root, { document: dom.document, window: dom.window });
  return { ...dom, root, slider, view, loupe, at: () => [root.style.getPropertyValue('--at-x'), root.style.getPropertyValue('--at-y')] };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

// The loupe slides onto the middle frame once its print is there, a single time.
{
  const f = table();
  assert.deepEqual(f.at(), ['calc(26.00 * var(--mm))', 'calc(17.50 * var(--mm))']);
  await settle();
  assert.deepEqual([f.at()[0], f.root.dataset.gliding], ['calc(58.00 * var(--mm))', '']);
  assert.equal(f.slider.value, '50');
  f.loupe.fire('transitionend');
  assert.equal(f.root.dataset.gliding, undefined);
  const prints = f.view.querySelectorAll('img');
  assert.deepEqual(prints.map(image => image.style.getPropertyValue('--frame')), ['1', '0', '2'], 'the frame it rests on first');
  for (const image of prints) assert.ok(existsSync(new URL(image.src)), image.src);
}
// Without motion it is there at once.
{
  const f = table({ calm: true });
  await settle();
  assert.deepEqual([f.at()[0], f.root.dataset.gliding], ['calc(58.00 * var(--mm))', undefined]);
}
// It follows a pointer or the slider, stays on the strip, and then no longer moves by itself.
{
  const f = table({ complete: false });
  f.root.fire('pointermove', { pointerType: 'mouse', clientX: 100 + 5 * 96, clientY: 50 + 5 * 12 });
  assert.deepEqual(f.at(), ['calc(96.00 * var(--mm))', 'calc(12.00 * var(--mm))']);
  f.root.fire('pointerdown', { pointerType: 'touch', clientX: 0, clientY: 0 });
  assert.deepEqual(f.at(), ['calc(6.00 * var(--mm))', 'calc(10.00 * var(--mm))']);
  f.window.run({ type: 'load' }, false);
  await settle();
  assert.deepEqual(f.at(), ['calc(6.00 * var(--mm))', 'calc(10.00 * var(--mm))']);
  f.slider.value = '100';
  f.slider.fire('input');
  assert.equal(f.at()[0], 'calc(116.00 * var(--mm))');
}
console.log('lightTable: the loupe glides once, follows pointer and slider, keeps to the strip');
