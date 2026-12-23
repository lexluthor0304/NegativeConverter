// The pictures of a scan that shows several: a strip of film, or two, laid on a flatbed or
// under a camera whole (docs/scan-cells.md, "Strips"). The window search
// (imageWindowDetector.js) asks where the picture is; this module asks whether there is more
// than one, and where each of them lies.
//
// Between two pictures the film was never exposed. On a negative that film is the clearest
// there is, and one tone wherever it shows: the gaps, the rims, the edges with their
// perforations. On a slide it is black, like the bars of a holder. What is neither that tone
// nor bare light falls into pieces, and the pictures are the pieces of one size that stand in
// a row. Pure JS on a small plane and the contours of OpenCV.js.
import { areaResizeToMaxSide } from './autoFramePreview.js';

const SIDE = 900;             // of the plane it is looked for on: a picture of a strip of six is 140 wide
const LIGHT = 244;            // brighter than film ever scans: the light itself, a white backing
const WHITE = [255, 255, 255];
const DARK = 28;              // holder, or film developed as slides that was never exposed
const FLAT = 5;               // levels between neighbours on film without a picture, grain included
const TONE = [6, .05];        // how far a pixel of that film may lie from its tone: levels, share
const COMMON = [.02, .05];    // the share of the film's flat pixels a tone needs, alone and with its neighbours
const TONES = 3;              // tried one after the other
const FORMAT = .09;           // off the ratio of a film format
const ALIKE = .05;            // two pictures of one strip, in width and in height
const TILT = 3;               // degrees between a picture and the scan
const LEAST = .004;           // of the scan: the smallest picture looked for
const CLEARER = .01;          // of a picture: grain, dust and what shines through a scratch
const FULL = .9;              // of its box: a picture has four straight sides
const NEAR = .45;             // the widest gap in a row, in widths of a picture
const LEVEL = .12;            // how far a neighbour may lie off the row, in heights of a picture
const GAP = .06;              // the gap of a strip that shows no other: 2 mm between 36 mm pictures
const SHIFT = .08;            // how far a picture may lie from where its neighbour puts it
const EXPOSED = .04;          // of a picture's place: less is a frame nobody exposed
const CUT = .5;               // a picture the scan's edge cuts counts from this share of its width
const EDGE = 1.2;             // taken off a picture at every side, in pixels of the plane: film shows there

/**
 * The tones that may be the film without a picture, in 8-bit levels, lightest first: those
 * that are common on the scan's flat places. A light that falls off to the corners is one too.
 */
export function clearTones({ data, width, height }) {
  const bins = new Uint32Array(4096);
  let film = 0;
  for (let y = 1; y < height - 1; y += 2) for (let x = 1; x < width - 1; x += 2) {
    const i = (y * width + x) * 4, r = data[i], g = data[i + 1], b = data[i + 2];
    if (Math.min(r, g, b) > LIGHT || Math.max(r, g, b) < DARK) continue;
    film++;
    const right = i + 4, below = i + width * 4;
    if (Math.max(Math.abs(data[right] - r), Math.abs(data[right + 1] - g), Math.abs(data[right + 2] - b),
      Math.abs(data[below] - r), Math.abs(data[below + 1] - g), Math.abs(data[below + 2] - b)) > FLAT) continue;
    bins[(r >> 4) << 8 | (g >> 4) << 4 | b >> 4]++;
  }
  const common = [];
  for (let bin = 0; bin < bins.length; bin++) {
    if (!bins[bin] || bins[bin] < film * COMMON[0]) continue;
    const at = [bin >> 8, bin >> 4 & 15, bin & 15];
    let near = 0;
    for (let i = Math.max(0, at[0] - 1); i <= Math.min(15, at[0] + 1); i++) for (let j = Math.max(0, at[1] - 1); j <= Math.min(15, at[1] + 1); j++) {
      for (let k = Math.max(0, at[2] - 1); k <= Math.min(15, at[2] + 1); k++) near += bins[i << 8 | j << 4 | k];
    }
    if (near > film * COMMON[1]) common.push({ at, sum: [0, 0, 0], light: at[0] + at[1] + at[2] });
  }
  const tones = [];
  for (const one of common.sort((a, b) => b.light - a.light)) {
    if (tones.length < TONES && !tones.some((other) => other.at.every((v, c) => Math.abs(v - one.at[c]) < 2))) tones.push(one);
  }
  for (let y = 0; tones.length && y < height; y += 2) for (let x = 0; x < width; x += 2) {
    const i = (y * width + x) * 4, r = data[i] >> 4, g = data[i + 1] >> 4, b = data[i + 2] >> 4;
    for (const { at, sum } of tones) if (Math.abs(r - at[0]) < 2 && Math.abs(g - at[1]) < 2 && Math.abs(b - at[2]) < 2) {
      for (let c = 0; c < 3; c++) sum[c] += data[i + c];
      sum.count = (sum.count || 0) + 1;
      break;
    }
  }
  return tones.filter(({ sum }) => sum.count).map(({ sum }) => sum.slice(0, 3).map((total) => total / sum.count));
}

