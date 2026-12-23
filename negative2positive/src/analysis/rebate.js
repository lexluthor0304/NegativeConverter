// A holder that shows a little more than the picture leaves a rim of unexposed film around
// it: clear film, the brightest there is on a negative. The window search finds the holder's
// edge, where the contrast is; this module finds the picture inside the rim. Without that
// step the rim prints as a black frame. Pure JS on the preview.
//
// Along every side the film is followed inwards until it stops being clear. Where the
// picture begins those places lie on one straight line, however much of the picture there
// is clear itself; the four lines have to make one turned rectangle of a film format.
//
// The inner walls of a thick holder mirror the film: a dim band between the holder's edge
// and the film. There the clear film also begins on a straight line, and the search starts
// again from that line.
import { clearestOf, cornersOf, endsOfClearFilm, lerp, linesOf, orderCorners, pathsFrom, quantile, sidesOf, sizeOf, tiltOf } from './filmSides.js';

const REACH = .2;           // how far in from the holder the picture may begin, of that side's depth
const ACROSS = .075;        // and across the film, where the rim is narrow
const SURE = .35;           // a line that stands for itself; one side at least has such a line
const RIM = 3;              // and it lies this many pixels in: less is the blur of the window's edge
const MIRROR = .06;         // how wide the holder's mirror image of the film may be, of a side's depth
const MIRRORED = .5;        // the share of a side's places where the film begins on one line behind it
const OUTSIDE = 8;          // pixels beyond the window's edge, past its blur
const AROUND = [3, 12];     // where clear film is looked for outside a window that is the picture

// Whether clear film lies beyond the window as well, along most of one side: that edge is the
// picture's own, and there is no holder on it.
function filmGoesOn({ data, width, height }, sides, clear) {
  return sides.some(({ a, b, farA, farB, across }) => {
    let seen = 0, film = 0;
    for (let t = .1; t < .9; t += .02) {
      const from = lerp(a, b, t), to = lerp(farA, farB, t);
      const x = Math.round(from.x - (to.x - from.x) / across * OUTSIDE), y = Math.round(from.y - (to.y - from.y) / across * OUTSIDE);
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const at = (y * width + x) * 4;
      seen++;
      if (clear.every((v, c) => Math.abs(data[at + c] - v) <= v * .1 + 6)) film++;
    }
    return seen >= 20 && film >= seen * .6;
  });
}

// The colour of the clear film just outside each side of a window that has some there.
function clearSides(image, points) {
  if (!image?.data || points?.length !== 4) return [];
  const { data, width, height } = image, corners = orderCorners(points), sides = sidesOf(corners);
  if (sides.some(side => side.length < 160)) return [];
  // Nothing in a picture is clearer than the film without one.
  const inside = [[], [], []];
  for (let v = .02; v < 1; v += .015) for (let u = .02; u < 1; u += .015) {
    const p = lerp(lerp(corners[0], corners[1], u), lerp(corners[3], corners[2], u), v), at = (Math.round(p.y) * width + Math.round(p.x)) * 4;
    for (let c = 0; c < 3; c++) inside[c].push(data[at + c]);
  }
  const least = inside.map(values => quantile(values, .99) * .95 - 3);
  const found = [];
  for (const side of sides) {
    const out = (p, far, by) => ({ x: p.x + (p.x - far.x) / side.across * by, y: p.y + (p.y - far.y) / side.across * by });
    const [near, last] = AROUND.map(by => [out(side.a, side.farA, by), out(side.b, side.farB, by)]);
    if (last.some(p => p.x < 0 || p.y < 0 || p.x > width - 1 || p.y > height - 1)) continue;
    const paths = pathsFrom(image, { ...side, a: near[0], b: near[1], farA: out(side.a, side.farA, AROUND[0] + side.across), farB: out(side.b, side.farB, AROUND[0] + side.across) }, AROUND[1] - AROUND[0]);
    const clearest = Array.from({ length: paths.count }, (_, j) => clearestOf(paths, j)).filter(rgb => rgb.every((v, c) => v >= least[c]));
    if (clearest.length >= paths.count * .6) found.push([0, 1, 2].map(c => quantile(clearest.map(rgb => rgb[c]), .5)));
  }
  // Light through a row of perforations is brighter than the film: the darker sides are film.
  const sum = (rgb) => rgb[0] + rgb[1] + rgb[2], darkest = Math.min(...found.map(sum));
  return found.filter(rgb => sum(rgb) <= darkest * 1.1);
}

/**
 * The colour of the clear film just outside a window whose edge is the picture's own, in the
 * preview's levels, or null where the holder or anything else begins there.
 */
export function clearFilmAround(image, points) {
  const film = clearSides(image, points);
  return film.length ? [0, 1, 2].map(c => quantile(film.map(rgb => rgb[c]), .5)) : null;
}

/** Whether clear film lies around the whole window: its edge is a picture's, whatever its proportions. */
export const liesInClearFilm = (image, points) => clearSides(image, points).length === 4;

function nearestFormat([w, h], targets) {
  const ratio = Math.max(w, h) / Math.min(w, h);
  return targets.reduce((best, { key, ratio: wanted }) => {
    const off = Math.abs(ratio / wanted - 1);
    return !best || off < best.off ? { key, wanted, off } : best;
  }, null);
}

