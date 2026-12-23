import { filmTypeOdds } from './filmTypeNetwork.js';
import { FILM_KINDS, filmEvidence, judgeFrame } from './filmTypeEvidence.js';
import { hasPerforations, measuredWindow } from './filmWindow.js';
import { hasClearGap } from './frameGap.js';
import { selectKth } from './orderStatistics.js';

// One set of sampled pixels as struct-of-arrays. On an 8/16-bit plane the
// channels are kept as the raw integer samples: dividing by the (positive)
// maximum is monotone, so the k-th smallest raw value divided by the maximum
// is exactly the k-th smallest of the old per-pixel `data[i] / maximum`. A
// channel column is sorted at most once, lazily; a luma quantile is read by
// selection. Either way each quantile is the same order statistic the
// comparator sort over per-pixel objects produced.
class PixelSet {
  constructor(capacity, integer, maximum) {
    this.length = 0;
    this.integer = integer;
    this.maximum = maximum;
    const Channel = integer ? Uint16Array : Float64Array;
    this.r = new Channel(capacity);
    this.g = new Channel(capacity);
    this.b = new Channel(capacity);
    this.luma = new Float64Array(capacity);
    this.gray = 0;
    this.maskRed = 0;
    this.orange = 0;
    this.sorted = {};
  }

  grow() {
    for (const key of ['r', 'g', 'b', 'luma']) {
      const next = new this[key].constructor(this[key].length * 2);
      next.set(this[key]);
      this[key] = next;
    }
  }

  // r, g, b: raw samples on an integer plane, else already divided.
  add(r, g, b, luma, gray, maskRed, orange) {
    if (this.length === this.r.length) this.grow();
    const n = this.length++;
    this.r[n] = r; this.g[n] = g; this.b[n] = b; this.luma[n] = luma;
    if (gray) this.gray++;
    if (maskRed) this.maskRed++;
    if (orange) this.orange++;
  }

  // Channel value of sample n on the 0..1 scale, as the old code computed it.
  channel(key, n) {
    return this.integer ? this[key][n] / this.maximum : this[key][n];
  }

  fraction(key) {
    return this[key] / Math.max(1, this.length);
  }

  quantile(key, q) {
    const n = this.length;
    if (n === 0) return 0;
    const k = Math.floor((n - 1) * q);
    // Selection reorders the luma column; nothing reads it by index.
    if (key === 'luma' && this.integer) return selectKth(this.luma, k, n);
    let values = this.sorted[key];
    if (!values) values = this.sorted[key] = this[key].slice(0, n).sort();
    const value = values[k] ?? 0;
    return this.integer && key !== 'luma' ? value / this.maximum : value;
  }
}

// Comparing the darkest reds with the brightest blues can miss a mask
// when a tight crop spans a wide exposure range. Check the same pixels
// across many different tones. A meaningful patch of neutral or cool
// daylight is contrary evidence. Warm prints can still be ambiguous, so
// this route never sets a high-confidence verdict or overrides DX.
function persistentMaskEvidence(pixels) {
  if (pixels.length < 512 || pixels.fraction('orange') < 0.06) return null;
  const count = new Uint32Array(32), warm = new Uint32Array(32);
  let n = 0, contrary = 0, evidence = 0;
  for (let i = 0; i < pixels.length; i++) {
    const r = pixels.channel('r', i), g = pixels.channel('g', i), b = pixels.channel('b', i);
    if (g < 0.08 || g > 0.95) continue;
    n++;
    if (r < b * 1.05 || r < g * 0.85 || Math.max(r, g, b) < 1.10 * Math.min(r, g, b)) contrary++;
    const band = Math.floor(g * count.length);
    count[band]++;
    if (r > 1.22 * g && r < 1.95 * g && b > 0.42 * g && b < 0.81 * g) {
      warm[band]++;
      evidence++;
    }
  }
  if (n < pixels.length * 0.65 || contrary > n * 0.40 || evidence < n * 0.12) return null;
  let supported = 0, first = -1, last = 0;
  for (let i = 0; i < count.length; i++) {
    if (warm[i] < Math.max(8, 0.003 * n, 0.10 * count[i])) continue;
    if (first < 0) first = i;
    last = i;
    supported++;
  }
  if (supported < 8 || last - first < 9) return null;
  return contrary <= n * 0.015 ? 'consistent' : 'ambiguous';
}

