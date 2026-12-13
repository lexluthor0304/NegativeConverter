// Local capture checks. A soft subject is not proof of a bad camera scan.
// Sample the unrotated decode, not the sharpened or inverted preview.
const median = (values) => values.slice().sort((a, b) => a - b)[values.length >> 1];
const rounded = (x) => +x.toFixed(3);
const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

export function inspectCapture({ width: w, height: h, data, __image16: linear }, spots = false) {
  if (w < 48 || h < 48 || data.length !== 4 * w * h) return null;
  const zones = [],
    warnings = [],
    clip = [0, 0, 0],
    dark = [0, 0, 0];
  const depth = linear?.data?.length === data.length ? 16 : 8;
  const source = depth === 16 ? linear.data : data;
  const white = 2 ** depth - 1;
  let count = 0;
  // Measure fine detail relative to local contrast in nine native crops.
  for (const fy of [0.2, 0.5, 0.8])
    for (const fx of [0.2, 0.5, 0.8]) {
      const r = Math.min(80, Math.floor(0.09 * Math.min(w, h)));
      let fine = 0,
        broad = 0,
        n = 0;
      for (let y = -r; y < r; y++)
        for (let x = -r; x < r; x++) {
          const i = ((Math.floor(fy * h) + y) * w + Math.floor(fx * w) + x) * 4;
          if (!data[i + 3]) continue;
          const g = data[i + 1];
          fine += Math.abs(g * 4 - data[i - 3] - data[i + 5] - data[i - 4 * w + 1] - data[i + 4 * w + 1]);
          broad += Math.abs(g - data[i + 13]) + Math.abs(g - data[i + 12 * w + 1]);
          for (let c = 0; c < 3; c++) {
            if (source[i + c] >= white) clip[c]++;
            if (source[i + c] === 0) dark[c]++;
          }
          n++;
          count++;
        }
      zones.push(n && broad / n > 4 ? rounded(fine / broad) : null);
    }
  if (!count) return null;
  const detail = zones.filter((x) => x != null);
  const focus = detail.length >= 4 ? median(detail) : null;
  if (focus != null && focus < 0.17) warnings.push('detail');
  const corners = [0, 2, 6, 8].filter((i) => zones[i] != null);
  const weak = corners.filter((i) => zones[i] < focus * 0.45);
  if (weak.length && corners.length >= 3) warnings.push('corners');
  if (weak.length >= 3 && zones[4] > focus * 1.35) warnings.push('curvature');
  if (
    corners.length === 4 &&
    [
      [0, 6, 2, 8],
      [0, 2, 6, 8]
    ].some(
      ([a, b, c, d]) =>
        Math.min(zones[a] + zones[b], zones[c] + zones[d]) <
        0.5 * Math.max(zones[a] + zones[b], zones[c] + zones[d])
    )
  )
    warnings.push('tilt');
  if ([...clip, ...dark].some((value) => value / count > 0.025)) warnings.push('channels');
  // Periodic row residuals must recur across all three thirds.
  const profile = [],
    signature = [];
  for (let row = 0; row < 96; row++) {
    const means = [0, 0, 0];
    for (let x = 0; x < 96; x++) {
      const i = (Math.floor(h * (0.14 + (0.72 * row) / 96)) * w + Math.floor(w * (0.14 + (0.72 * x) / 96))) * 4;
      means[x >> 5] += data[i + 1] / 32;
      if (row % 8 === 4 && x % 8 === 4) signature.push(data[i + 1]);
    }
    profile.push(means);
  }
  let bands = 0;
  for (let y = 1; y < 95; y++) {
    const residual = profile[y].map((v, c) => v - (profile[y - 1][c] + profile[y + 1][c]) / 2);
    if (residual.every((x) => x > 5) || residual.every((x) => x < -5)) bands++;
  }
  if (bands >= 15 && h >= 192) warnings.push('banding');
  return {
    width: w,
    height: h,
    depth,
    focus,
    zones,
    weak,
    bands,
    signature,
    warnings,
    highlights: clip.map((x) => rounded(x / count)),
    shadows: dark.map((x) => rounded(x / count)),
    spots: spots ? spotCandidates(data, w, h) : []
  };
}

