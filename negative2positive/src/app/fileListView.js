// The roll as frames of film: a row or a column of them beside the open photo, or the whole
// contact sheet. Pressing a frame opens it. ⌘ or Ctrl, Shift, a long press or the mark in its
// corner take it into the selection (editScope.js).
import { splitName } from './textUtils.js';

const lists = new WeakMap();
const HOLD_MS = 420, HOLD_SLACK = 12;
const KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];

function make(tag, className, attributes = {}) {
  const el = document.createElement(tag);
  el.className = className;
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return el;
}

// One element per photo for as long as it is in the roll. Everything on it is written in place,
// so a row never restarts its image or loses its focus because something else changed.
function createRow(list) {
  const el = make('div', 'file-list-item', { role: 'listitem' });
  const checkbox = make('input', 'file-list-checkbox', { type: 'checkbox' });
  checkbox.type = 'checkbox';
  const mark = make('label', 'file-list-select-control');
  mark.append(checkbox);
  const button = make('button', 'file-list-name', { type: 'button' });
  const filename = make('span', 'file-list-filename file-name');
  filename.append(make('span', ''), make('span', ''));
  button.append(make('span', 'file-list-placeholder', { 'aria-hidden': 'true' }), filename);
  const more = make('button', 'file-list-more', { type: 'button', 'aria-haspopup': 'menu' });
  more.textContent = '…';
  const status = make('span', 'file-list-status');
  el.append(mark, button, more, status);
  const row = { el, checkbox, button, filename, more, status, badges: [], shown: {} };

  // A finger that stays on a frame takes it in; the click that follows does not open it too.
  let hold = null, held = false;
  const release = () => { clearTimeout(hold); hold = null; };
  el.addEventListener('pointerdown', event => {
    held = false;
    if (event.pointerType !== 'touch') return;
    row.touch = { x: event.clientX, y: event.clientY };
    release();
    hold = setTimeout(() => { hold = null; held = true; list.onPick(row.shown.index); }, HOLD_MS);
  });
  el.addEventListener('pointermove', event => {
    if (hold && Math.hypot(event.clientX - row.touch.x, event.clientY - row.touch.y) > HOLD_SLACK) release();
  });
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('contextmenu', event => {
    event.preventDefault();
    if (held || hold) return;
    list.onMenu?.(row.shown.index, { x: event.clientX, y: event.clientY });
  });
  el.addEventListener('click', event => {
    if (held) { held = false; event.preventDefault(); return; }
    if (mark.contains(event.target) || more.contains(event.target)) return;
    if (event.shiftKey || event.metaKey || event.ctrlKey) list.onPick(row.shown.index, { range: event.shiftKey });
    else list.onOpenFile(row.shown.index);
  });
  el.addEventListener('dblclick', event => {
    if (button.contains(event.target)) list.onEnter?.(row.shown.index);
  });
  checkbox.addEventListener('click', event => {
    event.stopPropagation();
    // The selection decides what is marked: the open photo stays in it.
    event.preventDefault();
    list.onPick(row.shown.index, { range: event.shiftKey });
  });
  more.addEventListener('click', () => list.onMenu?.(row.shown.index, more));
  return row;
}

// The picture of a frame, or its number until there is one.
function writePicture(row, thumbnail, number) {
  let picture = row.button.querySelector('.file-list-thumbnail, .file-list-placeholder');
  if (picture.tagName !== (thumbnail ? 'IMG' : 'SPAN')) {
    const other = thumbnail ? make('img', 'file-list-thumbnail', { alt: '', draggable: 'false' })
      : make('span', 'file-list-placeholder', { 'aria-hidden': 'true' });
    picture.replaceWith(other);
    picture = other;
  }
  if (thumbnail) picture.src = thumbnail;
  else picture.textContent = String(number);
}

