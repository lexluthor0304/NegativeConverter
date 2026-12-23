// A scan that shows the surround of its picture on some sides only. The camera stood a little
// too near or beside it, the lab's scanner took a strip of the gap between two pictures along,
// the panorama mask of a compact camera left a bar above and below. The picture's other sides
// are the scan's own, so there is no window to be found.
//
// What is seen of the surround lies along a whole side of the scan and ends on a straight
// line: the holder, clear film, or clear film behind the holder. Two such bands that face each
// other, or a narrow one by itself, are no part of a picture. Where the scan shows the frame
// line beside the picture and some of the next one, the picture that is whole counts.
//
// For negatives: nothing in their pictures is clearer than the film without one, and nothing is
// as dark as a holder. Pure JS on the preview.
import { LASTS, clearestOf, cornersOf, endsOfClearFilm, lerp, linesOf, pathsFrom, quantile, sidesOf, sizeOf, tiltOf } from './filmSides.js';

const DEEP = .42;           // how much of the scan a band may take that faces another one
const NARROW = .15;         // and one that stands by itself
const FACING = .5;          // the share of a side's places where it ends on its line, of two that face each other
const ALONE = .6;           // and of one by itself
const FAINT = .25;          // and of one beside another that is sure
const LEAST = 4;            // pixels it is wide: less is the edge of the scan
const PARALLEL = .009;      // radians between the bands of one scan
const EVEN = .7;            // the tone along the scan's edge, its darkest places to its brightest
const HOLDER = 40;          // of 255: no brighter is the holder in its brightest colour
const LIGHTER = 14;         // what the film beside it is brighter
const BLUR = 10;            // pixels its edge may be out of focus
const SUDDEN = .5;          // of the step at its edge, how far the tone may have risen that much before it
const LEFT = .3;            // of the scan's width and height, what the picture has at least
const SLIVER = .012;        // how far from the edge clear film may begin: a wedge of the holder, a scanner's dark line
const CORNER = .04;         // of a side at either end that is not read: a holder's corners are round
const BEGINS = .92;         // of a side, where clear film begins right at the edge: a hair or dust lies on the rest
const MEDIAN = .5;
const LANES = 400;          // across a window, looked through for the frame line between two pictures
const LANE = [.16, 8];      // how far the tones along a frame line may differ: share, levels
const PIECE = .06;          // of the window: the least of it that is a picture, or a piece of one
const LARGER = 1.6;         // the picture that is meant, than what shows of its neighbour
const BETWEEN = .2;         // of it: the farthest its edge may lie from the middle of the film between
const TURNED = .02;         // of it: what a turned film takes off the width it is seen in from side to side
const THIN = .015;          // of the picture's height: the least there is between two (1 mm is .04 on 35 mm)

const facing = (s) => (s + 2) % 4;
const alike = (a, b) => a.every((v, c) => Math.abs(v - b[c]) <= Math.max(v, b[c]) * .06 + 4);

// The holder from the edge inwards: { at, turn, share, outside }, or null.
function holderAlong(image, side) {
  const edge = pathsFrom(image, side, 3), level = ({ rgb, depth }, j, d) => { const o = (j * depth + d) * 3; return Math.max(rgb[o], rgb[o + 1], rgb[o + 2]); };
  const tones = Array.from({ length: edge.count }, (_, j) => level(edge, j, 1));
  if (quantile(tones, .95) > HOLDER) return null;
  const paths = pathsFrom(image, side, Math.floor(side.across * DEEP)), tone = quantile(tones, MEDIAN), ends = new Float32Array(paths.count).fill(NaN);
  for (let j = 0; j < paths.count; j++) for (let d = 1; d < paths.depth - LASTS; d++) {
    let light = 0;
    for (let k = 0; k < LASTS; k++) if (level(paths, j, d + k) > tone + LIGHTER) light++;
    if (light >= LASTS - 2 && level(paths, j, d) > tone + LIGHTER) { ends[j] = d; break; }
  }
  const line = linesOf(ends, side, paths.depth)[0];
  if (!line) return null;
  // The tone as many pixels past that line.
  const pastLine = (k) => {
    let sum = 0, n = 0;
    for (let j = 0; j < paths.count; j++) {
      const d = Math.round(line.at + line.turn * side.length * ((j + .5) / paths.count - .5) + k);
      if (d >= 0 && d < paths.depth) { sum += level(paths, j, d); n++; }
    }
    return n ? sum / n : 0;
  };
  const past = Array.from({ length: BLUR + LASTS }, (_, k) => pastLine(k)), settled = past.slice(BLUR).reduce((sum, v) => sum + v, 0) / LASTS;
  // A holder is dark right up to its edge. A bright sky, which is as dark on the film, may grow
  // lighter by and by, and passes the same tone along a line as straight.
  if (pastLine(-Math.min(BLUR, line.at / 2)) - tone > (settled - tone) * SUDDEN) return null;
  // The picture begins behind the blur of that edge.
  return { ...line, at: line.at + Math.max(0, past.findIndex(v => v >= tone + (settled - tone) * .95)) };
}