// Only isolated dark defects with a bright surround. No image buffers kept.
function spotCandidates(data, w, h) {
  const points = [],
    step = Math.max(1, Math.floor(Math.max(w, h) / 3200));
  const r = Math.max(4, step * 3),
    dy = w * 4 * r,
    dx = 4 * r;
  for (let y = r; y < h - r; y += step)
    for (let x = r; x < w - r; x += step) {
      const i = (y * w + x) * 4 + 1,
        v = data[i] + 24;
      if (data[i - dx] < v || data[i + dx] < v || data[i - dy] < v || data[i + dy] < v) continue;
      const diff = Math.min(data[i - dx - dy], data[i + dx - dy], data[i - dx + dy], data[i + dx + dy]) - data[i];
      if (diff >= 22) points.push({ x, y, diff });
      if (points.length >= 12000) return []; // high texture, unreliable
    }
  const cells = new Set();
  return points
    .sort((a, b) => b.diff - a.diff)
    .filter(({ x, y }) => {
      const key = Math.floor(y / r) * w + Math.floor(x / r);
      if (cells.has(key)) return false;
      cells.add(key);
      return true;
    })
    .slice(0, 200);
}

export function sceneOf(tile, monochrome) {
  if (!tile) return 'unknown';
  if (monochrome) return 'mono';
  if (tile.light < 68) return 'night';
  if (tile.rg - tile.bg > 34) return 'warm';
  if (tile.bg - tile.rg > 26) return 'cool';
  return tile.light > 185 ? 'bright' : 'day';
}

// Pass only a compatible roll, in capture order. Return separate reports
// so adding a new capture never changes a stored recipe implicitly.
export function reviewRoll(rows) {
  const results = rows.map(({ capture, tile, mono }) => ({
    scene: sceneOf(tile, mono),
    warnings: capture ? [...capture.warnings] : ['unmeasured'],
    fixed: [],
    patch: {}
  }));
  const seen = new Map(),
    groups = new Map(),
    unique = [];
  let previous;
  for (const [i, { capture: c, number, tile }] of rows.entries()) {
    const result = results[i];
    if (c) {
      const key = JSON.stringify([c.width, c.height, c.signature]);
      if (seen.has(key) && Math.max(...c.signature) - Math.min(...c.signature) > 12) {
        result.warnings.push('duplicate');
        result.duplicateOf = seen.get(key);
      } else {
        seen.set(key, i);
        unique.push(i);
      }
    }
    const n = /^\d{1,3}$/.test(String(number)) ? Number(number) : null;
    if (n != null && previous != null && Math.abs(n - previous) > 1) {
      result.warnings.push('gap');
      result.gap = [previous, n];
    }
    previous = n;
    if (!tile || result.duplicateOf != null || result.scene === 'unknown') continue;
    if (!groups.has(result.scene)) groups.set(result.scene, []);
    groups.get(result.scene).push(i);
  }
  for (const [i, { capture: c }] of rows.entries()) {
    if (!c) continue;
    const peers = unique.map((j) => rows[j].capture).filter((p) => p.width === c.width && p.height === c.height);
    const detail = peers.map((p) => p.focus).filter((x) => x != null);
    if (detail.length >= 4 && c.focus != null && c.focus < median(detail) * 0.42)
      results[i].warnings.push('softRoll');
    if (peers.length < 3 || !c.spots.length) continue;
    const radius = Math.max(2, Math.round(Math.max(c.width, c.height) / 2400));
    results[i].fixed = c.spots.filter(
      ({ x, y }) =>
        peers.filter((p) => p.spots.some((s) => Math.abs(s.x - x) <= radius && Math.abs(s.y - y) <= radius))
          .length >= Math.max(3, Math.ceil(peers.length * 0.7))
    );
    if (results[i].fixed.length) results[i].warnings.push('fixed');
  }
  for (const [scene, indices] of groups) {
    if (indices.length < 3) continue;
    const centre = (key) => median(indices.map((i) => rows[i].tile[key]));
    const light = centre('light'),
      rg = centre('rg'),
      bg = centre('bg');
    for (const i of indices) {
      const t = rows[i].tile;
      // Small moves toward peers, never toward a neutral target. Protect night scenes.
      const exposure = scene === 'night' ? 0 : clamp((light - t.light) * 0.1, 5);
      const temperature = scene === 'mono' ? 0 : clamp((rg - bg - (t.rg - t.bg)) * 0.12, 5);
      const tint = scene === 'mono' ? 0 : clamp((rg + bg - (t.rg + t.bg)) * 0.09, 4);
      results[i].patch = {
        coreExposure: Math.round(exposure),
        coreTemperature: Math.round(temperature),
        coreTint: Math.round(tint)
      };
    }
  }
  return results;
}

