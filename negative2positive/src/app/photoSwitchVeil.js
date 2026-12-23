// The veil over the viewer while another photo opens: whose photo it is, and that photo's own
// pixels as soon as there are any.
import { writeDirectly } from './domWriter.js';
import { interpolateText } from './textUtils.js';

/**
 * Presentation surfaces inside the viewer-local switch veil.
 *
 * A cold target's own pixels (the retained 1200 px `photoPreviews` copy, its
 * filmstrip thumbnail or a provisional embedded-preview frame) are drawn here,
 * on the veil's opaque background, never on #canvas: they cannot inherit the
 * outgoing zoom/pan or touch display state, and nothing needs restoring on an
 * error. Everything shown is presentation-only and bound to one target; it is
 * released whenever the veil hides or the target changes.
 */
export function createPhotoSwitchPresentation(feedback, { label = () => '' } = {}) {
  const surface = kind => feedback.querySelector(`[data-surface="${kind}"]`);
  const suffix = () => feedback.querySelector('.studio-photo-switch-provisional');
  let target = null;
  let bitmapContext = null;
  const reveal = (item, kind, shown) => {
    target = item;
    for (const name of ['image', 'thumbnail', 'bitmap']) {
      const node = surface(name);
      if (node) node.hidden = name !== shown;
    }
    feedback.dataset.provisional = kind;
    const chip = suffix();
    if (chip) chip.textContent = label();
  };
  const presentation = {
    get target() { return target; },
    get kind() { return feedback.dataset.provisional || null; },
    // The retained converted copy (ImageData), drawn synchronously.
    showImageData(item, image, kind = 'cached') {
      const canvas = surface('image');
      if (!canvas || !image?.width || !image?.height) return false;
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d').putImageData(image, 0, 0);
      reveal(item, kind, 'image');
      return true;
    },
    // A filmstrip thumbnail (data URL of any kind), upscaled by the browser.
    showUrl(item, url, kind = 'thumbnail') {
      const image = surface('thumbnail');
      if (!image || !url) return false;
      if (image.getAttribute('src') !== url) image.src = url;
      reveal(item, kind, 'thumbnail');
      return true;
    },
    // A provisional ImageBitmap: transferFromImageBitmap does no per-pixel
    // main-thread work and takes ownership of the bitmap.
    showBitmap(item, bitmap, kind = 'embedded') {
      const canvas = surface('bitmap');
      bitmapContext ||= canvas?.getContext('bitmaprenderer');
      if (!bitmapContext || !bitmap) { bitmap?.close?.(); return false; }
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      bitmapContext.transferFromImageBitmap(bitmap);
      reveal(item, kind, 'bitmap');
      return true;
    },
    // The Studio flush calls these two with its diffed writer (`set`), so an
    // unchanged label or a released veil writes nothing and every write is
    // counted (R1-116).
    relabel(set = writeDirectly) {
      set(suffix(), 'textContent', target ? label() : '');
    },
    clear(set = writeDirectly) {
      if (!target && !feedback.dataset.provisional) return;
      target = null;
      set(feedback, 'dataset.provisional', undefined);
      const canvas = surface('image');
      if (canvas) { set(canvas, 'hidden', true); set(canvas, 'width', 0); set(canvas, 'height', 0); }
      const image = surface('thumbnail');
      if (image) { set(image, 'hidden', true); set(image, '@src', null); }
      const bitmap = surface('bitmap');
      if (bitmap) {
        set(bitmap, 'hidden', true);
        try { bitmapContext?.transferFromImageBitmap(null); } catch { /* engines without the null release */ }
      }
      set(suffix(), 'textContent', '');
    },
  };
  return presentation;
}

// Keep switching feedback separate from background thumbnail work: a tile can
// have its canonical preview ready while its full editor source is still loading.
// The Studio flush passes its diffed writer, and `rows: false` when neither the
// target, the current photo, the rendered rows nor the language changed.
export function syncPhotoSwitchFeedback({ state, document, text, rows = true, set = writeDirectly, presentation = null }) {
  const item = document.body.dataset.photoSwitching === 'true'
    && state.fileQueue.includes(state.photoSwitchTarget) ? state.photoSwitchTarget : null;
  const message = item ? interpolateText(text(state.photoSwitchPhase === 'preparing' ? 'preparingPhoto' : 'openingPhoto'), { name: item.file.name }) : '';
  set(document.getElementById('studioPhotoSwitchFeedback'), 'hidden', !item);
  // A presentation belongs to exactly one target and ends with the veil.
  if (presentation && presentation.target !== item) presentation.clear(set);
  else presentation?.relabel(set);
  set(document.getElementById('studioPhotoSwitchMessage'), 'textContent', message);
  set(document.getElementById('studioPhotoSwitchHint'), 'textContent', item ? text('photoSwitchHint') : '');
  set(document.getElementById('canvasContainer'), '@aria-busy', String(Boolean(item)));
  if (!rows) return item ? { item, message } : null;
  for (const button of document.querySelectorAll('#fileListItems .file-list-name')) {
    const target = Boolean(item && state.fileQueue[Number(button.dataset.index)] === item);
    set(button, 'dataset.photoSwitchTarget', target ? 'true' : undefined);
    // The list renderer memoizes its last active index. Immediate feedback
    // changes the DOM between list renders, so also reconcile on cleanup:
    // returning to the outgoing photo may otherwise be a memoized no-op.
    const active = item ? target : Number(button.dataset.index) === state.currentFileIndex;
    set(button.closest('.file-list-item'), '.active', active);
    set(button, '@aria-current', active ? 'true' : null);
    const previewPending = button.dataset.previewState === 'pending';
    set(button, '@aria-busy', String(target || previewPending));
    let badge = button.querySelector('.file-list-switch-state');
    if (target && !badge) {
      badge = document.createElement('span');
      badge.className = 'file-list-switch-state';
      button.append(badge);
    }
    if (badge) {
      set(badge, 'hidden', !target);
      set(badge, 'textContent', target ? text('photoSwitchTile') : '');
    }
  }
  return item ? { item, message } : null;
}

// The veil itself. The live region announces the message only; the image surfaces and the
// "preview" suffix are presentational.
export function createPhotoSwitchVeil() {
  const veil = document.createElement('div');
  veil.id = 'studioPhotoSwitchFeedback';
  veil.hidden = true;
  veil.setAttribute('role', 'status');
  veil.setAttribute('aria-live', 'polite');
  veil.setAttribute('aria-atomic', 'true');
  veil.innerHTML = `
    <canvas class="studio-photo-switch-image" data-surface="image" aria-hidden="true" hidden></canvas>
    <img class="studio-photo-switch-image" data-surface="thumbnail" alt="" hidden>
    <canvas class="studio-photo-switch-image" data-surface="bitmap" aria-hidden="true" hidden></canvas>
    <div class="studio-photo-switch-card">
      <span class="studio-photo-switch-indicator" aria-hidden="true"></span>
      <strong id="studioPhotoSwitchMessage"></strong>
      <span class="studio-photo-switch-provisional" aria-hidden="true"></span>
      <p id="studioPhotoSwitchHint"></p>
    </div>`;
  // The viewer stays visible, but dragging or clicking its loading surface must not pan,
  // sample or repair the outgoing photo underneath it.
  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick', 'wheel']) {
    veil.addEventListener(type, event => {
      event.preventDefault();
      event.stopPropagation();
    }, { passive: false });
  }
  return veil;
}
