// The crop box under the pointer and under the arrow keys.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCropHandles } from './cropHandles.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
// A 1000 x 600 crop picture shown at half size.
function editor({ rect = { left: 200, top: 100, width: 300, height: 200 }, lock = null, zoomLevel = 1 } = {}) {
  const state = { cropping: true, croppingActive: false, zoomLevel, cropDraft: { rect: { ...rect }, rotatedSize: { width: 1000, height: 600 } } };
  let shown = 0;
  const handles = createCropHandles({
    state, getCropDisplayScale: () => ({ scaleX: 2, scaleY: 2 }), screenToWrapperLocal: (x, y) => ({ x, y }), clampCropValue: clamp,
    CROP_EDGE_TARGET_PX: 10, CROP_HIT_TARGET_PX: 14, CROP_MIN_DISPLAY_PX: 28, STRAIGHTEN_LINE_MIN_DISPLAY_PX: 32, getCropRatioLock: () => lock,
    sanitizeDraftCropRect: (box, image) => ({ ...box, left: clamp(box.left, 0, image.width - box.width), top: clamp(box.top, 0, image.height - box.height) }),
    straightenGuideLine: null, setCropDraftTotalAngle() {}, getCropDraftTotalAngle: () => 0, canvasContainer: { style: {} }, updateCropOverlayFromDraft: () => { shown++; }
  });
  const press = (key, fields = {}) => {
    const event = { key, defaultPrevented: false, target: { closest: () => null }, preventDefault() { this.defaultPrevented = true; }, ...fields };
    handles.onCropKey(event);
    return event.defaultPrevented;
  };
  return { state, handles, press, box: () => ['left', 'top', 'width', 'height'].map(key => Math.round(state.cropDraft.rect[key] * 100) / 100), shown: () => shown };
}

test('an arrow moves the box by a pixel of the screen, with Shift by ten, and never out of the picture', () => {
  const e = editor();
  assert.equal(e.press('ArrowRight'), true);
  assert.deepEqual(e.box(), [202, 100, 300, 200]);
  e.press('ArrowUp', { shiftKey: true });
  assert.deepEqual(e.box(), [202, 80, 300, 200]);
  for (let i = 0; i < 20; i++) e.press('ArrowLeft', { shiftKey: true });
  assert.deepEqual(e.box(), [0, 80, 300, 200]);
  assert.equal(e.shown(), 22);
  const near = editor({ zoomLevel: 4 });
  near.press('ArrowDown');
  assert.deepEqual(near.box(), [200, 100.5, 300, 200], 'zoomed in, it moves as little as it shows');
});

test('with Alt it moves the right or the lower edge, within the ratio that is set', () => {
  const e = editor();
  e.press('ArrowRight', { altKey: true });
  e.press('ArrowUp', { altKey: true, shiftKey: true });
  assert.deepEqual(e.box(), [200, 100, 302, 180]);
  const locked = editor({ lock: { ratio: 1.5, orientation: 'landscape' } });
  locked.press('ArrowRight', { altKey: true, shiftKey: true });
  assert.deepEqual(locked.box(), [200, 93.33, 320, 213.33]);
});

test('the keys stay with a field, with the browser and with the photos when no box is drawn', () => {
  const e = editor();
  assert.equal(e.press('ArrowRight', { target: { closest: () => ({}) } }), false, 'the angle slider has them');
  assert.equal(e.press('ArrowRight', { metaKey: true }), false);
  assert.equal(e.press('Home'), false);
  e.state.croppingActive = true;
  assert.equal(e.press('ArrowRight'), false, 'nor while the box is being dragged');
  e.state.croppingActive = false; e.state.cropping = false;
  assert.equal(e.press('ArrowRight'), false);
  assert.deepEqual(e.box(), [200, 100, 300, 200]);
});

test('a drag takes the part of the box it starts on', () => {
  const drag = (from, to, options) => {
    const e = editor(options);
    e.handles.startCropDrag(...from); e.handles.updateCropDrag(...to); e.handles.finishCropDrag();
    return e.box();
  };
  assert.deepEqual(drag([175, 100], [185, 90]), [220, 80, 300, 200], 'inside: moved');
  assert.deepEqual(drag([250, 150], [300, 200]), [200, 100, 400, 300], 'the lower right corner');
  assert.deepEqual(drag([100, 100], [120, 300]), [240, 100, 260, 200], 'the left edge, whatever the height');
  assert.deepEqual(drag([100, 50], [400, 400]), [444, 244, 56, 56], 'never smaller than can be taken hold of');
  assert.deepEqual(drag([20, 20], [60, 70]), [40, 40, 80, 100], 'outside: a new box');
});
