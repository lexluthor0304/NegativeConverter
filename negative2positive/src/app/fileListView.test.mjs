import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { renderFileList, revealFrame, showFramePicture, stepFileList } from './fileListView.js';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// A list of `count` photos laid out `columns` to a row, in a viewport of width × height.
function sheet({ columns = 10, count = 39, height = 464, width = 1631, tileHeight = 122, tileWidth = 154, border = 0, current = 0 } = {}) {
  const dom = createDom();
  const restore = dom.install();
  const container = dom.make('div', { id: 'list' });
  dom.document.body.append(container);
  const items = Array.from({ length: count }, (_, i) => ({ file: { name: `frame${i + 1}.dng` }, status: 'done' }));
  const opened = [];
  const options = { container, items, currentFileIndex: current, labels: {}, onOpenFile: index => opened.push(index), onPick() {} };
  renderFileList(options);
  Object.assign(container, { clientTop: border, clientLeft: border, clientHeight: height, clientWidth: width,
    scrollHeight: Math.ceil(count / columns) * (tileHeight + 10), scrollWidth: columns * (tileWidth + 10) - 10 });
  container.box = { top: 696, left: 12, width, height };
  container.children.forEach((tile, index) => {
    const place = inset => {
      const top = 696 + border + 4 + Math.floor(index / columns) * (tileHeight + 10) - container.scrollTop + inset;
      const left = 12 + border + (index % columns) * (tileWidth + 10) - container.scrollLeft;
      return { top, left, width: tileWidth, height: tileHeight - 2 * inset, bottom: top + tileHeight - 2 * inset, right: left + tileWidth };
    };
    tile.getBoundingClientRect = () => place(0);
    tile.querySelector('.file-list-name').getBoundingClientRect = () => place(5);
    tile.scrollIntoView = () => assert.fail('native scrollIntoView can move what is around the list');
  });
  const buttons = container.querySelectorAll('.file-list-name');
  const press = (key, from = null, fields = {}) => {
    if (from !== null) { dom.document.activeElement = buttons[from]; }
    const event = dom.document.activeElement.fire('keydown', { key, ...fields });
    return { focused: buttons.indexOf(dom.document.activeElement), prevented: event.defaultPrevented };
  };
  return { ...dom, restore, container, buttons, items, options, opened, press };
}

// ---- the arrow keys open the next frame, and the list scrolls just far enough to show it ----
{
  const grid = sheet();
  assert.deepEqual(grid.press('End', 0), { focused: 38, prevented: true });
  assert.equal(grid.container.scrollTop, 64, 'End reveals the last frame and the list\'s own margin');
  assert.deepEqual(grid.press('Home'), { focused: 0, prevented: true });
  assert.equal(grid.container.scrollTop, 0, 'Home the first row with its margin');
  assert.deepEqual(grid.press('ArrowDown', 20), { focused: 30, prevented: true });
  assert.equal(grid.container.scrollTop, 58, 'the frame counts, not the button inset in it');
  assert.deepEqual(grid.press('ArrowUp', 10), { focused: 0, prevented: true });
  assert.equal(grid.container.scrollTop, 4, 'no further than needed');
  assert.deepEqual(grid.opened, [38, 0, 30, 0], 'the frame it goes to is opened');
  // Nothing beyond the ends, and other keys are not the list's.
  assert.deepEqual(grid.press('ArrowLeft', 0), { focused: 0, prevented: false });
  assert.deepEqual(grid.press('ArrowRight', 38), { focused: 38, prevented: false });
  assert.deepEqual(grid.press('Enter', 0), { focused: 0, prevented: false });
  assert.deepEqual(grid.press('ArrowRight', 0, { metaKey: true }), { focused: 0, prevented: false });
  assert.equal(grid.opened.length, 4);
  grid.restore();

  const row = sheet({ columns: 39, height: 82, width: 300, tileHeight: 72, tileWidth: 100 });
  assert.deepEqual(row.press('ArrowRight', 1), { focused: 2, prevented: true });
  assert.equal(row.container.scrollLeft, 20, 'a row of frames shows the whole of it');
  assert.equal(row.container.scrollTop, 0);
  row.press('End');
  assert.equal(row.container.scrollLeft, row.container.scrollWidth - row.container.clientWidth);
  row.press('Home');
  assert.equal(row.container.scrollLeft, 0);
  row.restore();

  const bordered = sheet({ border: 2 });
  bordered.press('ArrowDown', 20);
  assert.equal(bordered.container.scrollTop, 58, 'a border around the list is not part of what is seen');
  bordered.restore();
}

