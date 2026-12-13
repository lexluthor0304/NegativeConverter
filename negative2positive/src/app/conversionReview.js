// Measurements of the adjusted tile, independent of export resolution.
// Ignore its outer edge (film borders) and transparent pixels. These are
// suggestions only. They never alter pixels, settings or selection.
export function measureTile({ width, height, data }, repair = false) {
  const dx = Math.floor(width * 0.06), dy = Math.floor(height * 0.06);
  let n = 0, white = 0, black = 0, sum = 0, rg = 0, bg = 0;
  let blue = 0, blue2 = 0, green = 0, green2 = 0;
  for (let y = dy; y < height - dy; y++) {
    for (let x = dx; x < width - dx; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 128) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (Math.min(r, g, b) >= 253) white++;
      if (Math.max(r, g, b) <= 2) black++;
      sum += 0.213 * r + 0.715 * g + 0.072 * b;
      rg += r - g; bg += b - g;
      green += g; green2 += g * g; blue += b; blue2 += b * b;
      n++;
    }
  }
  if (n < 256) return null;
  const reasons = [];
  if (white / n >= 0.08) reasons.push('reviewHighlights');
  if (black / n >= 0.12) reasons.push('reviewShadows');
  if (green2 / n - (green / n) ** 2 > 625 && blue2 / n - (blue / n) ** 2 < 16) reasons.push('reviewBlue');
  if (repair) reasons.push('reviewRepair');
  return { reasons, light: sum / n, rg: rg / n, bg: bg / n };
}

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

const median = values => values.sort((a, b) => a - b)[values.length >> 1];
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
    const limits = [];
    if (items.length >= 5) {
      for (const key of ['light', 'rg', 'bg']) {
        const values = items.map(item => item.quality[key]);
        const centre = median(values);
        const mad = median(values.map(value => Math.abs(value - centre)));
        limits.push({ key, centre, limit: Math.max(key === 'light' ? 72 : 48, 5 * mad) });
      }
    }
    for (const item of items) {
      const warnings = [...item.quality.reasons];
      if (limits.some(({ key, centre, limit }) => Math.abs(item.quality[key] - centre) > limit)) warnings.push('reviewDeviation');
      if ((item.qualityWarnings || []).join() !== warnings.join()) {
        item.qualityWarnings = warnings;
        changed = true;
      }
    }
  }
  return changed;
}
