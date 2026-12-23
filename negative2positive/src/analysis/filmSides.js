// The sides of a window or of the whole scan, read from the edge inwards: where clear film
// begins and ends along each of them, the straight lines those places lie on, and the corners
// the lines make. What rebate.js and edgeBands.js have in common. Pure JS on the preview.

const POSITIONS = 480;      // places followed along a side
const TURN = .035;          // the picture's tilt against the holder's window (2 degrees)
const LINE = .1;            // the least share of a side's places that makes a line
export const LASTS = 8;     // pixels of a path that tell the picture's edge from a flaw in the clear film

export const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const quantile = (values, q) => {
  const sorted = Float64Array.from(values).sort();
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0;
};

// Top-left, top-right, bottom-right, bottom-left, whatever order and winding the search gave.
export function orderCorners(points) {
  const sorted = [...points].sort((a, b) => a.y - b.y);
  const upper = sorted.slice(0, 2).sort((a, b) => a.x - b.x), lower = sorted.slice(2).sort((a, b) => a.x - b.x);
  return [upper[0], upper[1], lower[1], lower[0]];
}

// The sides of a window, clockwise from the top: its corners a and b, the ones across from
// them, how long it is and how deep the window is behind it.
export const sidesOf = ([tl, tr, br, bl]) => [[tl, tr, bl, br], [tr, br, tl, bl], [br, bl, tr, tl], [bl, tl, br, tr]].map(([a, b, farA, farB]) => (
  { a, b, farA, farB, length: distance(a, b), across: (distance(a, farA) + distance(b, farB)) / 2 }));

// One side of the window as `count` paths that lead `depth` pixels inwards, each the mean of
// three neighbours along the side.
export function pathsFrom(image, side, depth) {
  const { a, b, farA, farB, length, across } = side;
  const count = Math.min(POSITIONS, Math.floor(length / 2));
  const { data, width, height } = image, rgb = new Float32Array(count * depth * 3);
  const step = 1 / length;
  for (let j = 0; j < count; j++) for (let s = -1; s <= 1; s++) {
    const t = (j + .5) / count + s * step, from = lerp(a, b, t), to = lerp(farA, farB, t);
    const dx = (to.x - from.x) / across, dy = (to.y - from.y) / across;
    for (let d = 0; d < depth; d++) {
      const x = Math.min(width - 1, Math.max(0, Math.round(from.x + dx * d))), y = Math.min(height - 1, Math.max(0, Math.round(from.y + dy * d)));
      const from4 = (y * width + x) * 4, to3 = (j * depth + d) * 3;
      rgb[to3] += data[from4] / 3; rgb[to3 + 1] += data[from4 + 1] / 3; rgb[to3 + 2] += data[from4 + 2] / 3;
    }
  }
  return { rgb, count, depth };
}

// The brightest place of a path near the holder, by its darkest channel: clear film if any
// of it shows there. Three pixels together: where film and holder meet, one alone can be
// brighter in one colour than the film is, since a JPEG keeps colour at half the resolution.
export function clearestOf({ rgb, depth }, j) {
  let best = -1, at = 0;
  for (let d = 0; d < depth - 2; d++) {
    const o = (j * depth + d) * 3;
    let v = 0;
    for (let k = 0; k < 9; k++) v += rgb[o + k];
    if (v > best) { best = v; at = o; }
  }
  return [0, 1, 2].map(c => (rgb[at + c] + rgb[at + 3 + c] + rgb[at + 6 + c]) / 3);
}