// Pixel evidence is advisory: without a rebate/DX code, polarity is not
// uniquely recoverable (a grayscale positive and negative are both gray).
// Keep this bounded and independent of file names, camera metadata and format.
// A 60 MP camera scan resolves film grain, which demosaicing turns into a few
// percent of per-pixel false colour. Each sample is therefore the mean of the
// opaque pixels in a small box, about one box side per 800 px of the short
// side: 1 px on previews and small scans up to about 1200 px, 5 px at 24 MP,
// 8 px at 6336 px (4 px left L1000619 of the 60 MP B&W roll a positive), never
// more than 8 px unless a caller forces `blockSize`.
export function detectionBlockSize(width, height, blockSize = null) {
  const forced = Number(blockSize);
  if (blockSize != null && Number.isFinite(forced)) return Math.max(1, Math.min(16, Math.round(forced)));
  return Math.max(1, Math.min(8, Math.round(Math.min(width, height) / 800)));
}

// What the film itself says: its mask, its rebate, its print, its grey.
export const readFilm = (image, options) => readScan(image, options).verdict;

// The same, and whether the picture shows several colours at one density.
function readScan(image, { fallback = 'positive', filmEdge = null, blockSize = null } = {}) {
  // Clear marks on a dense rebate: slide film, or B&W film developed as a
  // slide (its edge print comes out clear on a black rebate).
  if (filmEdge?.found && filmEdge.polarity === 'light' && filmEdge.filmKind === 'bw') {
    return { verdict: { filmType: 'positive', monochrome: true, confidence: 'high', reason: 'dx' } };
  }
  if (filmEdge?.found && ['color', 'bw', 'positive'].includes(filmEdge.filmKind)
      && !(filmEdge.polarity === 'light' && filmEdge.filmKind !== 'positive')) {
    return { verdict: { filmType: filmEdge.filmKind, confidence: 'high', reason: 'dx' } };
  }
  const source = image?.__image16 || image;
  if (!source?.data || !source.width || !source.height) return { verdict: { filmType: fallback, confidence: 'low', reason: 'empty' } };
  const { width, height, data } = source;
  const maximum = data instanceof Uint16Array ? 65535 : 255;
  const stride = Math.max(1, Math.ceil(Math.sqrt(width * height / 24000)));
  const block = detectionBlockSize(width, height, blockSize), before = (block - 1) >> 1;
  // Integer planes (the only ones the app produces) hold no NaN, so their
  // luma can be read by selection; anything else keeps plain sorts. A 1 px
  // box is the sampled pixel itself, so its raw samples stay integers; a
  // block mean is fractional and is kept divided.
  const integer = block === 1
    && (data instanceof Uint16Array || data instanceof Uint8ClampedArray || data instanceof Uint8Array);
  const samples = Math.ceil(width / stride) * Math.ceil(height / stride);
  const makeSet = (capacity) => new PixelSet(capacity, integer, maximum);
  const all = makeSet(samples), inner = makeSet(samples), edge = makeSet(256), centre = makeSet(Math.ceil(samples / 4));
  const sides = [makeSet(64), makeSet(64), makeSet(64), makeSet(64)];
  for (let y = 0; y < height; y += stride) for (let x = 0; x < width; x += stride) {
    // Box clamped to the image; a 1 px box is exactly the sampled pixel.
    const x0 = Math.max(0, x - before), x1 = Math.min(width, x - before + block);
    const y0 = Math.max(0, y - before), y1 = Math.min(height, y - before + block);
    let sumR = 0, sumG = 0, sumB = 0, count = 0;
    for (let yy = y0; yy < y1; yy++) {
      for (let j = (yy * width + x0) * 4, end = (yy * width + x1) * 4; j < end; j += 4) {
        if (!data[j + 3]) continue;
        sumR += data[j]; sumG += data[j + 1]; sumB += data[j + 2]; count++;
      }
    }
    if (!count) continue;
    const scale = count * maximum;
    const r = sumR / scale, g = sumG / scale, b = sumB / scale;
    const peak = Math.max(r, g, b), low = Math.min(r, g, b);
    if (peak < .02) continue;
    const luma = .2126 * r + .7152 * g + .0722 * b;
    const gray = peak - low < .035;
    const maskRed = r > g * 1.15 && r > b * 1.15;
    const orange = r > g * 1.18 && g > b * 1.18 && r - b > .16;
    // With a 1 px box the sums are the raw samples.
    const cr = integer ? sumR : r, cg = integer ? sumG : g, cb = integer ? sumB : b;
    if (x < width * .015) sides[0].add(cr, cg, cb, luma, gray, maskRed, orange);
    if (x >= width * .985) sides[1].add(cr, cg, cb, luma, gray, maskRed, orange);
    if (y < height * .015) sides[2].add(cr, cg, cb, luma, gray, maskRed, orange);
    if (y >= height * .985) sides[3].add(cr, cg, cb, luma, gray, maskRed, orange);
    // Clipped clear film helps polarity, but must not dilute orange-mask
    // statistics used by the existing colour-negative classifier.
    if (low > .98) continue;
    all.add(cr, cg, cb, luma, gray, maskRed, orange);
    if (x >= width * .3 && x < width * .7 && y >= height * .3 && y < height * .7) centre.add(cr, cg, cb, luma, gray, maskRed, orange);
    if (x < width * .05 || x >= width * .95 || y < height * .05 || y >= height * .95) edge.add(cr, cg, cb, luma, gray, maskRed, orange);
    else inner.add(cr, cg, cb, luma, gray, maskRed, orange);
  }
  if (all.length < 64) return { verdict: { filmType: fallback, confidence: 'low', reason: 'empty' } };
  return { verdict: readSamples({ all, inner, edge, centre, sides }, { image, source, maximum, fallback }), coloured: severalColours(centre, all) };
}

