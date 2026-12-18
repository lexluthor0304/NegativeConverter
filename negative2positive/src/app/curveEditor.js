import { buildCurveLut, getCurvePresetPoints, insertCurvePoint, moveCurvePoint, findNearPointIndex } from './curveMath.js';

export function mountCurveEditor({
  state, uiDebugCounters, pushUndo, markCurrentFileDirty, scheduleFullUpdate, beginPreviewTierSession,
  captureSnapshot, touchPreviewTierSession, schedulePreviewUpdate, endPreviewTierSession,
  commitUndoSnapshot, updateUndoRedoButtons, invalidateCurveTexture
}) {
  const curveCanvas = document.getElementById('curveCanvas');
  const curveCtx = curveCanvas.getContext('2d');

  // ===========================================
  // Curve Editor (Lightroom-style with control points)
  // ===========================================
  let currentCurveChannel = 'r';
  let draggingPoint = null;
  let hoveredPoint = null;

  // Update the 256-value curve from control points (math in curveMath.js)
  function updateCurveFromPoints(channel) {
    const lut = buildCurveLut(state.curvePoints[channel]);
    const curve = state.curves[channel];
    for (let i = 0; i < 256; i++) curve[i] = lut[i];

    invalidateCurveTexture();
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
    const cw = width * 2;
    const ch = height * 2;
    if (curveCanvas.width !== cw || curveCanvas.height !== ch) {
      curveCanvas.width = cw;
      curveCanvas.height = ch;
      uiDebugCounters.curveCanvasResizes++;
    } else {
      curveCtx.clearRect(0, 0, cw, ch);
    }

    curveCtx.fillStyle = '#111';
    curveCtx.fillRect(0, 0, cw, ch);

    // Grid lines
    curveCtx.strokeStyle = '#333';
    curveCtx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const x = (i / 4) * cw;
      const y = (i / 4) * ch;
      curveCtx.beginPath();
      curveCtx.moveTo(x, 0);
      curveCtx.lineTo(x, ch);
      curveCtx.stroke();
      curveCtx.beginPath();
      curveCtx.moveTo(0, y);
      curveCtx.lineTo(cw, y);
      curveCtx.stroke();
    }

    // Diagonal reference line
    curveCtx.strokeStyle = '#444';
    curveCtx.beginPath();
    curveCtx.moveTo(0, ch);
    curveCtx.lineTo(cw, 0);
    curveCtx.stroke();

    // Draw the curve
    const colors = { r: '#ff6b6b', g: '#69db7c', b: '#74c0fc' };
    curveCtx.strokeStyle = colors[currentCurveChannel];
    curveCtx.lineWidth = 2;
    curveCtx.beginPath();

    const curve = state.curves[currentCurveChannel];
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * cw;
      const y = ch - (curve[i] / 255) * ch;
      if (i === 0) curveCtx.moveTo(x, y);
      else curveCtx.lineTo(x, y);
    }
    curveCtx.stroke();

    // Draw control points
    const points = state.curvePoints[currentCurveChannel];
    points.forEach((point, index) => {
      const px = (point.x / 255) * cw;
      const py = ch - (point.y / 255) * ch;
      const isHovered = hoveredPoint === index;
      const isDragging = draggingPoint === index;

      // Point circle
      curveCtx.beginPath();
      curveCtx.arc(px, py, isHovered || isDragging ? 8 : 6, 0, Math.PI * 2);
      curveCtx.fillStyle = isDragging ? '#fff' : (isHovered ? colors[currentCurveChannel] : '#222');
      curveCtx.fill();
      curveCtx.strokeStyle = colors[currentCurveChannel];
      curveCtx.lineWidth = 2;
      curveCtx.stroke();
    });
  }

  function setCurvePreset(preset) {
    pushUndo('curvePreset');
    state.curvePoints[currentCurveChannel] = getCurvePresetPoints(preset);
    updateCurveFromPoints(currentCurveChannel);
    renderCurve();
    markCurrentFileDirty();
    scheduleFullUpdate();
  }

  document.querySelectorAll('.curve-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.curve-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      currentCurveChannel = tab.dataset.channel;
      draggingPoint = null;
      hoveredPoint = null;
      renderCurve();
    });
  });

  document.querySelectorAll('.curve-preset-btn').forEach(btn => {
    btn.addEventListener('click', () => setCurvePreset(btn.dataset.preset));
  });

  document.getElementById('resetCurveBtn').addEventListener('click', () => {
    pushUndo('curveReset');
    // Reset ALL channels, not just the current one
    ['r', 'g', 'b'].forEach(channel => {
      state.curvePoints[channel] = [{ x: 0, y: 0 }, { x: 255, y: 255 }];
      updateCurveFromPoints(channel);
    });
    renderCurve();
    markCurrentFileDirty();
    scheduleFullUpdate();
  });

  // Get canvas position from mouse event
  function getCurvePosition(e) {
    const rect = curveDragRect || curveCanvas.getBoundingClientRect();
    const scaleX = curveCanvas.width / rect.width;
    const scaleY = curveCanvas.height / rect.height;
    const canvasX = (e.clientX - rect.left) * scaleX;
    const canvasY = (e.clientY - rect.top) * scaleY;
    return {
      x: Math.max(0, Math.min(255, Math.round((canvasX / curveCanvas.width) * 255))),
      y: Math.max(0, Math.min(255, 255 - Math.round((canvasY / curveCanvas.height) * 255))),
      canvasX,
      canvasY
    };
  }

  // Find point near position
  function findNearPoint(canvasX, canvasY, threshold = 15) {
    return findNearPointIndex(
      state.curvePoints[currentCurveChannel],
      canvasX, canvasY,
      curveCanvas.width, curveCanvas.height,
      threshold
    );
  }

  let curvePreUndoSnapshot = null;

  curveCanvas.addEventListener('mousedown', (e) => {
    beginPreviewTierSession('curve');
    curvePreUndoSnapshot = captureSnapshot('curveEdit');
    curveDragRect = curveCanvas.getBoundingClientRect();
    const pos = getCurvePosition(e);
    const nearPoint = findNearPoint(pos.canvasX, pos.canvasY);

    if (nearPoint >= 0) {
      // Start dragging existing point
      draggingPoint = nearPoint;
    } else {
      // Add new point in sorted order
      draggingPoint = insertCurvePoint(state.curvePoints[currentCurveChannel], pos.x, pos.y);
      updateCurveFromPoints(currentCurveChannel);
      markCurrentFileDirty();
    }
    renderCurve();
  });

  curveCanvas.addEventListener('mousemove', (e) => {
    const pos = getCurvePosition(e);

    if (draggingPoint !== null) {
      touchPreviewTierSession('curve');
      moveCurvePoint(state.curvePoints[currentCurveChannel], draggingPoint, pos.x, pos.y);
      updateCurveFromPoints(currentCurveChannel);
      renderCurve();
      markCurrentFileDirty();
      schedulePreviewUpdate();
    } else {
      // Update hover state
      const nearPoint = findNearPoint(pos.canvasX, pos.canvasY);
      if (nearPoint !== hoveredPoint) {
        hoveredPoint = nearPoint;
        renderCurve();
      }
      curveCanvas.style.cursor = nearPoint >= 0 ? 'grab' : 'crosshair';
    }
  });

  curveCanvas.addEventListener('mouseup', () => {
    endPreviewTierSession('mouseup', 'curve');
    curveDragRect = null;
    if (draggingPoint !== null) {
      if (curvePreUndoSnapshot) {
        commitUndoSnapshot(curvePreUndoSnapshot);
        curvePreUndoSnapshot = null;
        updateUndoRedoButtons();
      }
      draggingPoint = null;
      scheduleFullUpdate();
    }
  });

  curveCanvas.addEventListener('mouseleave', () => {
    endPreviewTierSession('mouseleave', 'curve');
    curveDragRect = null;
    if (draggingPoint !== null) {
      if (curvePreUndoSnapshot) {
        commitUndoSnapshot(curvePreUndoSnapshot);
        curvePreUndoSnapshot = null;
        updateUndoRedoButtons();
      }
      draggingPoint = null;
      scheduleFullUpdate();
    }
    hoveredPoint = null;
    renderCurve();
  });

  // Double-click to remove point (except endpoints)
  curveCanvas.addEventListener('dblclick', (e) => {
    const pos = getCurvePosition(e);
    const nearPoint = findNearPoint(pos.canvasX, pos.canvasY);

    if (nearPoint > 0 && nearPoint < state.curvePoints[currentCurveChannel].length - 1) {
      pushUndo('curvePointDelete');
      state.curvePoints[currentCurveChannel].splice(nearPoint, 1);
      updateCurveFromPoints(currentCurveChannel);
      renderCurve();
      markCurrentFileDirty();
      scheduleFullUpdate();
    }
  });

  // Touch-friendly pointer support for iOS Safari. Keep mouse path above unchanged for PC.
  let activeCurvePointerId = null;

  curveCanvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    e.preventDefault();
    beginPreviewTierSession('curve');
    curvePreUndoSnapshot = captureSnapshot('curveEdit');
    curveDragRect = curveCanvas.getBoundingClientRect();

    const pos = getCurvePosition(e);
    const nearPoint = findNearPoint(pos.canvasX, pos.canvasY);

    if (nearPoint >= 0) {
      draggingPoint = nearPoint;
    } else {
      draggingPoint = insertCurvePoint(state.curvePoints[currentCurveChannel], pos.x, pos.y);
      updateCurveFromPoints(currentCurveChannel);
      markCurrentFileDirty();
    }

    activeCurvePointerId = e.pointerId;
    curveCanvas.setPointerCapture(e.pointerId);
    renderCurve();
  }, { passive: false });

  curveCanvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') return;
    if (activeCurvePointerId !== e.pointerId || draggingPoint === null) return;
    e.preventDefault();
    touchPreviewTierSession('curve');

    const pos = getCurvePosition(e);
    moveCurvePoint(state.curvePoints[currentCurveChannel], draggingPoint, pos.x, pos.y);
    updateCurveFromPoints(currentCurveChannel);
    renderCurve();
    markCurrentFileDirty();
    schedulePreviewUpdate();
  }, { passive: false });

  function finishCurvePointerDrag(pointerId) {
    if (activeCurvePointerId !== pointerId) return;
    endPreviewTierSession('pointerup', 'curve');
    curveDragRect = null;
    if (draggingPoint !== null) {
      if (curvePreUndoSnapshot) {
        commitUndoSnapshot(curvePreUndoSnapshot);
        curvePreUndoSnapshot = null;
        updateUndoRedoButtons();
      }
      draggingPoint = null;
      scheduleFullUpdate();
    }
    if (curveCanvas.hasPointerCapture(pointerId)) {
      curveCanvas.releasePointerCapture(pointerId);
    }
    activeCurvePointerId = null;
  }

  curveCanvas.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'mouse') return;
    finishCurvePointerDrag(e.pointerId);
  });

  curveCanvas.addEventListener('pointercancel', (e) => {
    if (e.pointerType === 'mouse') return;
    finishCurvePointerDrag(e.pointerId);
  });

  return {
    renderCurve, updateCurveFromPoints, curveCanvas, curveLayout, invalidateCurveBounds
  };
}