// Clear film from the edge inwards: { at, turn, share, outside, film }, or null.
function filmAlong(image, side) {
  const skip = Math.ceil(side.across * SLIVER), found = filmFrom(image, side);
  if (found) return found;
  const inner = filmFrom(image, { ...side, a: lerp(side.a, side.farA, SLIVER), b: lerp(side.b, side.farB, SLIVER), across: side.across * (1 - SLIVER) });
  return inner && { ...inner, at: inner.at + skip };
}
function filmFrom(image, side) {
  const edge = pathsFrom(image, side, 6), near = Array.from({ length: edge.count }, (_, j) => clearestOf(edge, j));
  if ([0, 1, 2].some(c => quantile(near.map(v => v[c]), .03) < quantile(near.map(v => v[c]), .97) * EVEN)) return null;
  const paths = pathsFrom(image, side, Math.floor(side.across * DEEP)), clearest = Array.from({ length: paths.count }, (_, j) => clearestOf(paths, j));
  const clear = [0, 1, 2].map(c => quantile(clearest.map(v => v[c]), .85)), { ends, starts, shown, film } = endsOfClearFilm(paths, clearest, clear);
  if (shown < .97 || starts.filter(d => d <= LEAST).length < paths.count * BEGINS) return null;
  const line = linesOf(ends, side, paths.depth)[0];
  return line ? { ...line, film } : null;
}

// The part of a side that is read: between its corners, and between the bands on the two
// sides next to it.
function between(side, before, after) {
  const from = (before?.at || 0) / side.length + CORNER, to = 1 - (after?.at || 0) / side.length - CORNER;
  const a = lerp(side.a, side.b, from), b = lerp(side.a, side.b, to);
  return { ...side, a, b, farA: lerp(side.farA, side.farB, from), farB: lerp(side.farA, side.farB, to), length: side.length * (to - from) };
}

// What lies along the sides of a window with these corners, and the corners of what is left.
function bandsAlong(image, corners, along) {
  let sides = sidesOf(corners).map(side => between(side));
  if (sides.some(side => side.length < 160 || side.across < 160)) return null;
  const first = sides.map(side => along(image, side));
  if (!first.some(Boolean)) return null;
  // Next to a band a side is told by the places between: the others run along that band.
  sides = sidesOf(corners).map((side, s) => between(side, first[(s + 3) % 4], first[(s + 1) % 4]));
  if (sides.some(side => side.length < 160)) return null;
  const bands = sides.map((side, s) => (first[(s + 3) % 4] || first[(s + 1) % 4] ? along(image, side) : first[s]));
  const straight = (band, share, outside) => band && band.at >= LEAST && band.share >= share && band.outside <= outside;
  const paired = (s) => straight(bands[s], FACING, .05) && straight(bands[facing(s)], FACING, .05) && (!bands[s].film || alike(bands[s].film, bands[facing(s)].film));
  const sure = bands.map((band, s) => (paired(s) || (straight(band, ALONE, .02) && band.at <= sides[s].across * NARROW) ? band : null));
  // Beside a sure one, film as wide along another side is the same rim, though a dark scene
  // shows the picture's edge at a few places only.
  const wide = Math.max(...sure.map(band => band?.film ? band.at * 1.6 + 4 : 0)), tone = sure.find(band => band?.film)?.film;
  const kept = bands.map((band, s) => sure[s] || (tone && straight(band, FAINT, .05) && band.at <= wide && alike(band.film, tone) ? band : null));
  const found = kept.map((band, s) => band && { ...band, tilt: tiltOf(sides[s], s, band), weight: band.share * sides[s].length }).filter(Boolean);
  if (!found.length) return null;
  const weight = found.reduce((sum, band) => sum + band.weight, 0), mean = (value) => found.reduce((sum, band) => sum + value(band) * band.weight, 0) / weight;
  const tilt = mean(band => band.tilt), film = found[0].film ? [0, 1, 2].map(c => mean(band => band.film[c])) : null;
  if (found.some(band => Math.abs(band.tilt - tilt) > PARALLEL || (film && !alike(band.film, film)))) return null;
  return { corners: cornersOf(sides, kept, tilt), tilt, film, share: Math.min(...found.map(band => band.share)), sides: kept.map(Boolean) };
}

