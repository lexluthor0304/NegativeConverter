import { letters } from './session.js';
import { matchedPixels } from './luminance.js';

export class ComparisonError extends Error {}

// Browser colour management handles JPEG and WebP. Use the editor's own
// profile transform for TIFF and PNG before drawing to an sRGB canvas.
export async function decode(entry) {
  let file = entry.file;
  if (typeof file === 'string') {
    if (!/^[a-f0-9]{20}\.(?:png|jpg)$/.test(file)) throw new ComparisonError('无效的示例文件名。');
    const response = await fetch('./generated/' + file);
    if (!response.ok) throw new ComparisonError('示例图不完整，请重新生成。');
    const body = await response.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
    const hash = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
    if (hash !== entry.sha256) throw new ComparisonError('示例图与记录不符，请重新生成。');
    file = new File([body], file, { type: response.headers.get('content-type') || '' });
  }
  const tiff = /\.tiff?$/i.test(file.name);
  if (!tiff && !/\.png$/i.test(file.name)) return createImageBitmap(file);
  const { normalizeScanColor } = await import('../src/silvercore/color/iccTransform.js');
  const read = tiff ? (await import('../src/codecs/tiffFileLoader.js')).decodeTiffBuffer
    : (await import('../src/codecs/pngFileLoader.js')).loadPngFile;
  const frame = await normalizeScanColor(read(await file.arrayBuffer()));
  if (entry.previewGain !== undefined) {
    const pixels = matchedPixels(frame.__image16?.data, entry);
    return createImageBitmap(new ImageData(pixels, frame.width, frame.height));
  }
  return createImageBitmap(frame);
}

export function createViewer(view, scale) {
  let images = [], panes = [], chosen = 0, solo = false;
  let x = 0.5, y = 0.5, zoom = 1, redraw = 0, drag = null;
  const clamp = (v, low, high) => Math.max(low, Math.min(high, v));

  function geometry(canvas, image = images[0]) {
    const ratio = window.devicePixelRatio || 1;
    const { width, height } = canvas.getBoundingClientRect();
    const aspect = image.width / image.height;
    const w = Math.min(width, height * aspect) * zoom;
    const h = w / aspect;
    const ox = 0.5 * Math.min(1, width / w);
    const oy = 0.5 * Math.min(1, height / h);
    x = clamp(x, ox, 1 - ox);
    y = clamp(y, oy, 1 - oy);
    return { ratio, width, height, w, h };
  }
  function draw() {
    redraw = 0;
    panes.forEach(({ canvas, figure, framing }, i) => {
      if (figure.hidden || !canvas.clientWidth || !canvas.clientHeight) return;
      const { ratio, width, height, w, h } = geometry(canvas, framing ? images[i] : images[0]);
      const px = Math.round(width * ratio), py = Math.round(height * ratio);
      if (canvas.width !== px || canvas.height !== py) {
        canvas.width = px;
        canvas.height = py;
      }
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
      ctx.clearRect(0, 0, px, py);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(images[i], Math.round((width / 2 - x * w) * ratio), Math.round((height / 2 - y * h) * ratio),
        Math.round(w * ratio), Math.round(h * ratio));
      scale.textContent = zoom === 1 ? '适合窗口' : Math.round(w * ratio / images[0].width * 100) + '%';
    });
    view.classList.toggle('zoomed', zoom > 1);
  }
  function schedule() {
    if (!redraw) redraw = requestAnimationFrame(draw);
  }
  function magnify(factor, event = null) {
    const next = factor === 0 ? 1 : clamp(zoom * factor, 0.05, 32);
    if (event && next !== zoom) {
      const canvas = event.currentTarget;
      const { w, h } = geometry(canvas);
      const box = canvas.getBoundingClientRect();
      x += (event.clientX - box.left - box.width / 2) * (1 - zoom / next) / w;
      y += (event.clientY - box.top - box.height / 2) * (1 - zoom / next) / h;
    }
    zoom = next;
    if (zoom === 1) x = y = 0.5;
    schedule();
  }
  function actual() {
    const pane = panes.find(p => !p.figure.hidden);
    if (!pane) return;
    const { w, ratio } = geometry(pane.canvas);
    magnify(images[0].width / (w * ratio));
  }
  function enableGestures(canvas) {
    canvas.onwheel = event => {
      event.preventDefault();
      magnify(Math.exp(-event.deltaY * (event.deltaMode ? .15 : .002)), event);
    };
    canvas.ondblclick = event => magnify(zoom === 1 ? 2.5 : 0, event);
    canvas.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      const { w, h } = geometry(canvas);
      drag = { id: event.pointerId, u: event.clientX, v: event.clientY, w, h, x, y };
    };
    canvas.onpointermove = event => {
      if (!drag || event.pointerId !== drag.id) return;
      x = drag.x - (event.clientX - drag.u) / drag.w;
      y = drag.y - (event.clientY - drag.v) / drag.h;
      schedule();
    };
    canvas.onlostpointercapture = () => { drag = null; };
  }
  const observer = new ResizeObserver(schedule);
  observer.observe(view);
  function select(single, index) {
    solo = single;
    chosen = index;
    view.classList.toggle('one', solo);
    panes.forEach(({ figure }, i) => { figure.hidden = solo && i !== chosen; });
    schedule();
  }
  function clear() {
    for (const image of images) image.close();
    images = [];
    panes = [];
    drag = null;
    view.replaceChildren();
    magnify(0);
  }
  function install(loaded, single, { framing = false } = {}) {
    clear();
    images = loaded;
    view.classList.toggle('framing', framing);
    panes = images.map((_, i) => {
      const figure = document.createElement('figure');
      const caption = document.createElement('figcaption');
      const letter = document.createElement('b');
      letter.textContent = letters[i];
      const name = document.createElement('span');
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-label', '版本 ' + letters[i]);
      if (!framing) enableGestures(canvas);
      caption.append(letter, name);
      figure.append(caption, canvas);
      view.append(figure);
      return { canvas, name, figure, framing };
    });
    view.classList.toggle('three', images.length === 3);
    view.classList.toggle('four', images.length === 4);
    select(single, 0);
  }
  function reveal(entries) {
    panes.forEach(({ name }, i) => {
      const entry = entries[i];
      const ev = entry.previewGain === undefined ? '' : ' · ' + Math.log2(entry.previewGain).toFixed(2) + ' EV';
      name.textContent = entry.name + ev;
    });
  }
  return { clear, install, select, reveal, magnify, actual };
}