// The pieces of `mask` as turned boxes: centre, size along and down the scan, and tilt.
function piecesOf(mask, least) {
  const cv = globalThis.cv, contours = new cv.MatVector(), hierarchy = new cv.Mat(), found = [];
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
  try {
    cv.morphologyEx(mask, mask, cv.MORPH_OPEN, kernel);
    cv.findContours(mask, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < contours.size(); i++) {
      const contour = contours.get(i);
      try {
        const box = cv.minAreaRect(contour);
        let { width, height } = box.size, tilt = box.angle;
        while (tilt > 45) { tilt -= 90; [width, height] = [height, width]; }
        while (tilt < -45) { tilt += 90; [width, height] = [height, width]; }
        if (width * height < least || Math.abs(cv.contourArea(contour)) < width * height * FULL) continue;
        found.push({ x: box.center.x, y: box.center.y, width: width + 1, height: height + 1, tilt });
      } finally { contour.delete(); }
    }
  } finally { kernel.delete(); contours.delete(); hierarchy.delete(); }
  return found;
}

const reachOf = (v) => TONE[0] + v * TONE[1];
const lighterThan = (tone) => tone.map((v) => Math.min(LIGHT, v + reachOf(v)));

// Everything but what lies between pictures: film of the clear tone, and what is lighter than
// that in every layer, which is no film but the light itself; without a tone, the dark.
function maskOf({ data, width, height }, tone) {
  const cv = globalThis.cv, mask = cv.Mat.zeros(height, width, cv.CV_8U), out = mask.data;
  const low = tone?.map((v) => v - reachOf(v)), high = tone?.map((v) => v + reachOf(v)), light = tone?.map((v) => Math.min(LIGHT, v));
  for (let p = 0, i = 0; p < width * height; p++, i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const apart = !tone ? Math.max(r, g, b) < DARK : r > low[0] && g > low[1] && b > low[2]
      && ((r < high[0] && g < high[1] && b < high[2]) || (r > light[0] && g > light[1] && b > light[2]));
    if (!apart) out[p] = 255;
  }
  return mask;
}

// Whether `pictures` are what the film shows. Besides them there is next to nothing on a strip
// but its edge print, while a house has more than its two windows. And nothing in a picture is
// clearer than the film without one.
function fillTheFilm({ data, width, height }, mask, pictures, tone) {
  const boxes = pictures.map(({ x, y, width: w, height: h, tilt }) => {
    const turn = tilt * Math.PI / 180;
    return { x, y, w: w / 2 + 2, h: h / 2 + 2, cos: Math.cos(turn), sin: Math.sin(turn) };
  });
  const limit = tone && lighterThan(tone);
  let rest = 0, inside = 0, clearer = 0;
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
    const p = y * width + x, i = p * 4;
    if (boxes.some((b) => Math.abs((x - b.x) * b.cos + (y - b.y) * b.sin) < b.w && Math.abs((y - b.y) * b.cos - (x - b.x) * b.sin) < b.h)) {
      inside++;
      if (limit && data[i] > limit[0] && data[i + 1] > limit[1] && data[i + 2] > limit[2]) clearer++;
    } else if (mask.data[p] && Math.max(data[i], data[i + 1], data[i + 2]) >= DARK && Math.min(data[i], data[i + 1], data[i + 2]) <= LIGHT) rest++;
  }
  return inside > rest && clearer <= inside * CLEARER;
}