export function publicCheck({ capture, number }, result) {
  if (!capture) return result;
  const { signature, spots, ...metrics } = capture;
  return { ...metrics, number, ...result };
}

export function scenePatch(settings, patch) {
  return Object.fromEntries(
    Object.entries(patch).filter(
      ([key, value]) =>
        value &&
        !settings[key] &&
        (key === 'coreExposure' || !(settings.wbUserOverride || settings.grayPointSampled))
    )
  );
}

// A straight, unobstructed negative can lack enough texture for a window
// fit. Require a continuous fall in transmitted light on ALL four sides,
// plus the same film base immediately outside them. Refuse skew or clutter.
export function straightGate({ width: w, height: h, data }) {
  if (Math.min(w, h) < 480 || data?.length !== w * h * 4) return null;
  const edges = [],
    colors = [];
  for (let side = 0; side < 4; side++) {
    const vertical = side < 2;
    const size = vertical ? w : h,
      span = vertical ? h : w,
      step = Math.max(1, Math.round(size / 1900));
    const stride = (vertical ? 4 : w * 4) * (side % 2 ? -1 : 1);
    const offsets = Array.from({ length: 33 }, (_, n) => {
      const along = Math.floor(span * (0.19 + (0.62 * n) / 32));
      return 4 * ((vertical ? along * w : along) + (side % 2 ? (size - 1) * (vertical ? 1 : w) : 0));
    });
    let edge = null;
    for (let depth = step * 4; depth < size * 0.18; depth += step) {
      let support = 0;
      for (const start of offsets) {
        const p = start + depth * stride;
        const before = p - step * 2 * stride,
          after = p + step * 2 * stride;
        if (data[before + 1] - data[after + 1] > 13 && data[before] - data[after] > 7 && data[after + 3] === 255)
          support++;
      }
      if (support < 29) continue;
      const base = offsets.map((i) => i + (depth - step * 3) * stride);
      const rgb = [0, 1, 2].map((k) => median(base.map((i) => data[i + k])));
      if (rgb[1] < 80 || rgb[0] < rgb[2] + 15 || base.filter((i) => Math.abs(data[i + 1] - rgb[1]) < 9).length < 29)
        continue;
      if (offsets.filter((i) => rgb[1] - data[i + (depth + step * 6) * stride + 1] > 10).length < 29) continue;
      colors.push(rgb);
      edge = depth + 2 * step;
      break;
    }
    if (edge === null) return null;
    edges.push(edge);
  }
  if (colors.some((c) => c.some((v, i) => Math.abs(v - colors[0][i]) > 14))) return null;
  const [left, right, top, bottom] = edges;
  const cropRegion = { left, top, width: w - left - right, height: h - top - bottom };
  return {
    cropRegion,
    angle: 0,
    confidence: 0.84,
    confidenceLevel: 'high',
    diagnostics: { method: 'straight-gate' }
  };
}

// A coarse contour may include the film rebate. Only tighten a level,
// accepted contour when all four gate edges agree inside it. Retain the
// detector's orientation, review decisions and any explicit film boundary.
export function refineGate(image, previous) {
  if (!previous) return straightGate(image);
  if (
    previous.diagnostics?.method !== 'contour' ||
    previous.angle !== 0 ||
    previous.requiresReview ||
    previous.diagnostics.incomplete ||
    previous.filmCropRegion ||
    !previous.cropRegion ||
    previous.confidenceLevel !== 'high' ||
    !(previous.confidence < 0.84)
  )
    return null;
  const candidate = straightGate(image);
  if (!candidate) return null;
  const a = previous.cropRegion,
    b = candidate.cropRegion;
  if (
    b.left < a.left ||
    b.top < a.top ||
    b.left + b.width > a.left + a.width ||
    b.top + b.height > a.top + a.height ||
    b.width * b.height < a.width * a.height * 0.88
  )
    return null;
  return { ...previous, ...candidate, diagnostics: { ...previous.diagnostics, ...candidate.diagnostics } };
}
