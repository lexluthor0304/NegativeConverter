import { composeSprocketFrame, composeSprocketFrameBackground, getSprocketFrameMetrics,
  areSprocketFrameFontsReady, naturalGateOf } from './sprocketFrame.js';

// Retain only border strips, never a second full photograph. Returned pixels
// always belong to the caller. One entry bounds the cache across a whole roll.
export function createSprocketFrameCache(maxBytes = 128 * 1024 * 1024) {
  let cached = null;
  const compose = (source, options = {}) => {
    // Smear samples the photograph itself, which callers may edit in place.
    if (options.edgeMarkings?.overexposedSprockets) return composeSprocketFrame(source, options);
    const key = JSON.stringify([source.width, source.height, options, areSprocketFrameFontsReady(options)]);
    if (cached?.key !== key) {
      cached = null;
      const portrait = source.height > source.width;
      const metrics = getSprocketFrameMetrics(portrait ? source.height : source.width,
        portrait ? source.width : source.height, options);
      const x = portrait ? metrics.bandHeight : metrics.sideMargin;
      const y = portrait ? metrics.sideMargin : metrics.bandHeight;
      const width = portrait ? metrics.outputHeight : metrics.outputWidth;
      const height = portrait ? metrics.outputWidth : metrics.outputHeight;
      const bytes = (width * height - source.width * source.height) * 4;
      if (bytes > maxBytes) return composeSprocketFrame(source, options);
      const background = composeSprocketFrameBackground(source, options);
      const rects = [[0, 0, width, y], [0, y + source.height, width, y],
        [0, y, x, source.height], [x + source.width, y, x, source.height]];
      // Natural film: the gate's shadow on the photo's outer band, as film
      // with its share as alpha; mixed into each photo as the compose does.
      const gate = naturalGateOf(source.width, source.height, options);
      const d = gate ? Math.min(gate.depth, Math.floor(source.width / 2), Math.floor(source.height / 2)) : 0;
      const gateRects = d > 0 ? [[x, y, source.width, d], [x, y + source.height - d, source.width, d],
        [x, y + d, d, source.height - 2 * d], [x + source.width - d, y + d, d, source.height - 2 * d]] : [];
      const strips = rects.map(([left, top, w, h]) => {
        const data = new Uint8ClampedArray(w * h * 4);
        for (let row = 0; row < h; row++) {
          const offset = ((top + row) * width + left) * 4;
          data.set(background.data.subarray(offset, offset + w * 4), row * w * 4);
        }
        return { left, top, w, h, data };
      });
      const gateStrips = gateRects.map(([left, top, w, h]) => {
        const data = new Uint8ClampedArray(w * h * 4);
        for (let row = 0; row < h; row++) {
          const offset = ((top + row) * width + left) * 4;
          data.set(background.data.subarray(offset, offset + w * 4), row * w * 4);
        }
        return { left, top, w, h, data };
      });
      cached = { key, width, height, x, y, strips, gateStrips, bytes };
    }
    const { width, height, x, y, strips, gateStrips } = cached;
    const data = new Uint8ClampedArray(width * height * 4);
    for (const strip of strips) for (let row = 0; row < strip.h; row++) {
      data.set(strip.data.subarray(row * strip.w * 4, (row + 1) * strip.w * 4),
        ((strip.top + row) * width + strip.left) * 4);
    }
    for (let row = 0; row < source.height; row++) {
      data.set(source.data.subarray(row * source.width * 4, (row + 1) * source.width * 4),
        ((y + row) * width + x) * 4);
    }
    for (const strip of gateStrips) for (let row = 0; row < strip.h; row++) {
      for (let col = 0; col < strip.w; col++) {
        const i = (row * strip.w + col) * 4, a = strip.data[i + 3];
        if (!a) continue;
        const o = ((strip.top + row) * width + strip.left + col) * 4, keep = 255 - a;
        data[o] = Math.round((data[o] * keep + strip.data[i] * a) / 255);
        data[o + 1] = Math.round((data[o + 1] * keep + strip.data[i + 1] * a) / 255);
        data[o + 2] = Math.round((data[o + 2] * keep + strip.data[i + 2] * a) / 255);
        data[o + 3] = Math.round((data[o + 3] * keep + 255 * a) / 255);
      }
    }
    return new ImageData(data, width, height);
  };
  compose.clear = () => { cached = null; };
  Object.defineProperty(compose, 'bytes', { get: () => cached?.bytes || 0 });
  return compose;
}
