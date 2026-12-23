// Whether a scan shows something around its picture: the holder, a strip of
// film, the light it was scanned on. An import that found nothing to cut off is
// one to look at only when it does. A scan that is all picture, as labs send
// them, was not missed: there is nothing to crop.
//
// From a side of the scan inwards such a surround is of one tone over the whole
// length of the side and ends along a straight line. The sky over a horizon does
// the same, on one side; a surround does it on two. Film that runs to the edge
// of the scan shows its row of perforations there instead.

const PLACES = 96;       // read along a side
const DEPTH = 0.4;       // looked into the scan, of its short side
const STEP = 0.005;
const PLAIN = 0.07;      // how far the tones along the edge of the scan may differ, of full scale
const ENDS = 0.09;       // a tone this far from the edge's is no longer the surround
const STRAIGHT = 0.012;  // how far from the line its end may lie, of the short side
const ON_THE_LINE = 0.6; // of the places

// A perforation takes 0.42 of the distance from one to the next (ISO 1007).
const HOLE_DEPTHS = [0.01, 0.02, 0.035, 0.05, 0.07, 0.09];
const HOLE_PLACES = 400;
const HOLES = { least: 5, most: 18, even: 0.1, narrow: 0.28, wide: 0.6, light: 0.25, beside: 0.08 };

// Around a frame that was found, on each of its sides, in hundredths of the scan's short side.
const BESIDE = [0.5, 0.8, 1.2, 1.7, 2.3, 3];
const CLEAR = 0.8;       // of the clearest film in the frame: film without a picture, or bare light
const DARK = 56;         // of 255: the holder

const quantile = (values, q) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]; };

/** Reads the scan as (place along a side, depth from it) in fractions, whichever side it is. */
function reader({ data, width, height }) {
  const full = data instanceof Uint16Array ? 65535 : 255;
  const box = Math.max(1, Math.round(Math.min(width, height) / 1000));
  return (x, y) => {
    const left = Math.max(0, Math.min(width - box, Math.round(x - box / 2))), top = Math.max(0, Math.min(height - box, Math.round(y - box / 2)));
    let r = 0, g = 0, b = 0;
    for (let yy = top; yy < top + box; yy++) for (let o = (yy * width + left) * 4, end = o + box * 4; o < end; o += 4) { r += data[o]; g += data[o + 1]; b += data[o + 2]; }
    const scale = full * box * box;
    return [r / scale, g / scale, b / scale];
  };
}

const apart = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

/** The tone of the surround on one side, or null when the picture runs to the edge there. */
function surroundOf(read, at) {
  const edge = Array.from({ length: PLACES }, (_, i) => read(...at((i + 0.5) / PLACES, STEP / 2)));
  const tone = [0, 1, 2].map((c) => quantile(edge.map((v) => v[c]), 0.5));
  if ([0, 1, 2].some((c) => quantile(edge.map((v) => v[c]), 0.9) - quantile(edge.map((v) => v[c]), 0.1) > PLAIN)) return null;
  const ends = [];
  for (let i = 0; i < PLACES; i++) {
    const place = (i + 0.5) / PLACES;
    let past = 0;
    for (let depth = STEP; depth < DEPTH && past < 2; depth += STEP) {
      if (apart(read(...at(place, depth)), tone) > ENDS) { if (++past === 2) ends.push([place, depth - STEP]); } else past = 0;
    }
  }
  if (ends.length < PLACES * ON_THE_LINE) return null;
  // The line most of them lie on: through two of them, a quarter of the side apart or more.
  let most = 0;
  for (let i = 0; i < ends.length; i += 3) for (let j = i + 1; j < ends.length; j += 3) {
    const [from, start] = ends[i], [to, end] = ends[j];
    if (to - from < 0.25) continue;
    const slope = (end - start) / (to - from);
    let on = 0;
    for (const [place, depth] of ends) if (Math.abs(start + slope * (place - from) - depth) <= STRAIGHT) on++;
    if (on > most) most = on;
  }
  return most >= PLACES * ON_THE_LINE ? tone : null;
}

/** Whether a row of perforations runs along one side: even gaps, brighter than the film between them. */
function perforated(read, at, brighter = HOLES.light) {
  for (const depth of HOLE_DEPTHS) {
    const line = Array.from({ length: HOLE_PLACES }, (_, i) => Math.min(...read(...at((i + 0.5) / HOLE_PLACES, depth))));
    const film = quantile(line, 0.2), light = quantile(line, 0.9);
    if (light - film < brighter) continue;
    const holes = [];
    let start = -1;
    for (let i = 0; i < line.length; i++) {
      const open = line[i] > (film + light) / 2;
      if (open && start < 0) start = i;
      if (!open && start >= 0) { if (start > 0) holes.push([start, i]); start = -1; }
    }
    if (holes.length < HOLES.least || holes.length > HOLES.most) continue;
    const middle = holes.map(([from, to]) => (from + to) / 2);
    const pitch = (middle[middle.length - 1] - middle[0]) / (middle.length - 1);
    if (middle.every((place, i) => Math.abs(place - middle[0] - pitch * i) < pitch * HOLES.even)
      && holes.every(([from, to]) => to - from > pitch * HOLES.narrow && to - from < pitch * HOLES.wide)) return true;
  }
  return false;
}