// ---- from anywhere on the page: the frame after the open one ----
{
  const f = sheet({ current: 4 });
  assert.equal(stepFileList(f.container, 'ArrowRight'), true);
  assert.deepEqual(f.opened, [5]);
  assert.equal(f.document.activeElement, f.document.body, 'the focus stays where it was');
  assert.equal(stepFileList(f.container, 'x'), false);
  assert.equal(stepFileList(f.make('div'), 'ArrowRight'), false, 'a list that was never rendered');
  // A key held down runs along the frames and opens the one it stops at.
  f.opened.length = 0;
  f.document.activeElement = f.buttons[4];
  for (let i = 0; i < 5; i++) stepFileList(f.container, 'ArrowRight', { repeat: true });
  assert.deepEqual([f.opened.length, f.buttons.indexOf(f.document.activeElement)], [0, 9]);
  await wait(170);
  assert.deepEqual(f.opened, [9]);
  f.restore();
}

// ---- rows ----
{
  const dom = createDom();
  const restore = dom.install();
  const container = dom.make('div');
  dom.document.body.append(container);
  const items = [
    { file: { name: 'photo10.png' }, thumbnail: 'blob:ten', selected: false, status: 'done' },
    { file: { name: 'photo2.png' }, selected: true, status: 'pending' },
    { file: { name: 'photo1.png' }, selected: true, status: 'error', leftOut: true },
  ];
  const calls = [];
  const note = name => (...args) => calls.push([name, ...args]);
  const labels = {
    selectFile: name => `Select ${name}`, moreFor: name => `More for ${name}`, statusText: status => (status === 'error' ? 'Failed' : ''),
    badges: item => (item.leftOut ? [{ className: 'left-out', text: 'Not converted', title: 'Left out' }, null, { text: '' }] : []),
  };
  const options = { container, items, currentFileIndex: 1, labels, picking: true,
    onOpenFile: note('old open'), onPick: note('old pick'), onEnter: note('old enter'), onMenu: note('old menu') };
  renderFileList(options);
  const rows = [...container.children];
  const of = name => rows.map(row => row.querySelector(name));
  const buttons = of('.file-list-name'), boxes = of('.file-list-checkbox'), image = rows[0].querySelector('.file-list-thumbnail');
  assert.equal(container.getAttribute('role'), 'list');
  assert.deepEqual(boxes.map(box => box.checked), [false, true, true]);
  assert.deepEqual(rows.map(row => [row.classList.contains('active'), row.classList.contains('is-taken'), row.classList.contains('is-out')]),
    [[false, false, false], [true, true, false], [false, true, true]]);
  assert.deepEqual(rows.map(row => row.querySelector('.file-list-status').textContent), ['', '', 'Failed']);
  assert.deepEqual(rows[2].querySelectorAll('.file-list-badge').map(badge => [badge.textContent, badge.title, badge.classList.contains('left-out')]), [['Not converted', 'Left out', true]]);
  assert.deepEqual([boxes[0].getAttribute('aria-label'), of('.file-list-more')[0].getAttribute('aria-label')], ['Select photo10.png', 'More for photo10.png']);
  assert.equal(rows[1].querySelector('.file-list-placeholder').textContent, '2', 'a frame without a picture shows its number');
  assert.deepEqual(buttons.map(button => button.tabIndex), [-1, 0, -1], 'one frame is in the tab order');

  // Another order: the same elements move, nothing is made, no picture loads again, the focus stays.
  const made = dom.counts.made;
  container.scrollLeft = 127;
  dom.document.activeElement = buttons[2];
  const reordered = { ...options, order: [2, 0, 1], onOpenFile: note('open'), onPick: note('pick'), onEnter: note('enter'), onMenu: note('menu') };
  renderFileList(reordered);
  assert.deepEqual(container.children, [rows[2], rows[0], rows[1]]);
  assert.equal(dom.counts.made, made);
  assert.equal(dom.counts.src.length, 1);
  assert.equal(rows[0].querySelector('.file-list-thumbnail'), image);
  assert.equal(container.scrollLeft, 127);
  assert.equal(dom.document.activeElement, buttons[2], 'the focus follows the photo, not the place');
  assert.deepEqual(dom.counts.focused.at(-1), [buttons[2], { preventScroll: true }]);
  assert.deepEqual([rows[2], rows[1]].map(row => row.querySelector('.file-list-placeholder').textContent), ['1', '3'], 'numbers are places in the order shown');
  assert.deepEqual(buttons.map(button => button.dataset.index), ['0', '1', '2'], 'the photos\' own indices stay');

  // A press opens it; with a key, or in its corner, it is taken into the selection.
  buttons[2].click();
  buttons[2].click({ metaKey: true });
  buttons[0].click({ shiftKey: true });
  boxes[2].click({ shiftKey: true });
  assert.equal(boxes[2].checked, true, 'the selection, not the press, decides the mark');
  buttons[1].fire('dblclick');
  of('.file-list-more')[1].click();
  buttons[0].fire('contextmenu', { clientX: 7, clientY: 9 });
  assert.deepEqual(calls, [['open', 2], ['pick', 2, { range: false }], ['pick', 0, { range: true }], ['pick', 2, { range: true }], ['enter', 1],
    ['menu', 1, of('.file-list-more')[1]], ['menu', 0, { x: 7, y: 9 }]], 'always the latest callbacks');

  // A finger that stays on a frame takes it in, and lifting it does not open the frame as well.
  calls.length = 0;
  const touch = { pointerType: 'touch', clientX: 10, clientY: 10 };
  buttons[0].fire('pointerdown', touch);
  await wait(450);
  buttons[0].fire('pointerup', touch);
  buttons[0].click();
  assert.deepEqual(calls, [['pick', 0]]);
  // One that moves is scrolling.
  calls.length = 0;
  buttons[0].fire('pointerdown', touch);
  buttons[0].fire('pointermove', { ...touch, clientX: 40 });
  await wait(450);
  assert.deepEqual(calls, []);

  // Selection, open photo and filter are written in place.
  items[1].selected = false;
  renderFileList({ ...reordered, currentFileIndex: 2 });
  assert.deepEqual([boxes[1].checked, buttons[1].getAttribute('aria-current'), buttons[2].getAttribute('aria-current')], [false, null, 'true']);
  renderFileList({ ...reordered, visible: item => item !== items[0] });
  assert.deepEqual(container.children, [rows[2], rows[1]]);
  renderFileList({ ...reordered, picking: false, order: [1, 2, 0] });
  assert.deepEqual(container.children, [rows[1], rows[2], rows[0]], 'the same elements come back');
  assert.ok(boxes.every(box => !box.checked), 'nothing is marked while no selection is made');
  assert.equal(dom.counts.src.length, 1);

  // A converted picture goes on its own row only; the row keeps its elements.
  const before = dom.counts.made;
  items[1].thumbnail = 'blob:two';
  assert.equal(showFramePicture(container, items[1]), buttons[1]);
  assert.equal(rows[1].querySelector('.file-list-thumbnail').src, 'blob:two');
  assert.equal(rows[1].querySelector('.file-list-placeholder'), null);
  assert.equal(dom.counts.made, before + 1, 'the image');
  showFramePicture(container, items[1]);
  renderFileList({ ...reordered, picking: false, order: [1, 2, 0] });
  assert.equal(dom.counts.src.length, 2, 'the same picture is not loaded again, by itself or by the next render');
  // Drawn as something else and back again: what is shown is what the row says is shown.
  items[1].thumbnail = 'blob:two-print';
  showFramePicture(container, items[1]);
  items[1].thumbnail = 'blob:two';
  renderFileList({ ...reordered, picking: false, order: [1, 2, 0] });
  assert.equal(rows[1].querySelector('.file-list-thumbnail').src, 'blob:two', 'an undo brings the earlier picture back');
  assert.equal(showFramePicture(container, { thumbnail: 'x' }), null, 'a photo that is not in the list');
  assert.equal(showFramePicture(container, items[2]), null, 'or has no picture');

  // A photo that leaves the roll takes its row with it.
  const left = [items[0], items[2]];
  renderFileList({ ...reordered, items: left, order: [0, 1] });
  assert.deepEqual(container.children, [rows[0], rows[2]]);
  renderFileList({ ...reordered, items, order: [0, 1, 2] });
  assert.notEqual(container.children[1], rows[1], 'one that is added again is a new row');
  revealFrame(container, container.children[0], { toEdge: 'start' });
  assert.equal(container.scrollLeft, 0);
  restore();
}

console.log('fileListView: arrow keys open and reveal frames; rows, pictures, focus and selection are written in place; presses, long presses and menus reach the latest callbacks');
