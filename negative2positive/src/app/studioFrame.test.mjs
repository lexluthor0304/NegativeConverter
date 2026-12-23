import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { mountStudioFrame } from './studioFrame.js';

function page({ width = 1440, height = 840, saved = null } = {}) {
  const dom = createDom();
  const kept = new Map(saved ? [['nc_layout_v1', JSON.stringify(saved)]] : []);
  const observed = [];
  const restore = dom.install({
    localStorage: { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) },
    ResizeObserver: class { constructor(run) { this.run = run; } observe() { observed.push(this.run); } },
    requestAnimationFrame: run => { run(); return 0; },
  });
  const { make, document } = dom;
  const main = make('main', { class: 'app-main' });
  const stage = make('section', { class: 'preview-section' }), print = make('div', { id: 'canvasContainer' });
  const tools = make('div', { id: 'previewToolbar' }), zoom = make('div', { id: 'zoomControls' });
  print.append(zoom); stage.append(print, tools);
  main.append(make('section', { id: 'studioFilmstrip' }, make('div', { class: 'studio-strip-header' }, make('input', { id: 'studioFrameSize' })), make('div', { id: 'fileListItems' })),
    make('div', { id: 'rollDivider' }), stage, make('div', { id: 'cardDivider' }), make('aside', { id: 'controlsPanel' }));
  const header = make('header', { id: 'studioHeader' }, make('div', { id: 'studioNow' }, make('button', { id: 'studioToggleLightTable' })), make('div', { id: 'studioBarTools' }));
  document.body.append(header, main);
  const $ = id => document.getElementById(id);
  const f = { ...dom, restore, $, main, stage, header, print, kept,
    size(w, h) { main.clientWidth = w; main.clientHeight = h; for (const run of observed) run(); },
    cardWidth: () => Number.parseInt(main.style.getPropertyValue('--card-w'), 10), rollSize: () => Number.parseInt(main.style.getPropertyValue('--roll-size'), 10) };
  $('fileListItems').clientWidth = 1200; $('fileListItems').clientHeight = 600;
  main.clientWidth = width; main.clientHeight = height;
  f.frame = mountStudioFrame();
  f.size(width, height);
  return f;
}
const drag = (edge, by) => {
  edge.fire('pointerdown', { button: 0, pointerId: 1, clientX: 500, clientY: 500 });
  edge.fire('pointermove', { clientX: 500 + (by.x || 0), clientY: 500 + (by.y || 0) });
  edge.fire('pointerup', {});
};

// ---- the shape of the window decides where the roll and the tools stand ----
{
  const f = page();
  f.frame.sync({ photos: 12 });
  const { body } = f.document;
  assert.ok(['below', 'beside'].includes(body.dataset.roll));
  assert.ok(f.cardWidth() >= 300 && f.rollSize() > 0);
  f.size(390, 760);
  assert.equal(body.dataset.roll, 'stacked');
  assert.equal(f.$('studioNow').parentElement, f.stage, 'a phone names the photo over the print');
  assert.equal(f.$('zoomControls').parentElement, f.$('studioNow'), 'and keeps the buttons off the picture');
  assert.equal(f.$('previewToolbar').parentElement, f.stage);
  // The contact sheet covers the print there, so the way back moves onto the sheet.
  f.$('studioToggleLightTable').focus();
  f.frame.sync({ sheet: true });
  assert.equal(f.document.querySelector('.studio-strip-header').firstElementChild, f.$('studioNow'));
  assert.equal(f.document.activeElement, f.$('studioToggleLightTable'), 'under the same finger or key');
  f.frame.sync({ sheet: false });
  assert.equal(f.stage.firstElementChild, f.$('studioNow'));
  f.size(1920, 1000);
  assert.equal(f.$('studioNow').parentElement, f.header);
  assert.equal(f.$('studioNow').nextElementSibling, f.$('studioBarTools'));
  assert.equal(f.$('zoomControls').parentElement, f.print);
  f.frame.sync({ photos: 1 });
  assert.equal(f.rollSize(), 0, 'one photo is no roll');
  f.restore();
}