const areaOf = (pictures) => pictures.reduce((sum, one) => sum + one.width * one.height, 0);
const alike = (a, b) => Math.abs(a.width / b.width - 1) <= ALIKE && Math.abs(a.height / b.height - 1) <= ALIKE;

// Two pieces that stand next to each other in a row (or, turned, in a column).
function neighbours(a, b) {
  const across = Math.abs(a.x - b.x) - (a.width + b.width) / 2, down = Math.abs(a.y - b.y) - (a.height + b.height) / 2;
  const width = Math.min(a.width, b.width), height = Math.min(a.height, b.height);
  return (across > 0 && across < width * NEAR && Math.abs(a.y - b.y) < height * LEVEL)
    || (down > 0 && down < height * NEAR && Math.abs(a.x - b.x) < width * LEVEL);
}

function ofOneFormat(piece, targets) {
  const ratio = Math.max(piece.width, piece.height) / Math.min(piece.width, piece.height);
  return targets.some((target) => Math.abs(ratio / target.ratio - 1) <= FORMAT);
}

function corners({ x, y, width, height, tilt }) {
  const turn = tilt * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({
    x: x + (i * width * cos - j * height * sin) / 2, y: y + (i * width * sin + j * height * cos) / 2
  }));
}

const within = (image, piece) => corners(piece).every((p) => p.x > 1 && p.y > 1 && p.x < image.width - 2 && p.y < image.height - 2);

// The pixels at a picture's place, or at a part of it along the strip, on a grid; null outside the scan.
function* pixelsAt({ data, width, height }, place, from = -.5, to = .5) {
  const turn = place.tilt * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  const columns = Math.max(2, Math.round(32 * (to - from))), rows = 24;
  for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
    const u = (from + (to - from) * (i + .5) / columns) * place.long, v = ((j + .5) / rows - .5) * .94 * place.across;
    const [a, b] = place.down ? [v, u] : [u, v];
    const x = Math.round(place.x + a * cos - b * sin), y = Math.round(place.y + a * sin + b * cos), i4 = (y * width + x) * 4;
    yield x < 0 || y < 0 || x >= width || y >= height ? null : [data[i4], data[i4 + 1], data[i4 + 2]];
  }
}

// What lies there, as shares: inside the scan, not film (light, holder), exposed.
function look(image, tone, place, from, to) {
  let all = 0, inside = 0, bare = 0, exposed = 0;
  for (const pixel of pixelsAt(image, place, from, to)) {
    all++;
    if (!pixel) continue;
    inside++;
    if (Math.min(...pixel) > LIGHT || Math.max(...pixel) < DARK) bare++;
    else if (pixel.some((v, c) => v < tone[c] - reachOf(tone[c]))) exposed++;
  }
  return { inside: inside / all, bare: inside ? bare / inside : 1, exposed: inside ? exposed / inside : 0 };
}

// The tone right beside a picture: the light of a scan falls off, and the film with it.
function toneBeside(image, tone, place, way, gap) {
  const share = gap / place.long * .6, pixels = [...pixelsAt(image, place, ...(way > 0 ? [.52, .52 + share] : [-.52 - share, -.52]))].filter(Boolean);
  if (pixels.length < 12) return tone;
  const here = [0, 1, 2].map((c) => middle(pixels.map((pixel) => pixel[c])));
  return here.every((v, c) => v > tone[c] * .75 && v < tone[c] * 1.15) ? here : tone;
}

const middle = (values) => values.sort((a, b) => a - b)[values.length >> 1];