// Where along each path the clear film begins and ends: `starts[j]` and `ends[j]` in pixels
// from the holder, NaN where the path shows no clear film or nothing else.
export function endsOfClearFilm(paths, clearest, clear) {
  const { rgb, count, depth } = paths, ends = new Float32Array(count).fill(NaN), starts = ends.slice(), spread = [];
  const levels = new Float32Array(count * 3), seen = new Uint8Array(count);
  for (let j = 0; j < count; j++) {
    const top = clearest[j];
    if (top.some((v, c) => v < clear[c] * .9 - 6)) continue;
    // The level of the clear film here: the scan's light falls off towards the corners.
    let n = 0; const sum = [0, 0, 0], square = [0, 0, 0];
    for (let d = 0; d < depth; d++) {
      const o = (j * depth + d) * 3;
      if (rgb[o] < top[0] - 9 || rgb[o + 1] < top[1] - 9 || rgb[o + 2] < top[2] - 9) continue;
      n++; for (let c = 0; c < 3; c++) { sum[c] += rgb[o + c]; square[c] += rgb[o + c] ** 2; }
    }
    if (n < 3) continue;
    for (let c = 0; c < 3; c++) levels[j * 3 + c] = sum[c] / n;
    spread.push(Math.sqrt(Math.max(0, Math.max(...square.map((v, c) => v / n - (sum[c] / n) ** 2)))));
    seen[j] = 1;
  }
  const least = Math.min(14, Math.max(5, 3 * quantile(spread, .3)));
  let shown = 0;
  for (let j = 0; j < count; j++) {
    if (!seen[j]) continue;
    const isClear = (d) => { const o = (j * depth + d) * 3; return rgb[o] >= levels[j * 3] - least && rgb[o + 1] >= levels[j * 3 + 1] - least && rgb[o + 2] >= levels[j * 3 + 2] - least; };
    let d = 0;
    while (d < depth && !isClear(d)) d++;
    if (d > depth * .7) continue;
    shown++;
    starts[j] = d;
    // The film ends where it stays darker: beside the holder a JPEG rings for a few pixels.
    for (; d < depth - LASTS; d++) {
      if (isClear(d)) continue;
      let dark = 1;
      for (let k = 1; k < LASTS; k++) if (!isClear(d + k)) dark++;
      if (dark >= LASTS - 2) { ends[j] = d; break; }
    }
  }
  const film = [0, 1, 2].map((c) => quantile(Array.from(seen.keys()).filter(j => seen[j]).map(j => levels[j * 3 + c]), .5));
  return { ends, starts, shown: shown / count, film };
}

// The straight lines that many paths end on: { at, turn, share, outside }, the strongest
// first. `at` is the depth in the middle of the side, `turn` the change of depth along it,
// `outside` the share of paths that end well before the line.
export function linesOf(ends, side, depth) {
  const count = ends.length, reach = Math.ceil(side.length * TURN), lines = [];
  const bins = new Uint16Array(depth + 2 * reach + 4);
  const used = [];
  for (let round = 0; round < 3; round++) {
    let best = null;
    for (let turn = -reach; turn <= reach; turn++) {
      bins.fill(0);
      for (let j = 0; j < count; j++) if (ends[j] >= 0) bins[Math.round(ends[j] - turn * ((j + .5) / count - .5)) + reach]++;
      for (let k = 1; k < bins.length - 1; k++) {
        const hits = bins[k - 1] + bins[k] + bins[k + 1], at = k - reach;
        if (at < 1 || (best && hits < best.hits) || used.some(line => Math.abs(line.at - at) <= 5)) continue;
        // Of equal lines the straightest, so that a square picture stays square.
        if (!best || hits > best.hits || Math.abs(turn) < Math.abs(best.turn)) best = { at, turn, hits };
      }
    }
    if (!best || best.hits < count * LINE) break;
    let outside = 0;
    for (let j = 0; j < count; j++) if (ends[j] < best.at + best.turn * ((j + .5) / count - .5) - 3) outside++;
    used.push(best);
    lines.push({ at: best.at, turn: best.turn / side.length, share: best.hits / count, outside: outside / count });
  }
  return lines;
}

const cross = (p, q) => p.x * q.y - p.y * q.x;
function meet(one, two) {
  const t = cross({ x: two.p.x - one.p.x, y: two.p.y - one.p.y }, two.v) / cross(one.v, two.v);
  return { x: one.p.x + one.v.x * t, y: one.p.y + one.v.y * t };
}

// How far a line on side `s` is turned out of the level (radians), or that side itself.
export const tiltOf = (side, s, line) => {
  const angle = Math.atan2(side.b.y - side.a.y, side.b.x - side.a.x) - s * Math.PI / 2 + (line ? Math.atan(line.turn) : 0);
  return angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
};

// The corners of the picture for one choice of a line (or none: the holder's edge) per side.
// The film's edges are turned by `tilt`, or each as it was found.
export function cornersOf(sides, choice, tilt) {
  const lines = sides.map((side, s) => {
    const line = choice[s], at = line ? line.at : 0;
    const p = lerp(lerp(side.a, side.b, .5), lerp(side.farA, side.farB, .5), at / side.across);
    const angle = s * Math.PI / 2 + (line && tilt !== undefined ? tilt : tiltOf(side, s, line));
    return { p, v: { x: Math.cos(angle), y: Math.sin(angle) } };
  });
  return [meet(lines[3], lines[0]), meet(lines[0], lines[1]), meet(lines[1], lines[2]), meet(lines[2], lines[3])];
}
export const sizeOf = ([tl, tr, br, bl]) => [(distance(tl, tr) + distance(bl, br)) / 2, (distance(tl, bl) + distance(tr, br)) / 2];