function readSamples({ all, inner, edge, centre, sides }, { image, source, maximum, fallback }) {
  const edgeRange = edge.quantile('luma', .9) - edge.quantile('luma', .1);
  const edgeLuma = edge.quantile('luma', .5), innerLuma = inner.quantile('luma', .5);
  const orangeFraction = all.fraction('orange');
  // A uniform orange rebate substantially brighter than the image is stronger
  // evidence than a warm scene. Cropped scans still use whole-image mask evidence.
  if (edge.length >= 32 && edge.fraction('orange') > .85 && edgeRange < .14
      && edgeLuma > innerLuma + .07 && orangeFraction > .35) {
    return { filmType: 'color', confidence: 'high', reason: 'orangeRebate' };
  }
  // Subject colours can make a masked negative magenta instead of orange
  // (B >= G), even though the red mask remains over the entire frame. Require
  // both majority orange and near-global red dominance for this second path;
  // a warm subject beside neutral shadows or blue sky is not enough.
  const coherentMask = orangeFraction > .5 && all.fraction('maskRed') > .95;
  if ((orangeFraction > .72 || coherentMask)
      && all.quantile('r', .1) > all.quantile('b', .9) * .9) {
    return { filmType: 'color', confidence: 'medium', reason: 'orangeMask' };
  }
  // A masked negative need not be orange: under a cool white balance, or with
  // a blue subject, its mask reads red to magenta (blue at or above green).
  if (magentaMask(all)) return { filmType: 'color', confidence: 'medium', reason: 'magentaMask' };
  // A scan exposed for the bare light it shows (perforations, the gap beside
  // a strip) leaves the film too dark for the orange tests above, whose
  // floors are absolute.
  if (orangeUnderLight(all)) return { filmType: 'color', confidence: 'medium', reason: 'orangeUnderLight' };
  const persistence = persistentMaskEvidence(all);
  if (persistence === 'consistent') return { filmType: 'color', confidence: 'low', reason: 'orangeMask' };
  // Camera white balance and the film base can tint a monochrome scan.
  // Require nearly all pixels to follow the same RGB ratios after a bounded
  // gain correction; low saturation alone also describes many colour scenes.
  const coherentGray = sharesOneTint(all);
  // A camera scan shows more than the picture: a holder, perforations with
  // coloured fringes, a rebate near clipping, each with a tint of its own, and
  // the film's own tint changes with its density, so the frame as a whole is
  // neither grey nor of one tint (17 % of a Delta 3200 roll's pixels were
  // not). Its middle is the picture: when the tint there depends on the
  // density alone, and loosely so over the whole frame, the scan is
  // monochrome.
  const monochromeScan = centre.length >= 64 && toneFollowsDensity(centre, .0175) && toneFollowsDensity(all, .045);
  if (all.fraction('gray') > .96 || coherentGray || monochromeScan) {
    // Two opposing thin rebates survive a tight crop, perforations and an
    // incomplete outer border. Include clipped clear film in this evidence.
    const clearSides = sides.map(pixels => pixels.length >= 16
      && pixels.quantile('luma', .8) - pixels.quantile('luma', .2) < .08
      && pixels.quantile('luma', .5) > .55
      && pixels.quantile('luma', .5) > innerLuma + .22);
    if ((clearSides[0] && clearSides[1]) || (clearSides[2] && clearSides[3])) {
      return { filmType: 'bw', confidence: 'medium', reason: 'clearRebate' };
    }
    // A borderless grayscale positive and negative cannot be distinguished
    // reliably from colour statistics. Film scans are far more common here
    // than monochrome prints or digital images, so invert by default and keep
    // the uncertainty explicit (low confidence: review flag and a prompt).
    return { filmType: 'bw', confidence: 'low', reason: 'monochrome' };
  }
  const rebate = paleRebate(sides, inner, all);
  const bareFilm = rebate ? bareFilmOf(source, maximum, rebate) : null;
  if (bareFilm) return { filmType: 'color', confidence: 'medium', reason: 'paleRebate', bareFilm };
  // Bright sprocket holes and a dark mount can overturn a whole-frame
  // mask test. A warm subject on its own is not evidence of a negative.
  if (centre.length >= 64) {
    if (centre.fraction('maskRed') > 0.60 && orangeFraction > 0.25 && hasPerforations(source, maximum)) {
      return { filmType: 'color', confidence: 'medium', reason: 'orangeUnderLight' };
    }
    const green = centre.quantile('g', 0.5);
    if (centre.quantile('r', 0.5) > 1.15 * green && centre.quantile('b', 0.5) > 1.1 * green && measuredWindow(source, maximum)?.magenta) {
      return { filmType: 'color', confidence: 'low', reason: 'magentaMask' };
    }
  }
  if (orangeFraction > .35 || persistence === 'ambiguous') {
    // A confirmed scanner negative resolves the polarity of a warm scene.
    // Keep the uncertainty visible and preserve all stronger evidence above.
    if (image.__scannerNegative === true) return { filmType: 'color', confidence: 'low', reason: 'scannerNegative' };
    return { filmType: fallback, confidence: 'low', reason: 'warmScene' };
  }
  // Nearly monochrome: a dense frame of a camera-scanned B&W roll whose
  // grain spreads the samples past the tight tolerance above, while its tint
  // still follows the density. On a B&W reversal roll (FP4 Plus as slides,
  // Leica M11, 2026-11-29) 13 of 39 frames held only 77-96 % within 0.0175
  // in the middle and 83-96 % grey, and a B&W negative roll of the same
  // camera had 7 of 36 such frames; every one of them holds at least 97.5 %
  // within 0.03 in the middle, 98.9 % within 0.045 over the frame, with no
  // band median further than 0.043 from grey and at least 83 % grey samples.
  // Of the 580 finished photos that come out unmasked colour, none passes
  // (the nearest, a nearly grey colour photograph, holds 96 % over the
  // frame), nor any of 60 colour-negative camera scans. Alone such a frame
  // keeps its positive reading with the polarity flagged as uncertain; in a
  // roll it joins the B&W frames (rollFilmType.js).
  if (centre.length >= 64 && all.fraction('gray') >= .8) {
    const middle = toneByDensity(centre, .03), whole = toneByDensity(all, .045);
    if (middle.share >= .97 && whole.share >= .985 && Math.max(middle.farthest, whole.farthest) <= .05) {
      return { filmType: 'positive', confidence: 'low', reason: 'nearMonochrome' };
    }
  }
  // Only break an otherwise unsupported no-mask decision. DX text, visible
  // rebates and monochrome evidence still take priority. A manual choice
  // bypasses auto detection entirely.
  if (image.__scannerNegative === true) return { filmType: 'color', confidence: 'medium', reason: 'scannerNegative' };
  return { filmType: 'positive', confidence: 'medium', reason: 'noMask' };
}