// The pictures that did not come out as pieces of their own: a night on the film is as clear
// at its edges as the film around it. A strip has pictures of one size at one distance, so
// from a picture that did come out the places of the others are known, and there is something on them.
function alongTheStrip(image, whole, down, tone) {
  const [x, y] = down ? ['y', 'x'] : ['x', 'y'], [long, across] = down ? ['height', 'width'] : ['width', 'height'];
  const size = { [long]: middle(whole.map((one) => one[long])), [across]: middle(whole.map((one) => one[across])) };
  const gaps = whole.flatMap((one) => whole.filter((other) => neighbours(one, other) && Math.abs(one[y] - other[y]) < size[across] * LEVEL && other[x] > one[x])
    .map((other) => other[x] - one[x] - (one[long] + other[long]) / 2));
  const gap = gaps.length ? middle(gaps) : size[long] * GAP;
  const found = [...whole];
  const taken = (place) => found.some((one) => Math.abs(one[x] - place[x]) < size[long] * .5 && Math.abs(one[y] - place[y]) < size[across] * .5);
  for (const start of whole) for (const way of [-1, 1]) {
    const turn = start.tilt * Math.PI / 180, step = size[long] + gap;
    let here = tone, last = { ...start, long: start[long], across: size[across], down };
    for (let k = 1; k < 40; k++) {
      here = toneBeside(image, here, last, way, gap);
      const along = way * (k * step + (start[long] - size[long]) / 2), place = { ...size, tilt: start.tilt, long: size[long], across: size[across], down };
      place[x] = start[x] + along * Math.cos(turn); place[y] = start[y] + (down ? -1 : 1) * along * Math.sin(turn);
      if (taken(place)) break;
      const seen = look(image, here, place);
      if (seen.inside < CUT || seen.bare > .5) break;
      if (seen.exposed < EXPOSED) { last = place; continue; }
      // Where the film on both sides stays clear, each side by its own light.
      const reach = gap / size[long] * .7, before = [-.5 - reach, -.505], after = [.505, .5 + reach];
      let best = null;
      for (let s = -4; s <= 4; s++) {
        const moved = { ...place, [x]: place[x] + s / 4 * SHIFT * size[long] };
        const spill = look(image, here, moved, ...(way > 0 ? before : after)).exposed
          + look(image, toneBeside(image, here, moved, way, gap), moved, ...(way > 0 ? after : before)).exposed;
        const cost = spill + Math.abs(s) * .004;
        if (!best || cost < best.cost) best = { cost, moved, spill };
      }
      if (best.spill > .3) break;
      last = best.moved;
      const { long: _long, across: _across, down: _down, ...piece } = best.moved;
      found.push(piece);
    }
  }
  return found;
}

function rowsOf(image, pieces, targets, tone) {
  const whole = pieces.filter((piece) => Math.abs(piece.tilt) <= TILT && ofOneFormat(piece, targets) && within(image, piece));
  // The size most of the film is covered with, by pictures that have a neighbour.
  let best = [];
  for (const piece of whole) {
    const same = whole.filter((other) => alike(piece, other));
    const placed = same.filter((one) => same.some((other) => one !== other && neighbours(one, other)));
    const rows = placed.length > 1 ? [placed] : [];
    if (tone) for (const down of [false, true]) {
      const run = placed.length > 1 ? placed.filter((one) => placed.some((other) => one !== other && (down ? Math.abs(one.x - other.x) < one.width * LEVEL : Math.abs(one.y - other.y) < one.height * LEVEL))) : [piece];
      if (run.length) rows.push(alongTheStrip(image, run, down, tone));
    }
    for (const row of rows) if (row.filter((one) => within(image, one)).length > 1 && areaOf(row) > areaOf(best)) best = row;
  }
  return best;
}