/** Puts a frame's new picture on its row and touches nothing else. Returns the row's button, or null. */
export function showFramePicture(container, item) {
  const row = lists.get(container)?.rows.get(item);
  if (!row || !item.thumbnail) return null;
  if (row.shown.thumbnail !== item.thumbnail) writePicture(row, row.shown.thumbnail = item.thumbnail);
  return row.button;
}

function writeRow(row, next) {
  const { shown } = row;
  const changed = key => shown[key] !== next[key];
  if (changed('thumbnail') || (!next.thumbnail && changed('number'))) writePicture(row, next.thumbnail, next.number);
  if (changed('name')) {
    const [head, tail] = splitName(next.name);
    row.filename.firstElementChild.textContent = head;
    row.filename.lastElementChild.textContent = tail;
    row.button.title = next.name;
  }
  if (changed('index')) row.checkbox.dataset.index = row.button.dataset.index = String(next.index);
  if (changed('selectLabel')) row.checkbox.setAttribute('aria-label', next.selectLabel);
  if (changed('moreLabel')) row.more.setAttribute('aria-label', next.moreLabel);
  // Not from what was shown: a press on the box has changed it already.
  if (row.checkbox.checked !== next.taken) row.checkbox.checked = next.taken;
  if (changed('taken')) row.el.classList.toggle('is-taken', next.taken);
  if (changed('leftOut')) row.el.classList.toggle('is-out', next.leftOut);
  // For what reads the page: this photo has been read and has its recipe.
  if (changed('recipe')) row.el.toggleAttribute('data-recipe', next.recipe);
  if (changed('active')) {
    row.el.classList.toggle('active', next.active);
    if (next.active) row.button.setAttribute('aria-current', 'true');
    else row.button.removeAttribute('aria-current');
  }
  // One frame is in the tab order, the open one; the arrow keys go to the others.
  if (changed('stop')) for (const control of [row.button, row.checkbox, row.more]) control.tabIndex = next.stop ? 0 : -1;
  if (changed('status') || changed('statusText') || changed('statusTitle')) {
    row.status.className = `file-list-status ${next.status}`;
    row.status.textContent = next.statusText;
    row.status.title = next.statusTitle;
  }
  if (changed('badgeKey')) {
    for (const badge of row.badges) badge.remove();
    row.badges = next.badges.map(spec => {
      const badge = make('span', `file-list-badge ${spec.className || ''}`.trim());
      badge.textContent = spec.text;
      if (spec.title) badge.title = spec.title;
      row.el.append(badge);
      return badge;
    });
  }
  row.shown = next;
}

/**
 * items in import order, `order` their indices as shown. labels: selectFile(name), moreFor(name),
 * statusText(status, item), badges(item) -> [{ className, text, title }]. picking: whether a selection
 * is made. onOpenFile(index), onEnter(index) for a double press, onPick(index, { range }),
 * onMenu(index, elementOrPoint).
 */