// ---- the edges ----
{
  const f = page({ width: 1920, height: 1000 });
  f.frame.sync({ photos: 36 });
  const usual = f.cardWidth();
  drag(f.$('cardDivider'), { x: -60 });
  assert.equal(f.cardWidth(), usual + 60);
  assert.equal(f.document.body.dataset.dragging, undefined);
  assert.equal(JSON.parse(f.kept.get('nc_layout_v1')).card, usual + 60, 'kept for the next time');
  drag(f.$('cardDivider'), { x: 9000 });
  assert.equal(f.cardWidth(), 300, 'never too narrow to use');
  const key = f.$('cardDivider').fire('keydown', { key: 'ArrowLeft' });
  assert.deepEqual([f.cardWidth(), key.defaultPrevented], [316, true], 'by key too');
  assert.equal(f.$('cardDivider').getAttribute('aria-valuenow'), '316');
  f.$('cardDivider').fire('dblclick');
  assert.equal(f.cardWidth(), usual, 'twice puts it back');

  const place = f.document.body.dataset.roll, before = f.rollSize();
  drag(f.$('rollDivider'), place === 'below' ? { y: -40 } : { x: 40 });
  assert.equal(f.rollSize(), before + 40);
  assert.equal(JSON.parse(f.kept.get('nc_layout_v1'))[place], before + 40);
  f.restore();
  const next = page({ width: 1920, height: 1000, saved: { card: 420, junk: 3 } });
  next.frame.sync({ photos: 36 });
  assert.equal(next.cardWidth(), 420);
  next.restore();
}

// ---- the contact sheet ----
{
  const f = page({ width: 1440, height: 840 });
  f.frame.sync({ photos: 36, sheet: true });
  const roll = f.$('studioFilmstrip'), size = f.$('studioFrameSize');
  const frame = () => Number.parseInt(roll.style.getPropertyValue('--frame-w'), 10);
  const fitted = frame();
  assert.ok(fitted >= 110 && Number(roll.style.getPropertyValue('--columns')) > 1);
  const pitch = Number.parseFloat(roll.style.getPropertyValue('--pitch'));
  assert.ok(Math.abs((fitted + 10) / pitch / 8 - Math.round((fitted + 10) / pitch / 8)) < .01, 'whole frames of eight perforations');
  size.value = '260';
  size.fire('input');
  size.fire('change');
  assert.ok(frame() >= 240, 'as large as asked for');
  assert.equal(JSON.parse(f.kept.get('nc_layout_v1')).frame, 260);
  size.fire('dblclick');
  assert.equal(frame(), fitted);
  f.restore();
}

// ---- around a notch and a home indicator ---- the grounds reach the glass, the rest keeps clear
{
  const read = f => [f.document.body.dataset.roll, f.cardWidth(), f.rollSize(), f.$('studioFilmstrip').style.getPropertyValue('--frame-w')];
  const inside = page({ width: 726, height: 321 });
  inside.frame.sync({ photos: 12 });
  const small = read(inside);
  inside.frame.sync({ sheet: true });
  const sheet = read(inside);
  inside.restore();
  const f = page({ width: 844, height: 342 });
  Object.assign(f.document.body.style, { paddingLeft: '59px', paddingRight: '59px', paddingBottom: '21px' });
  f.$('fileListItems').clientHeight = 621; // the sheet scrolls down to the glass
  f.frame.sync({ photos: 12 });
  assert.deepEqual(read(f), small);
  f.frame.sync({ sheet: true });
  assert.deepEqual(read(f), sheet);
  f.restore();
}

// ---- a wheel runs along the row under the print ----
{
  const f = page();
  f.frame.sync({ photos: 36 });
  const list = f.$('fileListItems'), moved = [];
  Object.assign(list, { scrollWidth: 5000, clientWidth: 1000, scrollBy: options => moved.push(options.left) });
  assert.equal(list.fire('wheel', { deltaX: 0, deltaY: 30, deltaMode: 0 }).defaultPrevented, true);
  list.fire('wheel', { deltaX: 0, deltaY: 2, deltaMode: 1 });
  assert.equal(list.fire('wheel', { deltaX: 40, deltaY: 3, deltaMode: 0 }).defaultPrevented, false, 'a trackpad goes sideways by itself');
  assert.equal(list.fire('wheel', { deltaX: 0, deltaY: 30, deltaMode: 0, ctrlKey: true }).defaultPrevented, false, 'a pinch');
  f.frame.sync({ sheet: true });
  assert.equal(list.fire('wheel', { deltaX: 0, deltaY: 30, deltaMode: 0 }).defaultPrevented, false, 'the sheet scrolls down');
  assert.deepEqual(moved, [30, 80]);
  f.restore();
}
console.log('studioFrame: places for each window, safe areas, edges that drag and are kept, frame sizes, the wheel');