// The film between a picture and its neighbours, by the middle one of its pixels. Those at the
// edges of a gap hold some of a picture, and in a narrow one only the clearest of a row does not.
function clearBeside(image, tone, picture, pictures) {
  const across = [];
  for (const other of pictures) if (other !== picture && neighbours(picture, other)) {
    const turn = picture.tilt * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
    const down = Math.abs(other.y - picture.y) > Math.abs(other.x - picture.x), [x, long, short] = down ? ['y', 'height', 'width'] : ['x', 'width', 'height'];
    const way = Math.sign(other[x] - picture[x]), start = picture[long] / 2, end = Math.abs(other[x] - picture[x]) - other[long] / 2;
    const wide = end - start > 6, from = start + (wide ? 2 : 0), to = end - (wide ? 2 : 0);
    for (let v = -.45; v <= .45; v += .02) {
      let row = [];
      for (let u = from; u <= to; u++) {
        const [a, b] = down ? [v * picture[short], way * u] : [way * u, v * picture[short]];
        const px = Math.round(picture.x + a * cos - b * sin), py = Math.round(picture.y + a * sin + b * cos), i = (py * image.width + px) * 4;
        if (px < 0 || py < 0 || px >= image.width || py >= image.height) continue;
        row.push([image.data[i], image.data[i + 1], image.data[i + 2]]);
      }
      const light = (pixel) => pixel[0] + pixel[1] + pixel[2];
      if (!wide && row.length) row = [row.reduce((a, b) => (light(b) > light(a) ? b : a))];
      across.push(...row.filter((pixel) => pixel.every((value, c) => value > tone[c] * .6 && value < tone[c] * 1.2)));
    }
  }
  return across.length < 12 ? tone : [0, 1, 2].map((c) => middle(across.map((pixel) => pixel[c])));
}

/**
 * The pictures of a scan that shows several, or null: `pictures`, strip by strip, each with its
 * four `corners` in shares of the scan and `clear`, the colour of the film beside it in 8-bit
 * levels (null on film that is dark there); `typical`, the one whose density is the middle one.
 */
export function picturesOnScan(source, targets) {
  if (!globalThis.cv?.Mat || Math.min(source.width, source.height) < 48) return null;
  const image = areaResizeToMaxSide(source, SIDE);
  const least = image.width * image.height * LEAST;
  let best = null;
  // By the film itself first: on a dark holder or a white page whole strips are pieces too.
  for (const tones of [clearTones(image), [WHITE, null]]) {
    for (const tone of tones) {
      const mask = maskOf(image, tone);
      try {
        const found = rowsOf(image, piecesOf(mask, least), targets, tone);
        if (found.length > 1 && areaOf(found) > areaOf(best?.found || []) * 1.1 && fillTheFilm(image, mask, found, tone)) best = { found, tone };
      } finally { mask.delete(); }
    }
    if (best) break;
  }
  if (!best) return null;
  const found = inOrder(best.found), light = found.map((one, i) => [lightOf(image, one), i]).sort((a, b) => a[0] - b[0]);
  const pictures = found.map((one) => ({
    corners: corners({ ...one, width: one.width - 2 * EDGE, height: one.height - 2 * EDGE }).map((p) => ({ x: p.x / image.width, y: p.y / image.height })),
    clear: best.tone && best.tone !== WHITE ? clearBeside(image, best.tone, one, found).map((v) => Math.round(v * 10) / 10) : null
  }));
  return { pictures, typical: pictures[light[(light.length - 1) >> 1][1]] };
}

function lightOf(image, picture) {
  let sum = 0, count = 0;
  for (const pixel of pixelsAt(image, { ...picture, long: picture.width, across: picture.height, down: false })) {
    if (pixel) { sum += pixel[0] + pixel[1] + pixel[2]; count++; }
  }
  return count ? sum / count : 0;
}

// Strip by strip, each from its start. Two pictures of a strip are closer than two strips.
function inOrder(pictures) {
  const gapsOf = (x, long, y, across) => pictures.flatMap((one) => pictures.filter((other) => other[x] > one[x] && Math.abs(other[y] - one[y]) < one[across] * .5)
    .map((other) => other[x] - one[x] - (one[long] + other[long]) / 2));
  const beside = Math.min(...gapsOf('x', 'width', 'y', 'height')), below = Math.min(...gapsOf('y', 'height', 'x', 'width'));
  const [x, y, across] = below < beside ? ['y', 'x', 'width'] : ['x', 'y', 'height'];
  const strips = [];
  for (const picture of [...pictures].sort((a, b) => a[y] - b[y])) {
    const strip = strips.find((one) => Math.abs(one[0][y] - picture[y]) < picture[across] * .5);
    if (strip) strip.push(picture); else strips.push([picture]);
  }
  return strips.flatMap((strip) => strip.sort((a, b) => a[x] - b[x]));
}