// Whether nothing between the corners is clearer than the film without a picture.
function nothingClearer({ data, width, height }, [a, b, c, d], film) {
  let seen = 0, clearer = 0;
  for (let v = .02; v < 1; v += .015) for (let u = .02; u < 1; u += .015) {
    const p = lerp(lerp(a, b, u), lerp(d, c, u), v), x = Math.min(width - 1, Math.max(0, Math.round(p.x))), y = Math.min(height - 1, Math.max(0, Math.round(p.y)));
    seen++;
    // In all three colours: a strong colour of the scene can be clearer than the film in one.
    if (film.every((level, k) => data[(y * width + x) * 4 + k] > level * 1.03 + 4)) clearer++;
  }
  return clearer <= seen * .02;
}

// The film between two pictures, which crosses a window from one side to the other: from where
// to where along it, in shares. `at(t, v)` is a place `t` along the window and `v` across it.
// Where that side is the edge of the scan the film runs right up to it.
function frameLines({ data, width, height }, at, length, [starts, stops]) {
  const count = Math.min(LANES, Math.floor(length / 2)), lanes = [], pictured = [[], [], []], from = starts ? CORNER : .006, to = 1 - (stops ? CORNER : .006);
  for (let i = 0; i < count; i++) {
    const levels = [[], [], []];
    for (let n = 0; n < 96; n++) {
      const sum = [0, 0, 0], v = from + (to - from) * n / 95;
      for (let k = -1; k <= 1; k++) {
        const p = at((i + .5) / count, v + k * .002), x = Math.min(width - 1, Math.max(0, Math.round(p.x))), y = Math.min(height - 1, Math.max(0, Math.round(p.y)));
        for (let c = 0; c < 3; c++) sum[c] += data[(y * width + x) * 4 + c] / 3;
      }
      for (let c = 0; c < 3; c++) levels[c].push(sum[c]);
    }
    const tone = levels.map(values => quantile(values, MEDIAN)), reach = tone.map(v => v * LANE[0] + LANE[1]);
    // Its ends too: a dark thing of the scene stops somewhere.
    const even = levels.every((values, c) => quantile(values, .95) - quantile(values, .05) <= reach[c] && [0, 95].every(n => Math.abs(values[n] - tone[c]) <= reach[c]));
    if (!even) for (let c = 0; c < 3; c++) for (let k = i % 4; k < 96; k += 4) pictured[c].push(levels[c][k]);
    lanes.push(even ? tone : null);
  }
  const clearest = pictured.map(values => quantile(values, .97)), lines = [];
  for (let i = 0; i < count; i++) {
    if (!lanes[i]?.every((v, c) => v >= clearest[c] * .93 - 4)) continue;
    if (lines.length && i - lines.at(-1)[1] <= 3) lines.at(-1)[1] = i + 1; else lines.push([i, i + 1]);
  }
  return lines.filter(([first, end]) => end - first >= 3)
    .map(([first, end]) => Object.assign([first / count, end / count], { tone: lanes[(first + end) >> 1] || lanes[first] }));
}