// The film type of a frame on its own: what the film says, and where that leaves room,
// what the picture looks like (filmTypeNetwork.js) and what lies between two of them
// (frameGap.js). `evidence` is what the frame brings to
// the decision about its roll (filmTypeEvidence.js).
export function detectFilmType(image, options = {}) {
  const { verdict: read, coloured } = readScan(image, options);
  if (read.confidence === 'high' || read.reason === 'empty') return { ...read, evidence: filmEvidence(read) };
  const source = image.__image16 || image;
  const known = { ...read, coloured, odds: filmTypeOdds(source), clearGap: hasClearGap(source) };
  const { kind, filmType, monochrome, confidence } = judgeFrame(known);
  const evidence = filmEvidence(known);
  if (kind === (read.monochrome ? 3 : FILM_KINDS.indexOf(read.filmType))) return { ...read, confidence, evidence };
  const { bareFilm } = read;
  return { filmType, ...(monochrome ? { monochrome } : {}), confidence, reason: 'picture', ...(bareFilm && filmType === 'color' ? { bareFilm } : {}), evidence };
}

// Bare film of a colour negative without an orange mask (HARMAN Phoenix
// and Phoenix II, whose base is pale and purplish, or a lab scan that
// already took the mask out). Film the light never reached (the gap between
// frames, a panoramic mask, a rebate) is the thinnest part of a negative in
// every layer, so in the scan it is the lightest thing in every channel, of
// one colour, and short of clipping; the picture beside it holds no deep
// black, since the densest negative still passes light. A print or a slide
// with a light border has its blacks, and a white border clips. Two
// opposite sides must show it, as for a B&W negative's clear rebate.
function paleRebate(sides, inner, all) {
  if (all.fraction('gray') >= .8) return null;
  const keys = ['r', 'g', 'b'];
  for (const [a, b, kind] of [[2, 3, 'rows'], [0, 1, 'columns']]) {
    const one = sides[a], other = sides[b];
    if (one.length < 16 || other.length < 16) continue;
    const spread = (px) => px.quantile('luma', .8) - px.quantile('luma', .2);
    if (Math.max(spread(one), spread(other)) >= PALE_REBATE.spread) continue;
    const pair = keys.map((key) => [one.quantile(key, .5), other.quantile(key, .5)]);
    if (pair.some(([u, v]) => Math.abs(u - v) >= PALE_REBATE.sidesDiffer)) continue;
    const base = pair.map(([u, v]) => (u + v) / 2);
    if (Math.max(...base) >= PALE_REBATE.clipped || Math.min(...base) <= PALE_REBATE.dense) continue;
    // The picture's lightest samples, grain included, are no lighter than the film's own.
    if (keys.some((key) => inner.quantile(key, .995) - Math.max(one.quantile(key, .995), other.quantile(key, .995)) >= PALE_REBATE.lighter)) continue;
    if (inner.quantile('luma', .01) <= PALE_REBATE.black) continue;
    return { base, kind };
  }
  return null;
}

