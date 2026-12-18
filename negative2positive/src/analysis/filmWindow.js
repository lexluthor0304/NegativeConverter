// Secondary evidence for ambiguous scans. Look for actual repeated holes
// in a strip, or the four long, nearly straight edges of a slide mount.
// All distances are relative, so a preview and a full scan use the same grid.
const RES = 200;
const INSET = 0.20;
const LINES = 48;
function sample({ width, height, data }, side, depth, along) {
  const x = side === 0 ? depth : side === 1 ? 1 - depth : along;
  const y = side === 2 ? depth : side === 3 ? 1 - depth : along;
  return (Math.floor(y * height) * width + Math.floor(x * width)) * 4;
}

export function hasPerforations(source, max) {
  if (Math.min(source.width, source.height) < 200) return false;
  const { data } = source;
  for (let side = 0; side < 4; side++) {
    for (const depth of [0.012, 0.025, 0.04, 0.065]) {
      const holes = [];
      let start = -1, orange = 0;
      for (let i = 0; i < 320; i++) {
        const p = sample(source, side, depth, (i + 0.5) / 320);
        const r = data[p], g = data[p + 1], b = data[p + 2];
        if (data[p + 3] && Math.min(r, g, b) > max * 0.93) {
          if (start < 0) start = i;
        } else {
          if (data[p + 3] && r > g * 1.2 && g > b * 1.1 && r - b > max * 0.18) orange++;
          if (start >= 0 && i - start >= 4 && i - start <= 24) holes.push((start + i) / 2);
          start = -1;
        }
      }
      if (orange < 60 || holes.length < 4 || holes.length > 14) continue;
      const period = (holes.at(-1) - holes[0]) / (holes.length - 1);
      if (period >= 17 && holes.every((x, i) => Math.abs(x - holes[0] - period * i) < period * 0.10)) return true;
    }
  }
  return false;
}

function apertureEdge(source, side, max) {
  const { data } = source;
  let peak = 0, depth = 0;
  const scores = new Float64Array(LINES);
  const background = new Float64Array(45);
  // A building edge in the picture or a scratch across a few scan lines
  // is not enough. At least half the central rays must see a strong step.
  for (let i = 4; i <= 48; i++) {
    for (let j = 0; j < LINES; j++) {
      const along = INSET + (j + 0.5) * (1 - 2 * INSET) / LINES;
      const p = sample(source, side, (i - 0.75) / RES, along);
      const q = sample(source, side, (i + 0.75) / RES, along);
      scores[j] = data[p + 3] && data[q + 3] ? Math.max(
        Math.abs(data[p] - data[q]), Math.abs(data[p + 1] - data[q + 1]), Math.abs(data[p + 2] - data[q + 2])) : 0;
    }
    const score = scores.sort()[LINES >> 1];
    if (score > peak) { peak = score; depth = i / RES; }
    background[i - 4] = score;
  }
  if (peak < max * 0.18 || peak < 2.6 * background.sort()[22]) return 0;
  return depth;
}

export function measuredWindow(source, max) {
  if (Math.min(source.width, source.height) < 256) return null;
  const sides = [];
  for (let i = 0; i < 4; i++) {
    const edge = apertureEdge(source, i, max);
    if (!edge) return null;
    sides.push(edge);
  }
  // Ignore the narrow rebates handled by the existing bare-film estimator.
  const inset = Math.max(...sides);
  if (Math.min(...sides) < 0.05 || inset < 0.09 || inset > 0.22) return null;
  const [left, right, top, bottom] = sides;
  const channels = [[], [], []];
  const { width, height, data } = source;
  let red = 0, magenta = 0, orange = 0;
  for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) {
    const x = left + 0.025 + (i + 0.5) * (0.95 - left - right) / 64;
    const y = top + 0.025 + (j + 0.5) * (0.95 - top - bottom) / 64;
    const p = (Math.floor(y * height) * width + Math.floor(x * width)) * 4;
    if (!data[p + 3]) continue;
    const r = data[p], g = data[p + 1], b = data[p + 2];
    if (r > g * 1.10) red++;
    if (r > g * 1.2 && b > g * 1.14) magenta++;
    if (r > g * 1.18 && g > b * 1.18) orange++;
    channels[0].push(r); channels[1].push(g); channels[2].push(b);
  }
  const n = channels[0].length;
  if (n < 3200 || red < 0.88 * n || Math.max(orange, magenta) < n * 0.42) return null;
  const scale = 65535 / max;
  for (const values of channels) {
    values.sort((a, b) => a - b);
    if (values[Math.floor(0.9 * n)] - values[Math.floor(0.1 * n)] < 0.065 * max) return null;
  }
  // A holder is not the film base. Inside the window, the least dense
  // observations bound each dye separately, even on a strongly faded scan.
  const [r16, g16, b16] = channels.map(values => Math.round(values[Math.floor(0.995 * n)] * scale));
  return { r16, g16, b16, edges: { left, top, right: 1 - right, bottom: 1 - bottom },
    magenta: magenta > orange, inset: Math.ceil(inset * 100 + 1.5), samples: n };
}

// A mount measurement can corroborate four edges, never supply a missing
// one. Reject holders with multiple openings, partial frames and windows
// whose corners do not agree with the independently measured aperture.
export function agreesWithMount(candidate, { width, height }, edges) {
  if (!edges || candidate?.points?.length !== 4 || candidate.requiresReview || candidate.incomplete
      || candidate.ambiguous || candidate.film || !(candidate.confidence >= 0.85)
      || !(candidate.evidence?.support >= 0.88)) return false;
  const { left, right, top, bottom } = edges;
  const corners = [[left, top], [right, top], [right, bottom], [left, bottom]];
  return candidate.points.every(({ x, y }, i) => Math.abs(x / width - corners[i][0]) <= 0.03
    && Math.abs(y / height - corners[i][1]) <= 0.03);
}