// Where a scan shows the frame line beside its picture and some of the next one: the picture
// that is meant, like the bands above, or null. A window's sides that are no edge of the scan
// are told by `ended`.
function pictureBetweenLines(image, corners, ended, turned) {
  const [a, b, c, d] = corners, long = sizeOf(corners);
  for (const upright of [true, false]) {
    const at = upright ? (t, v) => lerp(lerp(a, b, t), lerp(d, c, t), v) : (t, v) => lerp(lerp(a, d, t), lerp(b, c, t), v);
    // The sides of the part of the window between two places along it, clockwise from the top.
    const part = (from, to) => sidesOf(upright ? [at(from, 0), at(to, 0), at(to, 1), at(from, 1)] : [at(from, 0), at(from, 1), at(to, 1), at(to, 0)]).map(side => between(side));
    const [first, last, start, stop] = upright ? [3, 1, 0, 2] : [0, 2, 3, 1];
    const lines = frameLines(image, at, long[upright ? 0 : 1], [ended[start], ended[stop]]), pieces = [];
    // A line is read from its middle, or from the edge of the scan it runs along.
    const middle = ([from, to]) => (from < .01 ? 0 : to > .99 ? 1 : (from + to) / 2);
    for (let k = 0; lines.length && k <= lines.length; k++) {
      const before = lines[k - 1], after = lines[k], size = (after ? after[0] : 1) - (before ? before[1] : 0);
      if (size >= PIECE) pieces.push({ before, after, size, whole: Boolean((before || ended[first]) && (after || ended[last])) });
    }
    // The one that is whole; without one, or with several, the one that is much the largest.
    const [piece, next] = pieces.sort((one, other) => other.size - one.size);
    if (!piece || (next && !(piece.whole && !next.whole) && piece.size < next.size * LARGER)) continue;
    // Film along the edge of the scan alone is a band. No film picture is much narrower along
    // the film than across it, and there is always some film between two: a line of trees
    // between a lake and the sky is neither.
    const along = long[upright ? 0 : 1], across = long[upright ? 1 : 0], gaps = [piece.before, piece.after].filter(line => line && line[0] >= .01 && line[1] <= .99);
    if (!gaps.length || piece.size * along < across * (piece.whole ? .66 : .57) || gaps.some(([from, to]) => (to - from) * along < across * THIN)) continue;
    const from = piece.before ? middle(piece.before) : 0, to = piece.after ? middle(piece.after) : 1, sides = part(from, to), reach = sides[first].across * BETWEEN;
    if (sides.some(side => side.length < 160 || side.across < 160)) continue;
    const edges = sides.map(() => null), tilts = [], slack = 8 + across * TURNED;
    let film = null, share = 1;
    const straight = [[first, piece.before, from], [last, piece.after, to]].every(([s, line, place]) => {
      if (!line) return true;
      const edge = besideLine(image, sides[s], reach), [near, far] = s === first ? [line[1], line[0]] : line;
      if (!edge || Math.abs(edge.at - Math.abs(near - place) * along) > slack || (film && !alike(edge.film, film))) return false;
      edges[s] = edge; film ||= edge.film; share = Math.min(share, edge.share); tilts.push(tiltOf(sides[s], s, edge));
      // The next picture ends on a straight line as well, and the two are parallel. There is
      // none where the scan ends, or where the film does and the bare light follows.
      const beside = lines[lines.indexOf(line) + (s === first ? -1 : 1)], rest = beside && (s === first ? line[0] - beside[1] : beside[0] - line[1]);
      if (place === 0 || place === 1 || (rest < PIECE && beside.tone.every((v, c) => v > line.tone[c] * 1.06))) return true;
      const facing = (s + 2) % 4, beyond = (s === first ? part(0, place) : part(place, 1))[facing], other = besideLine(image, beyond, reach);
      if (other) tilts.push(tiltOf(beyond, facing, other));
      return Boolean(other) && Math.abs(other.at - Math.abs(far - place) * along) <= slack;
    });
    if (!straight) continue;
    const tilt = turned ?? tilts.reduce((sum, v) => sum + v, 0) / tilts.length;
    if (tilts.some(v => Math.abs(v - tilt) > PARALLEL)) continue;
    const picture = cornersOf(sides, edges, tilt);
    if (nothingClearer(image, picture, film)) return { corners: picture, tilt, film, share, sides: edges.map(Boolean) };
  }
  return null;
}