export function renderFileList({ container, items, order = items.map((_, index) => index), currentFileIndex, labels,
  picking = false, visible = () => true, onOpenFile, onEnter, onPick, onMenu }) {
  let list = lists.get(container);
  if (!list) {
    list = { rows: new Map() };
    lists.set(container, list);
    container.setAttribute('role', 'list');
    container.addEventListener('keydown', event => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (stepFileList(container, event.key, { repeat: event.repeat })) event.preventDefault();
    });
  }
  Object.assign(list, { onOpenFile, onEnter, onPick, onMenu });
  const present = new Set(items);
  for (const item of list.rows.keys()) if (!present.has(item)) list.rows.delete(item);

  const shown = order.map((index, at) => ({ index, number: at + 1, item: items[index] })).filter(entry => visible(entry.item));
  const stop = shown.some(entry => entry.index === currentFileIndex) ? currentFileIndex : shown[0]?.index;
  const rows = shown.map(({ index, number, item }) => {
    if (!list.rows.has(item)) list.rows.set(item, createRow(list));
    const row = list.rows.get(item), name = item.file.name;
    const badges = (labels.badges?.(item) || []).filter(spec => spec?.text);
    writeRow(row, { index, number, name, thumbnail: item.thumbnail || null, active: index === currentFileIndex, stop: index === stop,
      taken: Boolean(picking && item.selected), leftOut: Boolean(item.leftOut), recipe: Boolean(item.settings), selectLabel: labels.selectFile?.(name) ?? name, moreLabel: labels.moreFor?.(name) ?? name,
      status: item.unreadable ? 'error' : item.status, statusText: labels.statusText?.(item.status, item) || '', statusTitle: item.unreadable || item.error || '', badges, badgeKey: JSON.stringify(badges) });
    return row.el;
  });

  // Moving an element takes the focus from it: put it back where it was.
  const focused = document.activeElement && container.contains(document.activeElement) ? document.activeElement : null;
  const { scrollLeft, scrollTop } = container;
  let cursor = container.firstElementChild;
  for (const el of rows) {
    if (el === cursor) cursor = cursor.nextElementSibling;
    else container.insertBefore(el, cursor);
  }
  while (cursor) { const next = cursor.nextElementSibling; cursor.remove(); cursor = next; }
  if (container.scrollLeft !== scrollLeft) container.scrollLeft = scrollLeft;
  if (container.scrollTop !== scrollTop) container.scrollTop = scrollTop;
  if (focused && focused !== document.activeElement && container.contains(focused)) focused.focus({ preventScroll: true });
}

/** Scrolls the list, and nothing around it, just far enough to show all of a frame. */
export function revealFrame(container, tile, { toEdge = null } = {}) {
  let top = container.scrollTop, left = container.scrollLeft;
  if (toEdge === 'start') top = left = 0;
  else if (toEdge === 'end') {
    top = Math.max(0, container.scrollHeight - container.clientHeight);
    left = Math.max(0, container.scrollWidth - container.clientWidth);
  } else {
    const rect = tile.getBoundingClientRect(), viewport = container.getBoundingClientRect();
    const viewportTop = viewport.top + container.clientTop, viewportLeft = viewport.left + container.clientLeft;
    if (rect.top < viewportTop) top += rect.top - viewportTop;
    else if (rect.bottom > viewportTop + container.clientHeight) top += rect.bottom - viewportTop - container.clientHeight;
    if (rect.left < viewportLeft) left += rect.left - viewportLeft;
    else if (rect.right > viewportLeft + container.clientWidth) left += rect.right - viewportLeft - container.clientWidth;
  }
  container.scrollTo({ top, left });
}

/**
 * An arrow key: the next frame opens, up and down by a row of the sheet. A key held down runs
 * along the frames and opens the one it stops at. Returns whether there was a frame to go to.
 */
export function stepFileList(container, key, { repeat = false } = {}) {
  const list = lists.get(container);
  if (!list || !KEYS.includes(key)) return false;
  const buttons = [...container.querySelectorAll('.file-list-name')];
  if (!buttons.length) return false;
  const focused = buttons.indexOf(document.activeElement);
  const from = focused >= 0 ? focused : buttons.findIndex(button => button.getAttribute('aria-current') === 'true');
  const firstTop = buttons[0].getBoundingClientRect().top;
  const columns = Math.max(1, buttons.filter(button => Math.abs(button.getBoundingClientRect().top - firstTop) < 2).length);
  const next = { ArrowRight: from + 1, ArrowLeft: from - 1, ArrowDown: from + columns, ArrowUp: from - columns, Home: 0, End: buttons.length - 1 }[key];
  if (next === from || next < 0 || next >= buttons.length) return false;
  const button = buttons[next];
  if (focused >= 0) button.focus({ preventScroll: true });
  revealFrame(container, button.closest('.file-list-item') || button, { toEdge: { Home: 'start', End: 'end' }[key] });
  clearTimeout(list.running);
  const open = () => list.onOpenFile(Number(button.dataset.index));
  if (repeat) list.running = setTimeout(open, 140); else open();
  return true;
}