/** Whether 35 mm film fills a frame in a scan, with its perforations: `corners` as below. */
export function showsPerforations(image, corners) {
  const read = reader(image), across = (p, q) => Math.hypot(p.x - q.x, p.y - q.y), short = Math.min(across(corners[0], corners[1]), across(corners[1], corners[2]));
  return corners.some((from, i) => {
    const to = corners[(i + 1) % 4], far = corners[(i + 3) % 4], length = across(from, far) || 1;
    const x = (far.x - from.x) / length * short, y = (far.y - from.y) / length * short;
    return perforated(read, (place, depth) => [from.x + (to.x - from.x) * place + x * depth, from.y + (to.y - from.y) * place + y * depth], HOLES.beside);
  });
}

/** Whether something other than the picture lies along the sides of the scan. */
export function showsSurround(image) {
  const source = image?.data ? image : image?.__image16;
  if (!source?.data || !(source.width > 40) || !(source.height > 40)) return false;
  const { width, height } = source, short = Math.min(width, height), read = reader(source);
  const edges = [
    (place, depth) => [place * width, depth * short], (place, depth) => [place * width, height - 1 - depth * short],
    (place, depth) => [depth * short, place * height], (place, depth) => [width - 1 - depth * short, place * height],
  ];
  if (edges.some((at) => perforated(read, at))) return true;
  const sides = edges.map((at) => surroundOf(read, at)).filter(Boolean);
  return sides.some((tone, i) => sides.some((other, j) => j > i && apart(tone, other) <= PLAIN * 1.5));
}

/**
 * Whether the picture goes on outside a frame that was found in a scan, on two of its sides or
 * more: then the frame is a window or a poster in the picture, not the picture's own. Beside a
 * picture lies film without one, the light it is scanned on, or the holder: clearer than
 * anything in the picture, or black. `corners` are the frame's four, in pixels of `image`
 * (8-bit RGBA), one after the other around it.
 */
export function pictureGoesOn(image, corners) {
  const { data, width, height } = image, short = Math.min(width, height);
  const at = (x, y) => { const o = (Math.round(y) * width + Math.round(x)) * 4; return [data[o], data[o + 1], data[o + 2]]; };
  const within = (x, y) => x >= 0 && y >= 0 && x <= width - 1 && y <= height - 1;
  const [a, b, c, d] = corners, inside = [[], [], []];
  for (let v = 0.02; v < 1; v += 0.02) for (let u = 0.02; u < 1; u += 0.02) {
    const x = (a.x * (1 - u) + b.x * u) * (1 - v) + (d.x * (1 - u) + c.x * u) * v, y = (a.y * (1 - u) + b.y * u) * (1 - v) + (d.y * (1 - u) + c.y * u) * v;
    if (within(x, y)) at(x, y).forEach((level, k) => inside[k].push(level));
  }
  if (!inside[0].length) return false;
  const clearest = inside.map((levels) => Math.max(1, quantile(levels, 0.99)));
  const middle = { x: (a.x + b.x + c.x + d.x) / 4, y: (a.y + b.y + c.y + d.y) / 4 };
  let sides = 0;
  corners.forEach((from, i) => {
    const to = corners[(i + 1) % 4], length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    let out = { x: (to.y - from.y) / length, y: (from.x - to.x) / length };
    if (out.x * (middle.x - from.x) + out.y * (middle.y - from.y) > 0) out = { x: -out.x, y: -out.y };
    let picture = false;
    for (const depth of BESIDE) {
      const levels = [[], [], []], by = depth * short / 100;
      for (let t = 0.04; t < 0.97; t += 0.01) {
        const x = from.x + (to.x - from.x) * t + out.x * by, y = from.y + (to.y - from.y) * t + out.y * by;
        if (within(x, y)) at(x, y).forEach((level, k) => levels[k].push(level));
      }
      if (levels[0].length < 60) break;
      const tone = levels.map((values) => quantile(values, 0.5));
      if (tone.every((level, k) => level >= clearest[k] * CLEAR) || Math.max(...tone) <= DARK) return;
      picture = true;
    }
    if (picture) sides++;
  });
  return sides >= 2;
}