/**
 * The picture inside a window whose rim is clear film: `{ points, tilt, format, off, share, clear, open }`
 * (four corners in image pixels, how far the film is turned in degrees, the film format they
 * fit, how far the proportions are from it, the share of the rim that shows the edge, the
 * colour of the clear film in the preview's levels, and whether the film goes on outside the
 * window, which is no holder's then), or null when there is no rim. `film`: the film's own
 * corners, when the window has a mirror image of the film around it.
 * `image` is the 8-bit RGBA preview, `points` the window's corners in any order, `targets`
 * the film formats ({ key, ratio }).
 */
export function pictureInsideRebate(image, points, targets, mirrored = false) {
  if (!image?.data || points?.length !== 4 || !targets?.length) return null;
  const corners = orderCorners(points), sides = sidesOf(corners);
  if (sides.some(side => side.length < 160)) return null;
  const paths = sides.map(side => pathsFrom(image, side, Math.floor(side.across * REACH)));
  const clearest = paths.map(path => Array.from({ length: path.count }, (_, j) => clearestOf(path, j)));
  const all = clearest.flat(), clear = [0, 1, 2].map(c => quantile(all.map(v => v[c]), .85));
  const rims = paths.map((path, s) => endsOfClearFilm(path, clearest[s], clear));
  // Behind the holder's mirror image of the film, begin again at the film.
  const begins = rims.map((rim, s) => linesOf(rim.starts, sides[s], Math.ceil(sides[s].across * MIRROR))[0])
    .map(line => (line && line.share >= MIRRORED && line.at >= RIM ? line : null));
  if (!mirrored && begins.filter(Boolean).length >= 3) {
    const film = cornersOf(sides, begins);
    const picture = pictureInsideRebate(image, film, targets, true);
    return picture && { film, ...picture };
  }
  const options = rims.map((rim, s) => [null, ...linesOf(rim.ends, sides[s], paths[s].depth)]);
  const size = sizeOf(corners), window = nearestFormat(size, targets), shape = size[0] / size[1];

  let best = null;
  for (const top of options[0]) for (const right of options[1]) for (const bottom of options[2]) for (const left of options[3]) {
    const choice = [top, right, bottom, left], lines = choice.filter(Boolean);
    if (!lines.some(line => line.share >= SURE && line.at >= RIM)) continue;
    // The film is narrow one way: there the rim cannot be deep.
    const deep = [Math.max(top?.at ?? 0, bottom?.at ?? 0) / sides[0].across, Math.max(left?.at ?? 0, right?.at ?? 0) / sides[1].across];
    if (Math.min(...deep) > ACROSS) continue;
    const weight = lines.reduce((sum, line) => sum + line.share, 0);
    const tilts = choice.map((line, s) => line && tiltOf(sides[s], s, line));
    const tilt = choice.reduce((sum, line, s) => (line ? sum + tilts[s] * line.share : sum), 0) / weight;
    if (tilts.some(own => own !== null && Math.abs(own - tilt) > .007)) continue;
    const corners = cornersOf(sides, choice, tilt), format = nearestFormat(sizeOf(corners), targets);
    let score = 0;
    choice.forEach((line, s) => {
      // A side whose rim shows clear film but no line is unexplained, and so is a good line
      // beside the holder that is passed over; a side without a rim is not.
      const passed = !line && options[s].some(other => other && other.share >= SURE && other.outside <= .05 && other.at >= RIM && other.at <= sides[s].across * MIRROR);
      score += line ? Math.min(.6, line.share) - 2.5 * line.outside : passed ? -.35 : rims[s].shown > .5 ? -.25 : 0;
    });
    if (format.off <= .02) score += .3 * (1 - format.off / .02);
    else if (lines.length < 4 || lines.some(line => line.share < SURE)) score -= 8 * (format.off - .02);
    // Clear film that ends on two parallel lines, or on three lines of a rectangle, is a rim,
    // and so is film that begins on straight lines behind the holder's mirror image. Otherwise
    // the picture has to be nearer to a film format than the holder's window, or a roof against
    // a night sky would do.
    const straight = (line, share) => line && line.share >= share && line.outside <= .02;
    const sure = mirrored || [[top, bottom], [left, right]].some(pair => pair.every(line => straight(line, .5)))
      || choice.filter(line => straight(line, .25)).length >= 3;
    if (!sure && format.off > .012 && format.off > window.off) continue;
    const [w, h] = sizeOf(corners);
    if (Math.abs(Math.log(w / h / shape)) > .16) continue;
    if (!best || score > best.score) best = { score, corners, format, choice, weight, tilt };
  }
  if (!best || best.score < .3) return null;
  const shown = rims.filter((rim, s) => best.choice[s]).map(rim => rim.film);
  // Turned as the edges of the picture are, whatever the holder's.
  return { clear: [0, 1, 2].map(c => quantile(shown.map(film => film[c]), .5)), points: best.corners, tilt: best.tilt * 180 / Math.PI, format: best.format.key, off: best.format.off,
    share: best.weight / best.choice.filter(Boolean).length, open: filmGoesOn(image, sides, clear) };
}
