// Puts the arrangement of studioLayout.js on the page: where the roll stands, how wide the grey
// card is, where the tools are, and the edges between them, which can be dragged.
import { arrangeStudio, rollFrames, sheetFrames, CARD, ROLL, SHEET } from './studioLayout.js';
import { takeTouchDrags } from '../ui/touchDrags.js';

const KEY = 'nc_layout_v1';
const STEP = 16;        // px an arrow key moves an edge
const PERFORATIONS = 8; // on 35 mm film a frame and the gap after it are eight perforations long
const PITCH = 13;       // and about this far apart is where they still read as perforations

function readSaved() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)) || {};
    return Object.fromEntries(['card', 'below', 'beside', 'frame'].filter(key => saved[key] > 0).map(key => [key, Number(saved[key])]));
  } catch { return {}; }
}

/** One drag on an edge or a handle, in px from where it was taken. */
function onDrag(element, { start, move, end }) {
  takeTouchDrags(element);
  element.addEventListener('pointerdown', event => {
    if (event.button || !start()) return;
    event.preventDefault();
    element.setPointerCapture(event.pointerId);
    const from = { x: event.clientX, y: event.clientY };
    let last = null, frame = 0;
    const step = () => { frame = 0; move(last); };
    const onMove = moved => {
      last = { x: moved.clientX - from.x, y: moved.clientY - from.y };
      frame ||= requestAnimationFrame(step);
    };
    const onEnd = () => {
      element.removeEventListener('pointermove', onMove);
      for (const type of ['pointerup', 'pointercancel']) element.removeEventListener(type, onEnd);
      if (frame) { cancelAnimationFrame(frame); step(); }
      end();
    };
    element.addEventListener('pointermove', onMove);
    for (const type of ['pointerup', 'pointercancel']) element.addEventListener(type, onEnd);
  });
}

