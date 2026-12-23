/**
 * dustClick.js - what a click on the photo means while the dust found is shown
 *
 * A click on a marked place is about that whole place; a click anywhere else is about the speck
 * or the hair lying there. Both are answered with a raster ({ rect, brush }, like a brush
 * stroke's), so the regional repair (DustBrush.js) treats them as any other stroke.
 */

// The largest speck a click looks for, as a share of the frame's long side: when the photo is
// shown large, the pointer's own reach is smaller than the dust.
const SPECK_SHARE = 0.004;
// How far a hair is followed from the click, and the most a place may cover, in speck sizes.
const FOLLOWED = 8;
const LARGEST = 6;
// A place is what differs from its surroundings by this share of its own strongest difference.
// Where that would run into the picture, a larger share is tried.
const SHARES = [0.4, 0.55, 0.7, 0.85];
// Less than this (of 255), or this many times the unevenness around it, is no speck.
const LEAST = 7;
const OVER_TEXTURE = 2.5;
// What is marked around a speck, as a share of the frame height: the detector's own margin.
const MARGIN = 0.00075;

/** The marked pixel nearest to `point`, no further than `radius`; null when there is none. */
export function nearestMark(mask, width, height, point, radius) {
  let nearest = null, least = radius * radius;
  for (let y = Math.max(0, point.y - radius); y <= Math.min(height - 1, point.y + radius); y++) {
    for (let x = Math.max(0, point.x - radius); x <= Math.min(width - 1, point.x + radius); x++) {
      const away = (x - point.x) ** 2 + (y - point.y) ** 2;
      if (!mask[y * width + x] || away > least || (nearest && away === least)) continue;
      nearest = { x, y };
      least = away;
    }
  }
  return nearest;
}

/** The places of `mask` with a pixel under the raster, each of them whole; null when there is none. */
export function placesUnder(mask, width, height, { rect, brush }) {
  const found = [], values = [];
  const take = (p) => {
    if (!mask[p]) return;
    found.push(p);
    values.push(mask[p]);
    mask[p] = 0;
  };
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) if (brush[y * rect.width + x]) take((rect.y + y) * width + rect.x + x);
  }
  for (let i = 0; i < found.length; i++) {
    const p = found[i], x = p % width, y = (p - x) / width;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (x + dx >= 0 && x + dx < width && y + dy >= 0 && y + dy < height) take(p + dy * width + dx);
      }
    }
  }
  // Only looked at: the stroke itself takes them out.
  for (let i = 0; i < found.length; i++) mask[found[i]] = values[i];
  return found.length ? rasterOf(found, width, height, 0) : null;
}