// Where the bare film of a pale rebate reaches into the frame, and its
// colour. Each line across the frame (a row for bands above and below the
// picture, a column for bands at its sides) is sampled in 4 px boxes; a line
// is bare film while nine boxes in ten match the rebate's colour, and the
// band ends at the first line that does not. The picture is what lies
// between the two bands, less one line of margin. `base` is the mean of the
// matching boxes in both bands, 8- and 16-bit like a sampled film base.
function bareFilmOf(source, maximum, rebate) {
  const { width, height, data } = source;
  const rows = rebate.kind === 'rows';
  const length = rows ? height : width, across = rows ? width : height;
  const box = 4, step = Math.max(box, Math.floor(length / 400)), pitch = Math.max(box, Math.floor(across / 256));
  const target = rebate.base.map((v) => v * maximum), tolerance = .05 * maximum;
  const sums = [0, 0, 0];
  let matched = 0;
  const lineMatches = (at) => {
    let count = 0, hits = 0;
    const lineSums = [0, 0, 0];
    for (let along = 0; along + box <= across; along += pitch) {
      const mean = [0, 0, 0];
      for (let i = 0; i < box; i++) for (let j = 0; j < box; j++) {
        const x = rows ? along + i : at + j, y = rows ? at + j : along + i;
        const k = (y * width + x) * 4;
        mean[0] += data[k]; mean[1] += data[k + 1]; mean[2] += data[k + 2];
      }
      count++;
      if (mean.every((v, c) => Math.abs(v / (box * box) - target[c]) < tolerance)) {
        hits++;
        for (let c = 0; c < 3; c++) lineSums[c] += mean[c] / (box * box);
      }
    }
    if (!count || hits < count * .9) return false;
    for (let c = 0; c < 3; c++) sums[c] += lineSums[c];
    matched += hits;
    return true;
  };
  let start = 0, end = length;
  while (start + box <= length / 2 && lineMatches(start)) start += step;
  while (end - box >= length / 2 && lineMatches(end - box)) end -= step;
  const near = Math.min(length, start + step), far = Math.max(0, end - step);
  if (!matched || far - near < length * .3) return null;
  const base = sums.map((v) => v / matched / maximum);
  const toFilmBase = (v) => ({ eight: Math.round(v * 255), sixteen: Math.round(v * 65535) });
  const [r, g, b] = base.map(toFilmBase);
  return {
    base: { r: r.eight, g: g.eight, b: b.eight, r16: r.sixteen, g16: g.sixteen, b16: b.sixteen },
    picture: rows ? { left: 0, top: near / length, width: 1, height: (far - near) / length }
      : { left: near / length, top: 0, width: (far - near) / length, height: 1 }
  };
}

