import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { cardEntries, createFinder, findEntries, menuEntries } from './finder.js';

const dom = createDom();
const restore = dom.install();
const { document, make } = dom;
const wait = () => new Promise(resolve => setTimeout(resolve, 2));

// ---- the window ----
{
  const ran = [];
  const all = [
    { title: '导出', also: ['Export'], keys: '⌘E', run: () => ran.push('export') },
    { title: '撤销', also: ['Undo'], disabled: true, run: () => ran.push('undo') },
    { title: '亮度', also: ['Brightness'], within: '印相', run: () => ran.push('brightness') },
  ];
  const finder = createFinder({ entries: () => all, text: key => ({ findNone: '没有找到' })[key] || key });
  assert.equal(finder.open, false);
  finder.show();
  const dialog = document.querySelector('.finder'), input = dialog.querySelector('input'), list = dialog.querySelector('ul');
  const titles = () => list.children.map(row => row.children[0].textContent);
  const press = key => input.fire('keydown', { key });
  assert.equal(document.activeElement, input);
  assert.deepEqual(titles(), ['导出'], 'with nothing typed: what can be done now');
  assert.equal(list.children[0].querySelector('kbd').textContent, '⌘E');
  const type = text => { input.value = text; input.fire('input'); };
  type('o');
  type('br');
  assert.deepEqual(titles(), ['亮度'], 'by its English name');
  assert.equal(list.children[0].querySelector('small').textContent, '印相');
  assert.equal(input.getAttribute('aria-activedescendant'), list.children[0].id);
  press('Enter');
  assert.equal(finder.open, false);
  assert.deepEqual(ran, [], 'once this press is over');
  await wait();
  assert.deepEqual(ran, ['brightness']);

  // The arrows go around; what cannot be done stays, and does nothing.
  finder.show();
  type('');
  type('销');
  press('ArrowDown');
  assert.equal(list.children[0].getAttribute('aria-selected'), 'true');
  press('Enter');
  await wait();
  assert.deepEqual([finder.open, ran.length], [true, 1]);
  type('zzz');
  assert.deepEqual([titles(), dialog.querySelector('p').hidden, dialog.querySelector('p').textContent], [[], false, '没有找到']);
  press('Enter');
  assert.equal(finder.open, true);
  dialog.click();
  assert.equal(finder.open, false, 'a press beside it');
}

// ---- what a menu folds away ----
{
  const label = (text, control) => { const name = make('label', {}, make('span', { text })); control.labels = [name]; return [name, control]; };
  const quality = make('input', { id: 'jpegQuality', type: 'range' });
  const menu = make('div', {},
    make('button', { text: 'Download' }),
    make('details', { id: 'settings' }, make('summary', {}, make('span', { text: 'Settings' }), make('small', { text: 'JPEG, 92' })), ...label('Quality', quality), make('a', { href: 'x', text: 'About formats' })),
    make('details', { hidden: true }, make('summary', { text: 'Gone' }), make('button', { text: 'Never' })));
  document.body.append(menu);
  let opened = 0;
  const entries = menuEntries(menu, { open: () => { opened++; }, within: 'Export', english: () => 'Quality' });
  assert.deepEqual(entries.map(entry => [entry.title, entry.within]), [['Quality', 'Export / Settings'], ['About formats', 'Export / Settings']]);
  entries[0].run();
  assert.deepEqual([opened, menu.querySelector('details').open, document.activeElement], [1, true, quality], 'it opens where it is');
}

// ---- the grey card ----
{
  const slider = make('input', { id: 'coreExposure', type: 'range' });
  const name = make('label', {}, make('span', { text: 'Brightness' }));
  slider.labels = [name];
  const base = make('button', { id: 'autoDetectBtn', text: 'Measure again' });
  const drawer = make('details', { id: 'studioFilmBase' }, make('summary', {}, make('span', { text: 'Orange mask' })), base);
  const away = make('div', { hidden: true }, make('button', { text: 'Put away' }));
  const rare = make('div', { hidden: true, 'data-rare': '' }, make('button', { text: 'Rarely needed' }));
  const pane = make('section', { class: 'studio-pane', hidden: true, 'aria-labelledby': 'tabFilm' }, name, slider, drawer, away, rare, make('button', { text: 'Crop' }));
  const card = make('aside', {}, make('button', { id: 'tabFilm', text: 'Film' }), pane);
  document.body.append(card);
  const shown = [];
  const entries = cardEntries(card, { taken: ['Crop'], reveal: element => { shown.push(element); element.closest('details') && (element.closest('details').open = true); return element; } });
  assert.deepEqual(entries.map(entry => [entry.title, entry.within]),
    [['Orange mask', 'Film'], ['Brightness', 'Film'], ['Measure again', 'Film / Orange mask'], ['Rarely needed', 'Film']],
    'on a tab that is not open, in drawers and rare tools; not what is put away, nor what a command does');
  entries[2].run();
  assert.deepEqual([shown, document.activeElement, drawer.open], [[base], base, true]);
  base.disabled = true;
  document.body.focus();
  document.activeElement = document.body;
  entries[2].run();
  assert.equal(document.activeElement, drawer.querySelector('summary'), 'one that cannot be used yet: its drawer');
  assert.deepEqual(findEntries([...entries, { title: 'Brightness', within: 'Elsewhere' }], 'bright').map(entry => entry.within), ['Film'], 'a setting that is in two places is found in the first');
}
restore();
console.log('finder: typing, arrows and Enter; settings in menus and on the card, each once and where it is');