// A list of pixels as a raster, grown by a disc of `margin`.
function rasterOf(pixels, width, height, margin) {
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (const p of pixels) {
    const x = p % width, y = (p - x) / width;
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  x0 = Math.max(0, x0 - margin); y0 = Math.max(0, y0 - margin);
  x1 = Math.min(width - 1, x1 + margin); y1 = Math.min(height - 1, y1 + margin);
  const rect = { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  const brush = new Uint8Array(rect.width * rect.height);
  const rows = [];
  for (let dy = -margin; dy <= margin; dy++) rows.push(Math.floor(Math.sqrt(margin * margin - dy * dy)));
  for (const p of pixels) {
    const x = p % width - x0, y = (p - p % width) / width - y0;
    for (let dy = -margin; dy <= margin; dy++) {
      if (y + dy < 0 || y + dy >= rect.height) continue;
      const half = rows[dy + margin], row = (y + dy) * rect.width;
      brush.fill(255, row + Math.max(0, x - half), row + Math.min(rect.width, x + half + 1));
    }
  }
  return { rect, brush };
}

// The largest (`sign` 1) or smallest (-1) value within `r` along each row, then along each
// column (van Herk: three comparisons a pixel, however wide the window).
function spread(plane, width, height, r, sign) {
  let from = plane;
  for (const [count, length, step, stride] of [[height, width, 1, width], [width, height, width, 1]]) {
    const to = new Float32Array(from.length);
    const size = 2 * r + 1, span = Math.ceil((length + 2 * r) / size) * size;
    const line = new Float32Array(span), ahead = new Float32Array(span), back = new Float32Array(span);
    for (let i = 0; i < count; i++) {
      const start = i * stride;
      line.fill(-Infinity);
      for (let k = 0; k < length; k++) line[k + r] = sign * from[start + k * step];
      for (let k = 0; k < span; k++) ahead[k] = k % size ? Math.max(ahead[k - 1], line[k]) : line[k];
      for (let k = span - 1; k >= 0; k--) back[k] = (k + 1) % size ? Math.max(back[k + 1] ?? -Infinity, line[k]) : line[k];
      for (let k = 0; k < length; k++) to[start + k * step] = sign * Math.max(back[k], ahead[k + 2 * r]);
    }
    from = to;
  }
  return from;
}

// The mean within `r`: the grain nobody sees at the size the photo is shown in.
function smooth(plane, width, height, r) {
  let from = plane;
  for (const [count, length, step, stride] of [[height, width, 1, width], [width, height, width, 1]]) {
    const to = new Float32Array(from.length);
    for (let i = 0; i < count; i++) {
      const start = i * stride, at = (k) => from[start + Math.min(length - 1, Math.max(0, k)) * step];
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += at(k);
      for (let k = 0; k < length; k++) {
        to[start + k * step] = sum / (2 * r + 1);
        sum += at(k + r + 1) - at(k - r);
      }
    }
    from = to;
  }
  return from;
}

/**
 * The speck or the hair at `point`, lighter or darker than what surrounds it, as a raster with
 * the detector's margin. `reach` is how far from the click it may lie. Null when nothing there
 * stands out, or when it cannot be told from the picture.
 */
export function speckAt(source, point, reach) {
  const { width, height, data } = source;
  if (!(point.x >= 0 && point.y >= 0 && point.x < width && point.y < height)) return null;
  const size = Math.max(3, Math.round(reach), Math.round(Math.max(width, height) * SPECK_SHARE));
  const half = FOLLOWED * size;
  const x0 = Math.max(0, point.x - half), y0 = Math.max(0, point.y - half);
  const w = Math.min(width, point.x + half + 1) - x0, h = Math.min(height, point.y + half + 1) - y0;
  let grey = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0, i = ((y0 + y) * width + x0) * 4; x < w; x++, i += 4) {
      grey[y * w + x] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
  }
  const fine = Math.floor(size / 12);
  if (fine) grey = smooth(grey, w, h, fine);

  // What is left of anything narrower than a speck: lighter than its surroundings, and darker.
  const cx = point.x - x0, cy = point.y - y0;
  let best = null;
  for (const sign of [1, -1]) {
    const without = spread(spread(grey, w, h, size, -sign), w, h, size, sign);
    const over = without.map((value, i) => sign * (grey[i] - value));
    for (let y = Math.max(0, Math.ceil(cy - reach)); y <= Math.min(h - 1, cy + reach); y++) {
      for (let x = Math.max(0, Math.ceil(cx - reach)); x <= Math.min(w - 1, cx + reach); x++) {
        const away = ((x - cx) ** 2 + (y - cy) ** 2) / (reach * reach || 1);
        const score = away < 1 || (x === cx && y === cy) ? over[y * w + x] * (1 - Math.min(1, away)) ** 2 : 0;
        if (score > (best?.score ?? 0)) best = { score, over, at: y * w + x };
      }
    }
  }
  if (!best) return null;

  // Up to the strongest point of what was hit.
  const { over } = best;
  let top = best.at;
  for (;;) {
    let next = top;
    const x = top % w, y = (top - x) / w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) continue;
      if (over[top + dy * w + dx] > over[next]) next = top + dy * w + dx;
    }
    if (next === top) break;
    top = next;
  }
  const peak = over[top];
  let sum = 0, count = 0;
  for (let y = Math.max(0, cy - 3 * size); y < Math.min(h, cy + 3 * size); y++) {
    for (let x = Math.max(0, cx - 3 * size); x < Math.min(w, cx + 3 * size); x++) { sum += over[y * w + x]; count++; }
  }
  if (peak < LEAST || peak < OVER_TEXTURE * sum / count) return null;

  for (const share of SHARES) {
    const seen = new Uint8Array(w * h), place = [top];
    seen[top] = 1;
    for (let i = 0; i < place.length && place.length <= LARGEST * size * size; i++) {
      const x = place[i] % w, y = (place[i] - x) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const p = place[i] + dy * w + dx;
        if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h || seen[p] || over[p] < share * peak) continue;
        seen[p] = 1;
        place.push(p);
      }
    }
    if (place.length > LARGEST * size * size) continue;
    const frame = place.map((p) => (y0 + (p - p % w) / w) * width + x0 + p % w);
    return rasterOf(frame, width, height, Math.max(1, Math.round(height * MARGIN)));
  }
  return null;
}