export const PALE_REBATE = Object.freeze({ spread: .06, sidesDiffer: .04, clipped: .94, dense: .35, lighter: .02, black: .25 });

// The mask of a colour negative that is not orange. Camera scans of C-41
// rolls (Leica M11, the app's own decode) came out red to magenta, with blue
// at or above green, so none of their pixels passed the orange test and 12
// of 14 frames were typed positive. The mask lies over the whole frame and
// deepens with density, which a red or magenta picture does not do all at
// once:
// - red is the largest channel of at least 90 % of the pixels;
// - at least 75 % are red over green by a tenth with blue not under 0.85 of
//   green (red to magenta; the orange test has the rest);
// - in the darkest fifth red is at least 1.7 times green and blue at least
//   0.8 of green: the densest film is the most strongly masked, where the
//   shadows of a positive turn neutral or keep one hue;
// - in the brightest fifth red is still a tenth over green: clear film
//   carries the mask too, where a positive's highlights (and a faded slide's
//   clear film) are white.
// The twelve frames have 84 to 99 % such pixels, 1.86 to 3.25 in the dark
// fifth and 1.15 to 1.44 in the bright fifth; of 834 finished photos none
// meets all four, and the two nearest fail two of them.
// Orange film beside bare light. The light is the brightest thing in the
// frame, short of clipping and about neutral (the camera balanced on it);
// everything else sits far below it, and nearly all of it has a masked
// negative's ratios (red over green over blue), however dark. A print with
// a white border has highlights that reach its border, a slide's rebate is
// not orange, and a B&W negative under a warm light shares the light's tint.
// On 33 frames of Vision3 500T scanned with their perforations (Leica,
// 2026-12): light 6 % of the lit samples at 0.71-0.92, the rest below 0.23,
// 95.6-98.9 % of it orange; the tests above typed 5 of them.
function orangeUnderLight(pixels) {
  const n = pixels.length;
  if (n < 256) return false;
  const luma = new Float64Array(n);
  for (let i = 0; i < n; i++) luma[i] = .2126 * pixels.channel('r', i) + .7152 * pixels.channel('g', i) + .0722 * pixels.channel('b', i);
  const top = Float64Array.from(luma).sort()[Math.floor((n - 1) * .995)];
  const light = [], film = [];
  for (let i = 0; i < n; i++) (luma[i] > top * .5 ? light : film).push(i);
  if (light.length < n * .004 || light.length > n * .6 || film.length < 128) return false;
  const middle = (indices, value) => {
    const values = Float64Array.from(indices, value).sort();
    return values[values.length >> 1];
  };
  const lightLuma = middle(light, i => luma[i]);
  if (lightLuma < .4) return false;
  const lightRG = middle(light, i => pixels.channel('r', i) / Math.max(pixels.channel('g', i), 1e-6));
  const lightGB = middle(light, i => pixels.channel('g', i) / Math.max(pixels.channel('b', i), 1e-6));
  if (lightRG < .75 || lightRG > 1.33 || lightGB < .75 || lightGB > 1.33) return false;
  const filmLuma = Float64Array.from(film, i => luma[i]).sort();
  if (filmLuma[Math.floor((filmLuma.length - 1) * .99)] > lightLuma * .45) return false;
  let orange = 0;
  for (const i of film) {
    const r = pixels.channel('r', i), g = pixels.channel('g', i), b = pixels.channel('b', i);
    if (r > g * 1.18 && g > b * 1.18) orange++;
  }
  return orange >= film.length * .9;
}

