// Measurements of the adjusted tile, independent of export resolution. They only suggest a
// second look: pixels, settings and the selection stay as they are.
//
// A bright sky, a lamp in the night or a red wall is a picture. Worth a look is a print that
// lost much of its tone, or one unlike its roll for no reason of its own: grey all over, or
// with one tint from the shadows to the lights.
const WHITE_AREA = .2, BLACK_AREA = .4;

export function measureTile({ width, height, data }, repair = false) {
  // Its outer edge may show film border.
  const dx = Math.floor(width * 0.06), dy = Math.floor(height * 0.06);
  let n = 0, white = 0, black = 0, sum = 0, rg = 0, bg = 0;
  let blue = 0, blue2 = 0, green = 0, green2 = 0;
  const count = new Uint32Array(256), red = new Float64Array(256), cool = new Float64Array(256);
  for (let y = dy; y < height - dy; y++) {
    for (let x = dx; x < width - dx; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 128) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (Math.min(r, g, b) >= 253) white++;
      if (Math.max(r, g, b) <= 2) black++;
      const light = 0.213 * r + 0.715 * g + 0.072 * b, level = Math.min(255, Math.round(light));
      count[level]++; red[level] += r - g; cool[level] += b - g;
      sum += light;
      rg += r - g; bg += b - g;
      green += g; green2 += g * g; blue += b; blue2 += b * b;
      n++;
    }
  }
  if (n < 256) return null;
  const reasons = [];
  if (white / n >= WHITE_AREA) reasons.push('reviewHighlights');
  if (black / n >= BLACK_AREA) reasons.push('reviewShadows');
  if (green2 / n - (green / n) ** 2 > 625 && blue2 / n - (blue / n) ** 2 < 16) reasons.push('reviewBlue');
  if (repair) reasons.push('reviewRepair');
  const dark = end(count, red, cool, n, 0, 1), bright = end(count, red, cool, n, 255, -1);
  return {
    reasons, light: sum / n, rg: rg / n, bg: bg / n,
    darkest: dark.edge, brightest: bright.edge,
    // The tint both ends share: what a cast is, and a coloured subject is not.
    castRg: shared(dark.rg, bright.rg), castBg: shared(dark.bg, bright.bg)
  };
}

// The fifth of the picture at one end of its scale: its mean colour, and the level that only
// a fiftieth lies beyond.
function end(count, red, cool, n, from, step) {
  let seen = 0, r = 0, b = 0, edge = null;
  for (let level = from; level >= 0 && level < 256 && seen < n / 5; level += step) {
    seen += count[level]; r += red[level]; b += cool[level];
    if (edge === null && seen >= n / 50) edge = level;
  }
  return { edge, rg: r / seen, bg: b / seen };
}
const shared = (a, b) => (a * b <= 0 ? 0 : Math.sign(a) * Math.min(Math.abs(a), Math.abs(b)));

export function largeRepair(mask) {
  if (!mask?.length) return false;
  let covered = 0, count = 0;
  const stride = Math.max(1, Math.floor(mask.length / 20000));
  for (let i = 0; i < mask.length; i += stride) {
    count++;
    if (mask[i]) covered++;
  }
  return covered / count > 0.012;
}

const median = values => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
export function refreshQuality(queue) {
  const groups = new Map();
  let changed = false;
  for (const item of queue) {
    const sample = item.quality;
    if (item.thumbnailKind !== 'processed' || !sample || sample.tile !== item.thumbnail) {
      if (item.qualityWarnings?.length) { item.qualityWarnings = []; changed = true; }
      continue;
    }
    const group = item.expiredMatch?.id || JSON.stringify([item.importId || item.id, item.settings?.filmType,
      item.settings?.filmEdge?.filmName || '', Boolean(item.scanCell)]);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(item);
  }
  for (const items of groups.values()) {
    const roll = items.length >= 5 ? items : [];
    const centre = key => median(roll.map(item => item.quality[key]));
    const spread = (key, middle, least) => Math.max(least, 5 * median(roll.map(item => Math.abs(item.quality[key] - middle))));
    const light = centre('light'), apart = spread('light', light, 60);
    const casts = ['castRg', 'castBg'].map(key => [key, centre(key), spread(key, centre(key), 24)]);
    for (const item of items) {
      const warnings = [...item.quality.reasons], q = item.quality;
      if (roll.length && (casts.some(([key, middle, limit]) => Math.abs(q[key] - middle) > limit)
        || (q.light < light - apart && q.brightest < 150) || (q.light > light + apart && q.darkest > 90))) warnings.push('reviewDeviation');
      if ((item.qualityWarnings || []).join() !== warnings.join()) {
        item.qualityWarnings = warnings;
        changed = true;
      }
    }
  }
  return changed;
}
