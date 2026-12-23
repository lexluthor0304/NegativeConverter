import {
  buildCurveLut, composeCurves, findNearPointIndex, getCurvePresetPoints, insertCurvePoint, moveCurvePoint, sameCurves,
} from './curveMath.js';
import { takeTouchDrags } from '../ui/touchDrags.js';

const CHANNELS = ['r', 'g', 'b'];
const LINES = { all: '#ececea', r: '#ff6b6b', g: '#69db7c', b: '#74c0fc' };
// In CSS pixels: the margin that keeps the points at the ends whole, and how far outside the box
// a point is let go to be taken away. A second press on it, this fast, does the same.
const MARGIN = 9;
const OUTSIDE = 24;
const DOUBLE_PRESS_MS = 350;
const copy = points => points.map(point => ({ ...point }));

/**
 * The curves: one for all three channels together, and one for each. A press adds a point, a drag
 * moves it, dragging it out of the box takes it away. With the keyboard: left and right choose a
 * point, up and down move it, Enter adds one, Delete takes it away.
 */
export function mountCurveEditor({
  state, uiDebugCounters, pushUndo, markCurrentFileDirty, scheduleFullUpdate, beginPreviewTierSession,
  captureSnapshot, touchPreviewTierSession, schedulePreviewUpdate, endPreviewTierSession,
  commitUndoSnapshot, invalidateCurveTexture
}) {
  const curveCanvas = document.getElementById('curveCanvas');
  const curveCtx = curveCanvas.getContext('2d');

  let channel = 'all';
  // The curve that moves all three: their own while they are the same. Where they differ it starts
  // straight and is applied on top of them (`base`). `made`: the channels as it left them.
  let together = null;
  let drag = null;
  let hovered = null;
  let chosen = null;

  function updateCurveFromPoints(name) {
    const lut = buildCurveLut(state.curvePoints[name]);
    const curve = state.curves[name];
    for (let i = 0; i < 256; i++) curve[i] = lut[i];

    invalidateCurveTexture();
  }

  function edited() {
    if (channel !== 'all') return state.curvePoints[channel];
    const now = JSON.stringify(state.curvePoints);
    if (together?.made !== now) {
      const same = sameCurves(state.curvePoints);
      together = {
        points: same ? copy(state.curvePoints.r) : getCurvePresetPoints('linear'),
        base: same ? null : Object.fromEntries(CHANNELS.map(name => [name, copy(state.curvePoints[name])])),
        made: now,
      };
    }
    return together.points;
  }
  function setEdited(points) {
    const target = edited();
    target.splice(0, target.length, ...copy(points));
    if (channel === 'all') {
      for (const name of CHANNELS) {
        state.curvePoints[name] = together.base ? composeCurves(together.base[name], target) : copy(target);
        updateCurveFromPoints(name);
      }
      together.made = JSON.stringify(state.curvePoints);
    } else {
      updateCurveFromPoints(channel);
    }
    markCurrentFileDirty();
  }

  // The curve canvas's CSS size, kept by the layout observer (Window Resize
  // section). Draws read it instead of layout, and reallocate the backing
  // store only when it changed.
  const curveLayout = { observed: false, width: 0, height: 0 };
  // The canvas's client rect for the rest of a drag; dropped on resize and
  // on any scroll.
  let curveDragRect = null;
  function invalidateCurveBounds() { curveDragRect = null; }

  function renderCurve() {
    const width = curveLayout.observed ? curveLayout.width : curveCanvas.offsetWidth;
    const height = curveLayout.observed ? curveLayout.height : curveCanvas.offsetHeight;
    // Hidden (closed drawer, other tab): nothing to draw. The observer draws
    // it when it is revealed.
    if (curveLayout.observed && !(width > 0 && height > 0)) return;
    if (curveCanvas.width !== width * 2 || curveCanvas.height !== height * 2) {
      curveCanvas.width = width * 2;
      curveCanvas.height = height * 2;
      uiDebugCounters.curveCanvasResizes++;
    }
    curveCtx.setTransform(1, 0, 0, 1, 0, 0);
    curveCtx.fillStyle = '#1b1b1b';
    curveCtx.fillRect(0, 0, width * 2, height * 2);
    curveCtx.translate(MARGIN * 2, MARGIN * 2);
    const cw = (width - MARGIN * 2) * 2;
    const ch = (height - MARGIN * 2) * 2;

    const line = (color, lineWidth, from) => {
      curveCtx.strokeStyle = color;
      curveCtx.lineWidth = lineWidth;
      curveCtx.beginPath();
      from();
      curveCtx.stroke();
    };
    line('#3a3a3a', 1, () => {
      for (let i = 0; i <= 4; i++) {
        curveCtx.moveTo((i / 4) * cw, 0);
        curveCtx.lineTo((i / 4) * cw, ch);
        curveCtx.moveTo(0, (i / 4) * ch);
        curveCtx.lineTo(cw, (i / 4) * ch);
      }
    });
    line('#4c4c4c', 1, () => { curveCtx.moveTo(0, ch); curveCtx.lineTo(cw, 0); });

    const points = edited();
    const trace = curve => () => {
      for (let i = 0; i < 256; i++) curveCtx.lineTo((i / 255) * cw, ch - (curve[i] / 255) * ch);
    };
    const apart = channel === 'all' && Boolean(together.base);
    if (apart) for (const name of CHANNELS) line(LINES[name], 1.5, trace(state.curves[name]));
    line(LINES[channel], 2, trace(apart ? buildCurveLut(points) : state.curves[channel === 'all' ? 'r' : channel]));

    const focused = document.activeElement === curveCanvas;
    points.forEach((point, index) => {
      const active = hovered === index || drag?.index === index || (focused && chosen === index);
      curveCtx.beginPath();
      curveCtx.arc((point.x / 255) * cw, ch - (point.y / 255) * ch, active ? 8 : 6, 0, Math.PI * 2);
      curveCtx.fillStyle = active ? LINES[channel] : '#1b1b1b';
      curveCtx.fill();
      curveCtx.strokeStyle = LINES[channel];
      curveCtx.lineWidth = 2;
      curveCtx.stroke();
    });
  }

  function replaceCurve(label, change) {
    pushUndo(label);
    change();
    chosen = null;
    renderCurve();
    scheduleFullUpdate();
  }

  const tabs = [...document.querySelectorAll('.curve-tab')];
  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      for (const other of tabs) other.classList.toggle('active', other === tab);
      channel = tab.dataset.channel;
      hovered = chosen = null;
      renderCurve();
    });
  }
  for (const button of document.querySelectorAll('.curve-preset-btn[data-preset]')) {
    button.addEventListener('click', () => replaceCurve('curvePreset', () => setEdited(getCurvePresetPoints(button.dataset.preset))));
  }
  document.getElementById('resetCurveBtn').addEventListener('click', () => replaceCurve('curveReset', () => {
    // Every channel, not only the one shown.
    for (const name of CHANNELS) {
      state.curvePoints[name] = getCurvePresetPoints('linear');
      updateCurveFromPoints(name);
    }
    markCurrentFileDirty();
  }));

  function positionOf(event) {
    const rect = curveDragRect || curveCanvas.getBoundingClientRect();
    const width = rect.width - MARGIN * 2, height = rect.height - MARGIN * 2;
    const left = event.clientX - rect.left - MARGIN, top = event.clientY - rect.top - MARGIN;
    return {
      x: Math.max(0, Math.min(255, Math.round((left / width) * 255))),
      y: Math.max(0, Math.min(255, 255 - Math.round((top / height) * 255))),
      left, top, width, height,
      outside: event.clientX < rect.left - OUTSIDE || event.clientX > rect.right + OUTSIDE
        || event.clientY < rect.top - OUTSIDE || event.clientY > rect.bottom + OUTSIDE,
    };
  }
  const near = (at, reach) => findNearPointIndex(edited(), at.left, at.top, at.width, at.height, reach);
  const isEnd = index => index === 0 || index === edited().length - 1;

  let lastPress = { index: -1, time: -Infinity };
  curveCanvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    curveCanvas.focus({ preventScroll: true });
    curveDragRect = curveCanvas.getBoundingClientRect();
    const at = positionOf(event);
    let index = near(at, event.pointerType === 'mouse' ? 9 : 18);
    if (index >= 0 && index === lastPress.index && event.timeStamp - lastPress.time < DOUBLE_PRESS_MS && !isEnd(index)) {
      lastPress = { index: -1, time: -Infinity };
      replaceCurve('curvePointDelete', () => setEdited(edited().filter((point, i) => i !== index)));
      return;
    }
    beginPreviewTierSession('curve');
    drag = { id: event.pointerId, before: captureSnapshot('curveEdit'), changed: false, points: copy(edited()), index };
    if (index < 0) {
      index = drag.index = insertCurvePoint(drag.points, at.x, at.y);
      drag.changed = true;
      setEdited(drag.points);
      schedulePreviewUpdate();
    }
    lastPress = { index, time: event.timeStamp };
    chosen = index;
    try { curveCanvas.setPointerCapture(event.pointerId); } catch { /* let go already */ }
    curveCanvas.style.cursor = 'grabbing';
    renderCurve();
  });
  takeTouchDrags(curveCanvas);
  curveCanvas.addEventListener('pointermove', event => {
    const at = positionOf(event);
    if (!drag) {
      if (event.pointerType !== 'mouse') return;
      const over = near(at, 9);
      if (over === (hovered ?? -1)) return;
      hovered = over < 0 ? null : over;
      curveCanvas.style.cursor = over < 0 ? 'crosshair' : 'grab';
      renderCurve();
      return;
    }
    if (drag.id !== event.pointerId) return;
    touchPreviewTierSession('curve');
    const point = drag.points[drag.index];
    const was = `${point.x},${point.y},${drag.gone}`;
    moveCurvePoint(drag.points, drag.index, at.x, at.y);
    drag.gone = at.outside && drag.index > 0 && drag.index < drag.points.length - 1;
    if (was === `${point.x},${point.y},${drag.gone}`) return;
    drag.changed = true;
    setEdited(drag.gone ? drag.points.filter(other => other !== point) : drag.points);
    renderCurve();
    schedulePreviewUpdate();
  });
  function endDrag(event) {
    if (drag?.id !== event.pointerId) return;
    endPreviewTierSession('pointerup', 'curve');
    curveDragRect = null;
    const { before, changed, gone } = drag;
    drag = null;
    if (gone) chosen = null;
    if (changed) {
      commitUndoSnapshot(before);
      scheduleFullUpdate();
    }
    curveCanvas.style.cursor = 'crosshair';
    renderCurve();
  }
  curveCanvas.addEventListener('pointerup', endDrag);
  curveCanvas.addEventListener('pointercancel', endDrag);
  curveCanvas.addEventListener('pointerleave', () => {
    if (drag || hovered === null) return;
    hovered = null;
    renderCurve();
  });

  // Presses close together are one step to undo.
  let keyed = -Infinity;
  function editByKey(event, label, change) {
    const points = copy(edited());
    if (change(points) === false) return;
    if (event.timeStamp - keyed > 1000 || label !== 'curveEdit') pushUndo(label);
    keyed = event.timeStamp;
    setEdited(points);
    renderCurve();
    scheduleFullUpdate();
  }
  curveCanvas.addEventListener('keydown', event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const last = edited().length - 1;
    const at = Math.min(chosen ?? 0, last);
    const step = event.shiftKey ? 10 : 1;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      chosen = Math.max(0, Math.min(last, at + (event.key === 'ArrowLeft' ? -1 : 1)));
      renderCurve();
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      chosen = at;
      editByKey(event, 'curveEdit', points => { points[at].y = Math.max(0, Math.min(255, points[at].y + (event.key === 'ArrowUp' ? step : -step))); });
    } else if (event.key === 'Enter') {
      const next = Math.min(at, last - 1);
      editByKey(event, 'curveEditAdd', points => {
        const x = Math.round((points[next].x + points[next + 1].x) / 2);
        if (x === points[next].x || x === points[next + 1].x) return false;
        chosen = insertCurvePoint(points, x, buildCurveLut(points)[x]);
      });
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      if (isEnd(at)) return;
      chosen = at - 1;
      editByKey(event, 'curvePointDelete', points => { points.splice(at, 1); });
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  });
  curveCanvas.addEventListener('focus', () => { chosen ??= 0; renderCurve(); });
  curveCanvas.addEventListener('blur', renderCurve);

  return {
    renderCurve, updateCurveFromPoints, curveCanvas, curveLayout, invalidateCurveBounds
  };
}