function magentaMask(pixels) {
  const count = pixels.length;
  let redLargest = 0, magenta = 0;
  const luma = new Float64Array(count);
  for (let n = 0; n < count; n++) {
    const r = pixels.channel('r', n), g = pixels.channel('g', n), b = pixels.channel('b', n);
    if (r >= g && r >= b) redLargest++;
    if (r > g * 1.1 && b >= g * .85) magenta++;
    luma[n] = .2126 * r + .7152 * g + .0722 * b;
  }
  if (redLargest < count * .9 || magenta < count * .75) return false;
  const sorted = Float64Array.from(luma).sort();
  const dark = sorted[Math.floor((count - 1) * .2)], bright = sorted[Math.floor((count - 1) * .8)];
  const sums = { dark: [0, 0, 0], bright: [0, 0, 0] };
  for (let n = 0; n < count; n++) {
    const fifth = luma[n] <= dark ? sums.dark : luma[n] >= bright ? sums.bright : null;
    if (!fifth) continue;
    fifth[0] += pixels.channel('r', n); fifth[1] += pixels.channel('g', n); fifth[2] += pixels.channel('b', n);
  }
  return sums.dark[0] >= sums.dark[1] * 1.7 && sums.dark[2] >= sums.dark[1] * .8 && sums.bright[0] >= sums.bright[1] * 1.1;
}

// Whether nearly all pixels follow the same RGB ratios after a bounded gain
// correction: a monochrome scan tinted by white balance or the film base.
function sharesOneTint(pixels) {
  const medians = ['r', 'g', 'b'].map(key => pixels.quantile(key, .5));
  if (Math.max(...medians) / Math.max(.02, Math.min(...medians)) >= 1.6) return false;
  const mr = Math.max(.02, medians[0]), mg = Math.max(.02, medians[1]), mb = Math.max(.02, medians[2]);
  let coherent = 0;
  for (let n = 0; n < pixels.length; n++) {
    const cr = pixels.channel('r', n) / mr, cg = pixels.channel('g', n) / mg, cb = pixels.channel('b', n) / mb;
    if (Math.max(cr, cg, cb) - Math.min(cr, cg, cb) < .055) coherent++;
  }
  return coherent / pixels.length > .96;
}