export function mountStudioFrame() {
  const $ = id => document.getElementById(id);
  const body = document.body;
  const main = document.querySelector('.app-main');
  const stage = main.querySelector('.preview-section');
  const header = $('studioHeader'), bar = $('studioBarTools');
  const now = $('studioNow'), tools = $('previewToolbar'), zoom = $('zoomControls'), print = $('canvasContainer');
  const card = $('controlsPanel'), roll = $('studioFilmstrip'), list = $('fileListItems');
  const rollHead = roll.querySelector('.studio-strip-header');
  const cardEdge = $('cardDivider'), rollEdge = $('rollDivider'), sizeInput = $('studioFrameSize');
  const saved = readSaved();
  let view = { photos: 0, bare: false, sheet: false };
  let layout = null, place = null;

  const put = (element, name, value) => { if (element.dataset[name] !== value) element.dataset[name] = value; };
  const style = (element, name, value) => { if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value); };
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* a private window keeps nothing */ } };

  // main runs on to the edge of the glass; what it arranges keeps to the safe area (workspace.css).
  function room() {
    const around = getComputedStyle(body), inset = side => Number.parseFloat(around[`padding${side}`]) || 0;
    const foot = inset('Bottom');
    return { width: main.clientWidth - inset('Left') - inset('Right'), height: main.clientHeight - foot, foot };
  }

  function arrange() {
    const { width, height } = room();
    if (!(width > 0 && height > 0)) return;
    layout = arrangeStudio({ width, height, photos: view.photos, bare: view.bare, place, saved });
    if (layout.place === 'below' || layout.place === 'beside') place = layout.place;
    put(body, 'roll', layout.place);
    put(body, 'tools', layout.tools);
    body.toggleAttribute('data-low', Boolean(layout.low));
    put(card, 'card', layout.card >= 600 || (layout.place === 'stacked' && width >= 600) ? 'wide' : 'narrow');
    style(main, '--card-w', `${layout.card}px`);
    style(main, '--roll-size', `${layout.roll}px`);
    // The tools stand in the bar where there is room, else under the print. So does the line that
    // says what is open: a small window has it over the print, and over the contact sheet when
    // that takes the print's place, or there would be no way back.
    const toolsHome = layout.tools === 'bar' ? bar : stage;
    if (tools.parentElement !== toolsHome) toolsHome.append(tools);
    const small = layout.place === 'stacked';
    const nowHome = !small ? header : view.sheet ? rollHead : stage;
    if (now.parentElement !== nowHome) {
      const held = now.contains(document.activeElement) ? document.activeElement : null;
      if (nowHome === header) bar.before(now); else nowHome.prepend(now);
      held?.focus({ preventScroll: true });
    }
    // On the small print of a phone the zoom buttons would cover the picture.
    const zoomHome = small || layout.low ? now : print;
    if (zoom.parentElement !== zoomHome) zoomHome.append(zoom);
    for (const [edge, value, least, most] of [
      [cardEdge, layout.card, CARD.least, CARD.most],
      [rollEdge, layout.roll, ROLL[layout.place]?.least ?? 0, Math.round((layout.place === 'below' ? height : width) * .5)],
    ]) {
      edge.setAttribute('aria-valuemin', least);
      edge.setAttribute('aria-valuemax', most);
      edge.setAttribute('aria-valuenow', value);
    }
    rollEdge.setAttribute('aria-orientation', layout.place === 'below' ? 'horizontal' : 'vertical');
    sizeFrames();
  }

  // The frames follow the room the list has, once it is laid out.
  function sizeFrames() {
    if (!layout) return;
    let frames;
    if (view.sheet) {
      if (!list.clientWidth || !list.clientHeight) return;
      // The sheet reaches the bottom of the glass, unless the card stands there.
      const foot = layout.place === 'stacked' && !view.bare ? 0 : room().foot;
      frames = sheetFrames({ width: list.clientWidth, height: list.clientHeight - foot, photos: view.photos, wanted: saved.frame });
    } else if (layout.roll) frames = rollFrames(layout);
    else frames = { columns: 0, frame: 96 };
    const { columns, frame } = frames;
    style(roll, '--frame-w', `${frame}px`);
    style(roll, '--columns', String(columns || 1));
    // Whole perforations to a frame, so that they stand the same way at each one.
    const along = frame + SHEET.gap;
    style(roll, '--pitch', `${(along / (PERFORATIONS * Math.max(1, Math.round(along / (PERFORATIONS * PITCH))))).toFixed(3)}px`);
    if (view.sheet) {
      sizeInput.min = String(SHEET.least);
      sizeInput.max = String(Math.max(SHEET.least, Math.min(SHEET.most, list.clientWidth - 2 * SHEET.inset)));
      if (document.activeElement !== sizeInput || !saved.frame) sizeInput.value = String(saved.frame || frame);
    }
  }

  // ---- The edges ----
  const edges = [
    { edge: cardEdge, key: () => 'card', size: () => layout.card, from: (size, by) => size - by.x, axis: () => 'x', sign: -1 },
    { edge: rollEdge, key: () => layout.place, size: () => layout.roll,
      from: (size, by) => (layout.place === 'below' ? size - by.y : size + by.x), axis: () => (layout.place === 'below' ? 'y' : 'x') },
  ];
  const limits = (key, value) => {
    const { width, height } = room();
    const [least, most] = key === 'card' ? [CARD.least, CARD.most]
      : [ROLL[key].least, (key === 'below' ? height : width) * ROLL[key].most];
    return Math.round(Math.min(Math.max(value, least), most));
  };
  for (const { edge, key, size, from, axis, sign = 1 } of edges) {
    let taken = 0;
    const set = value => { saved[key()] = limits(key(), value); arrange(); };
    onDrag(edge, {
      start() { taken = size(); body.dataset.dragging = axis(); return true; },
      move(by) { set(from(taken, by)); },
      end() { delete body.dataset.dragging; keep(); },
    });
    // Twice on an edge puts it back where the window wants it.
    edge.addEventListener('dblclick', () => { delete saved[key()]; arrange(); keep(); });
    edge.addEventListener('keydown', event => {
      const more = axis() === 'x' ? { ArrowRight: sign, ArrowLeft: -sign }[event.key] : { ArrowUp: 1, ArrowDown: -1 }[event.key];
      if (!more) return;
      event.preventDefault();
      event.stopPropagation();
      set(size() + more * STEP);
      keep();
    });
  }
  sizeInput.addEventListener('input', () => { saved.frame = Number(sizeInput.value); sizeFrames(); });
  sizeInput.addEventListener('change', keep);
  sizeInput.addEventListener('dblclick', () => { delete saved.frame; sizeFrames(); keep(); });

  // A wheel turns up and down; the row under the print runs sideways.
  list.addEventListener('wheel', event => {
    if (view.sheet || event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || list.scrollWidth <= list.clientWidth) return;
    event.preventDefault();
    list.scrollBy({ left: event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY, behavior: 'instant' });
  }, { passive: false });

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(arrange).observe(main);
    new ResizeObserver(sizeFrames).observe(list);
  } else window.addEventListener('resize', arrange);

  return {
    /** photos: how many are open. bare: only the print is wanted. sheet: the whole roll is on show. */
    sync(next) {
      if (Object.keys(next).every(key => view[key] === next[key])) return;
      view = { ...view, ...next };
      arrange();
    },
  };
}
