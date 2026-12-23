import { normalizeAngleDegrees } from '../pipeline/imageGeometry.js';
import { resizeRectWithRatio, drawRectWithRatio } from './cropRatio.js';

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function createCropHandles({
  state, getCropDisplayScale, screenToWrapperLocal, clampCropValue, CROP_EDGE_TARGET_PX,
  CROP_HIT_TARGET_PX, CROP_MIN_DISPLAY_PX, getCropRatioLock, sanitizeDraftCropRect, straightenGuideLine,
  STRAIGHTEN_LINE_MIN_DISPLAY_PX, setCropDraftTotalAngle, getCropDraftTotalAngle, canvasContainer,
  updateCropOverlayFromDraft
}) {
  function getCropPointerPosition(clientX, clientY) {
    const draft = state.cropDraft;
    const imageData = draft?.rotatedSize;
    if (!imageData) return null;

    const { scaleX, scaleY } = getCropDisplayScale();
    const local = screenToWrapperLocal(clientX, clientY);
    return {
      x: clampCropValue(local.x * scaleX, 0, imageData.width),
      y: clampCropValue(local.y * scaleY, 0, imageData.height)
    };
  }

  function hitTestCropDraft(position) {
    const draft = state.cropDraft;
    const rect = draft?.rect;
    if (!position || !rect) return 'draw';

    const { scaleX, scaleY } = getCropDisplayScale();
    const edgeX = CROP_EDGE_TARGET_PX * scaleX;
    const edgeY = CROP_EDGE_TARGET_PX * scaleY;
    const handleX = CROP_HIT_TARGET_PX * scaleX;
    const handleY = CROP_HIT_TARGET_PX * scaleY;
    const right = rect.left + rect.width;
    const bottom = rect.top + rect.height;
    const withinX = position.x >= rect.left - edgeX && position.x <= right + edgeX;
    const withinY = position.y >= rect.top - edgeY && position.y <= bottom + edgeY;
    const nearLeft = Math.abs(position.x - rect.left) <= handleX && withinY;
    const nearRight = Math.abs(position.x - right) <= handleX && withinY;
    const nearTop = Math.abs(position.y - rect.top) <= handleY && withinX;
    const nearBottom = Math.abs(position.y - bottom) <= handleY && withinX;

    if (nearLeft && nearTop) return 'nw';
    if (nearRight && nearTop) return 'ne';
    if (nearRight && nearBottom) return 'se';
    if (nearLeft && nearBottom) return 'sw';
    if (nearTop) return 'n';
    if (nearRight) return 'e';
    if (nearBottom) return 's';
    if (nearLeft) return 'w';
    if (position.x >= rect.left && position.x <= right && position.y >= rect.top && position.y <= bottom) {
      return 'move';
    }
    return 'draw';
  }

  function getCropCursor(hit) {
    switch (hit) {
      case 'move': return 'move';
      case 'n':
      case 's': return 'ns-resize';
      case 'e':
      case 'w': return 'ew-resize';
      case 'ne':
      case 'sw': return 'nesw-resize';
      case 'nw':
      case 'se': return 'nwse-resize';
      default: return 'crosshair';
    }
  }

  function getCropMinSize(imageData) {
    const { scaleX, scaleY } = getCropDisplayScale();
    return {
      width: Math.max(1, Math.min(imageData.width, CROP_MIN_DISPLAY_PX * scaleX)),
      height: Math.max(1, Math.min(imageData.height, CROP_MIN_DISPLAY_PX * scaleY))
    };
  }

  function resizeDraftRect(startRect, mode, position) {
    const draft = state.cropDraft;
    const imageData = draft?.rotatedSize;
    if (!imageData || !startRect) return null;

    const minSize = getCropMinSize(imageData);
    const lock = getCropRatioLock();
    const locked = lock && resizeRectWithRatio(startRect, mode, position, lock.ratio, imageData, minSize, { orientation: lock.orientation });
    if (locked) return locked;

    let left = startRect.left;
    let top = startRect.top;
    let right = startRect.left + startRect.width;
    let bottom = startRect.top + startRect.height;

    if (mode.includes('w')) left = position.x;
    if (mode.includes('e')) right = position.x;
    if (mode.includes('n')) top = position.y;
    if (mode.includes('s')) bottom = position.y;

    if (right - left < minSize.width) {
      if (mode.includes('w')) left = right - minSize.width;
      else right = left + minSize.width;
    }
    if (bottom - top < minSize.height) {
      if (mode.includes('n')) top = bottom - minSize.height;
      else bottom = top + minSize.height;
    }

    left = clampCropValue(left, 0, imageData.width - minSize.width);
    top = clampCropValue(top, 0, imageData.height - minSize.height);
    right = clampCropValue(right, left + minSize.width, imageData.width);
    bottom = clampCropValue(bottom, top + minSize.height, imageData.height);

    return {
      left,
      top,
      width: right - left,
      height: bottom - top
    };
  }

  function drawDraftRect(start, position) {
    const draft = state.cropDraft;
    const imageData = draft?.rotatedSize;
    if (!imageData || !start || !position) return null;

    const lock = getCropRatioLock();
    const locked = lock && drawRectWithRatio(start, position, lock.ratio, imageData, getCropMinSize(imageData), { orientation: lock.orientation });
    if (locked) return locked;

    return sanitizeDraftCropRect({
      left: Math.min(start.x, position.x),
      top: Math.min(start.y, position.y),
      width: Math.abs(position.x - start.x),
      height: Math.abs(position.y - start.y)
    }, imageData);
  }

  function positionStraightenGuideLine(line) {
    if (!straightenGuideLine || !line) return;

    const { scaleX, scaleY } = getCropDisplayScale();
    const x1 = line.start.x / scaleX;
    const y1 = line.start.y / scaleY;
    const x2 = line.current.x / scaleX;
    const y2 = line.current.y / scaleY;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx) * 180 / Math.PI;

    straightenGuideLine.style.display = 'block';
    straightenGuideLine.style.left = x1 + 'px';
    straightenGuideLine.style.top = y1 + 'px';
    straightenGuideLine.style.width = Math.max(1, length) + 'px';
    straightenGuideLine.style.transform = `rotate(${angle}deg)`;
  }

  function hideStraightenGuideLine() {
    if (!straightenGuideLine) return;
    straightenGuideLine.style.display = 'none';
  }

  function getNearestAxisCorrection(lineAngle) {
    const candidates = [0, 90, -90, 180, -180]
      .map(target => normalizeAngleDegrees(target - lineAngle));
    const best = candidates.reduce((closest, candidate) => (
      Math.abs(candidate) < Math.abs(closest) ? candidate : closest
    ), candidates[0]);
    return clampCropValue(best, -45, 45);
  }

  function averageCropAngles(angles) {
    if (!angles.length) return 0;
    const base = angles[0];
    const avgDelta = angles.reduce((sum, angle) => (
      sum + normalizeAngleDegrees(angle - base)
    ), 0) / angles.length;
    return normalizeAngleDegrees(base + avgDelta);
  }

  function finishStraightenLine(interaction) {
    const draft = state.cropDraft;
    if (!draft || !interaction?.start || !interaction?.current) return;

    const { scaleX, scaleY } = getCropDisplayScale();
    const dx = interaction.current.x - interaction.start.x;
    const dy = interaction.current.y - interaction.start.y;
    const displayLength = Math.hypot(dx / scaleX, dy / scaleY);
    if (displayLength < STRAIGHTEN_LINE_MIN_DISPLAY_PX) return;

    const lineAngle = Math.atan2(dy, dx) * 180 / Math.PI;
    const correction = getNearestAxisCorrection(lineAngle);
    const targetAngle = normalizeAngleDegrees((interaction.startAngle || 0) + correction);
    draft.straightenLineAngles = [...(draft.straightenLineAngles || []), targetAngle].slice(-2);
    setCropDraftTotalAngle(averageCropAngles(draft.straightenLineAngles), { keepLineSamples: true });
  }

  function startCropDrag(clientX, clientY, options = {}) {
    const draft = state.cropDraft;
    if (!state.cropping || !draft) return;

    const position = getCropPointerPosition(clientX, clientY);
    if (!position) return;
    const startStraightenLine = Boolean(options.straightenLine);
    if (startStraightenLine) {
      draft.interaction = {
        mode: 'straighten-line',
        start: position,
        current: position,
        startAngle: getCropDraftTotalAngle()
      };
      state.cropStart = position;
      state.croppingActive = true;
      positionStraightenGuideLine(draft.interaction);
      canvasContainer.style.cursor = 'crosshair';
      return;
    }

    const mode = hitTestCropDraft(position);

    draft.interaction = {
      mode,
      start: position,
      startRect: draft.rect ? { ...draft.rect } : null
    };

    if (mode === 'draw') draft.rect = drawDraftRect(position, position);

    state.cropStart = position;
    state.croppingActive = true;
    canvasContainer.style.cursor = getCropCursor(mode);
    updateCropOverlayFromDraft();
  }

  function updateCropDrag(clientX, clientY) {
    const draft = state.cropDraft;
    const imageData = draft?.rotatedSize;
    const interaction = draft?.interaction;
    if (!state.cropping || !state.croppingActive || !interaction || !imageData) return;

    const position = getCropPointerPosition(clientX, clientY);
    if (!position) return;

    if (interaction.mode === 'straighten-line') {
      interaction.current = position;
      positionStraightenGuideLine(interaction);
    } else if (interaction.mode === 'move') {
      const startRect = interaction.startRect;
      const dx = position.x - interaction.start.x;
      const dy = position.y - interaction.start.y;
      draft.rect = sanitizeDraftCropRect({
        left: startRect.left + dx,
        top: startRect.top + dy,
        width: startRect.width,
        height: startRect.height
      }, imageData);
    } else if (interaction.mode === 'draw') {
      draft.rect = drawDraftRect(interaction.start, position);
    } else {
      draft.rect = resizeDraftRect(interaction.startRect, interaction.mode, position);
    }

    updateCropOverlayFromDraft();
  }

  function finishCropDrag() {
    if (!state.cropping) return;
    const interaction = state.cropDraft?.interaction;
    state.croppingActive = false;
    if (interaction?.mode === 'straighten-line') {
      finishStraightenLine(interaction);
      hideStraightenGuideLine();
    }
    if (state.cropDraft) state.cropDraft.interaction = null;
    canvasContainer.style.cursor = 'crosshair';
    updateCropOverlayFromDraft();
  }

  // The box by key: an arrow moves it by a pixel of the screen, with Shift by ten. With Alt it
  // moves the right or the lower edge instead, within the ratio that is set.
  function onCropKey(event) {
    const way = ARROWS[event.key], draft = state.cropDraft;
    if (!way || !state.cropping || state.croppingActive || !draft?.rect || !draft.rotatedSize) return;
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.target?.closest?.('input, select, textarea, [contenteditable], dialog, details[open] summary')) return;
    event.preventDefault();
    const { scaleX, scaleY } = getCropDisplayScale(), by = (event.shiftKey ? 10 : 1) / (state.zoomLevel || 1);
    const dx = way[0] * by * scaleX, dy = way[1] * by * scaleY, { left, top, width, height } = draft.rect;
    draft.rect = event.altKey ? resizeDraftRect(draft.rect, way[0] ? 'e' : 's', { x: left + width + dx, y: top + height + dy })
      : sanitizeDraftCropRect({ left: left + dx, top: top + dy, width, height }, draft.rotatedSize);
    updateCropOverlayFromDraft();
  }

  function updateCropHoverCursor(clientX, clientY, options = {}) {
    if (!state.cropping || state.croppingActive) return;
    if (options.straightenLine) {
      canvasContainer.style.cursor = 'crosshair';
      return;
    }
    const position = getCropPointerPosition(clientX, clientY);
    canvasContainer.style.cursor = getCropCursor(hitTestCropDraft(position));
  }

  function shouldStartStraightenLine(event) {
    return Boolean(event.metaKey || event.ctrlKey);
  }

  return {
    getCropMinSize, onCropKey, startCropDrag, shouldStartStraightenLine, updateCropDrag, updateCropHoverCursor,
    finishCropDrag
  };
}