// A camera scan of B&W film is not one grey: the light source, the camera's
// white balance and channels near clipping tint it, and by a different amount
// at each density (a Delta 3200 roll on a Leica M11 read 0.03 yellow in its
// midtones and 0.02 to 0.14 blue in the rebate, so a single set of RGB ratios
// held for only 83 % of its pixels). What makes it monochrome is that the
// tint depends on the density alone. Each sample is compared with the median
// colour of the samples of its own luminance (24 bands): nearly all within
// `tolerance`, and no band's median further than 0.2 from grey. A colour
// picture has several colours at one luminance and fails the first; a
// strongly toned one fails the second. Measured on camera scans (M11, the
// app's own decode) within 0.0175 in the middle of the frame: 9 B&W frames
// of two rolls hold 96.3 to 99.6 %, 13 colour negatives at most 75 %; over
// the whole frame the B&W frames hold 98 % within 0.045. The middle's
// tolerance is that tight for two muted colours side by side (0.02 either
// way from grey) and for colour photographs of a nearly grey subject, two of
// which among 834 finished photos held 96 % at 0.025.
function toneFollowsDensity(pixels, tolerance) {
  return toneByDensity(pixels, tolerance).share > .96;
}

// Whether the picture shows several colours at one density, which film with a single layer
// cannot: a tint of its light, its base or its toner changes with the density at most. Of
// 1,915 simulated black and white scans, in holders and with rebates, none does (at least
// 99 % of the middle's samples lie within 0.05 of the colour of their band), nor does any of
// 17 real ones; of the positives in colour 59 % do, and 23 % of the colour negatives, whose
// mask covers much of it.
function severalColours(centre, all) {
  return centre.length >= 64 && toneByDensity(centre, .05, Infinity).share < .8 && toneByDensity(all, .05, Infinity).share < .9;
}

// The share of samples within `tolerance` of their band's median colour and
// the farthest a populated band's median sits from grey; share 0 when a band
// with more than 1 % of the samples is further than `leaning` from grey.
function toneByDensity(pixels, tolerance, leaning = .2) {
  const BANDS = 24, bands = Array.from({ length: BANDS }, () => []);
  for (let n = 0; n < pixels.length; n++) {
    const r = pixels.channel('r', n), g = pixels.channel('g', n), b = pixels.channel('b', n);
    bands[Math.min(BANDS - 1, Math.floor((.2126 * r + .7152 * g + .0722 * b) * BANDS))].push(r - g, b - g);
  }
  const median = (values) => values.sort((a, b) => a - b)[values.length >> 1];
  let within = 0, farthest = 0;
  for (const band of bands) {
    const count = band.length / 2;
    // A band of a few samples has no median to speak of; its samples count against.
    if (count < 8) continue;
    const red = median(Array.from({ length: count }, (_, i) => band[i * 2]));
    const blue = median(Array.from({ length: count }, (_, i) => band[i * 2 + 1]));
    if (count > pixels.length * .01) {
      const lean = Math.max(Math.abs(red), Math.abs(blue));
      if (lean > leaning) return { share: 0, farthest: lean };
      if (lean > farthest) farthest = lean;
    }
    for (let i = 0; i < count; i++) {
      if (Math.max(Math.abs(band[i * 2] - red), Math.abs(band[i * 2 + 1] - blue)) < tolerance) within++;
    }
  }
  return { share: within / pixels.length, farthest };
}

// `detect` lets a caller supply a memoised detectFilmType(image) (same default options).
// A detection of a monochrome positive carries `monochrome: true`.
export function detectedImportSettings(image, { automatic = true, filmType = 'color', positiveMode = 'correct', positiveMonochrome = false, detect = detectFilmType } = {}) {
  if (!automatic) {
    return { filmType, positiveMode, positiveMonochrome: filmType === 'positive' && positiveMonochrome === true,
      filmTypeSource: 'manual', filmTypeConfidence: null, filmTypeReason: null, filmTypeEvidence: null };
  }
  const detection = detect(image);
  return { filmType: detection.filmType, positiveMode, positiveMonochrome: detection.filmType === 'positive' && detection.monochrome === true,
    filmTypeSource: 'auto', filmTypeConfidence: detection.confidence, filmTypeReason: detection.reason, filmTypeEvidence: detection.evidence ?? null };
}