// A picture's edge beside a frame line, seen from the middle of the line: { at, turn, share, film }, or null.
// The light of a scan falls off along the film between, but only a picture is darker at once.
function besideLine(image, side, reach) {
  const { rgb, count, depth } = pathsFrom(image, side, Math.floor(Math.min(side.across, reach))), ends = new Float32Array(count).fill(NaN);
  if (depth < 2 * LASTS) return null;
  const film = [0, 1, 2].map(c => quantile(Array.from({ length: count * 4 }, (_, i) => rgb[(Math.floor(i / 4) * depth + i % 4) * 3 + c]), MEDIAN));
  for (let j = 0; j < count; j++) {
    const level = film.slice(), darker = (d) => level.some((v, c) => rgb[(j * depth + d) * 3 + c] < v * .96 - 4);
    for (let d = 0; d < depth - LASTS; d++) {
      if (!darker(d)) { for (let c = 0; c < 3; c++) level[c] += (rgb[(j * depth + d) * 3 + c] - level[c]) * .1; continue; }
      let dark = 1;
      for (let k = 1; k < LASTS; k++) if (darker(d + k)) dark++;
      if (dark >= LASTS - 2) { ends[j] = d; break; }
    }
  }
  const line = linesOf(ends, side, depth)[0];
  if (!line || line.share < .3) return null;
  // Film is not quite flat, and its edges not quite straight. Where the scene was dark the
  // picture does not show its edge.
  const off = Array.from(ends, (end, j) => end - line.at - line.turn * side.length * ((j + .5) / count - .5));
  const share = off.filter(v => Math.abs(v) <= 4).length / count, outside = off.filter(v => v < -4).length / count;
  return share >= .45 && outside <= .2 ? { ...line, share, outside, film } : null;
}

/**
 * The picture of a negative that touches the edge of its scan on one side or more, with the
 * holder or clear film along the others: `{ points, tilt, film, share, sides }` (its corners in
 * image pixels, how far it is turned in degrees, the colour of the clear film or null, the
 * share of the least sure band's places on its line, and which of the four sides, clockwise
 * from the top, have one). Null where nothing lies along any side.
 */
export function pictureBesideBands(image) {
  if (!image?.data) return null;
  const { width, height } = image, whole = [{ x: 0, y: 0 }, { x: width - 1, y: 0 }, { x: width - 1, y: height - 1 }, { x: 0, y: height - 1 }];
  let found = bandsAlong(image, whole, holderAlong), film = null;
  // What clear film leaves of a window. It may lie behind the holder, and behind the light a
  // piece of film lies on.
  const within = (window) => {
    const next = bandsAlong(image, window?.corners || whole, filmAlong);
    if (!next || !nothingClearer(image, next.corners, next.film)) return null;
    return { ...next, share: Math.min(next.share, window?.share ?? 1), sides: next.sides.map((side, s) => side || Boolean(window?.sides[s])) };
  };
  for (let round = 0; round < 2; round++) {
    const next = within(found);
    if (!next) break;
    found = next; film = next.film;
  }
  const one = pictureBetweenLines(image, found?.corners || whole, found?.sides || [], found?.tilt);
  if (one) {
    found = { ...one, share: Math.min(one.share, found?.share ?? 1), sides: one.sides.map((side, s) => side || Boolean(found?.sides[s])) };
    found = within(found) || found;
    film = found.film;
  }
  if (!found) return null;
  const [across, down] = sizeOf(found.corners);
  if (across < width * LEFT || down < height * LEFT) return null;
  return { points: found.corners, tilt: found.tilt * 180 / Math.PI, film: film && film.some(v => v < 250) ? film : null, share: found.share, sides: found.sides };
}
