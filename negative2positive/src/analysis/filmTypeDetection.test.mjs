import assert from 'node:assert/strict';
import { readFilm, detectFilmType, detectedImportSettings, detectionBlockSize } from './filmTypeDetection.js';
import { FILM_KINDS } from './filmTypeEvidence.js';

// What the rules read off the film. What the picture looks like is filmTypeNetwork.test.mjs's,
// and how the two come together is filmTypeEvidence.test.mjs's.
function fixture(pixel, sixteen = false) {
  const width = 160, height = 120;
  const data = sixteen ? new Uint16Array(width * height * 4) : new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const rgb = pixel(x, y, x < 8 || x >= 152 || y < 6 || y >= 114);
    data.set([...rgb, 255].map(value => value * (sixteen ? 257 : 1)), (y * width + x) * 4);
  }
  return { width, height, data };
}
const orange = (x, y) => { const t = (x + y) % 70; return [130 + t, 60 + t * .6, 25 + t * .25]; };
const croppedNegative = fixture(orange);
assert.equal(readFilm(croppedNegative).filmType, 'color', 'orange-mask scan needs no border');
assert.equal(readFilm(croppedNegative).confidence, 'medium', 'warm scenes can resemble mask; do not claim certainty');
// Borderless negative with magenta subject regions, as in the L1009967 DNG:
// the orange-only threshold misses it, but the mask covers every region.
for (const sixteen of [false, true]) {
  for (const orangeWidth of [88, 104, 112]) {
    const mixedMask = fixture((x, y) => {
      const t = (x + y) % 40;
      return x < orangeWidth ? [180 + t, 90 + t * .6, 45 + t * .5] : [150 + t, 70 + t * .4, 105 + t * .3];
    }, sixteen);
    assert.deepEqual(readFilm(mixedMask), { filmType: 'color', confidence: 'medium', reason: 'orangeMask' });
    assert.equal(detectedImportSettings(mixedMask, { automatic: false, filmType: 'positive' }).filmType, 'positive');
  }
}
const warmSubject = fixture((x, y) => x < 108 ? orange(x, y) : [55, 115, 170]);
assert.equal(readFilm(warmSubject).filmType, 'positive', 'orange subject with blue sky has no global mask');
const warmWithNeutrals = fixture((x, y) => x < 108 ? orange(x, y) : [100, 102, 99]);
assert.equal(readFilm(warmWithNeutrals).filmType, 'positive', 'neutral regions contradict a global orange mask');
const negative = fixture((x, y, edge) => edge ? [230, 160, 85] : orange(x, y));
assert.equal(readFilm(negative).filmType, 'color');
assert.equal(readFilm(negative).confidence, 'high');
const positive = fixture((x, y) => x < 60 ? [70, 130, 190] : y < 70 ? [40, 150, 50] : [160, 100, 60]);
assert.equal(readFilm(positive).filmType, 'positive', 'ordinary borderless colour image remains positive');
const mono = fixture((x, y) => { const v = 40 + (x + y) % 160; return [v, v, v]; });
assert.equal(readFilm(mono).reason, 'monochrome');
assert.equal(readFilm(mono).confidence, 'low', 'cropped grayscale has no reliable polarity evidence');
assert.equal(readFilm(mono).filmType, 'bw', 'rebate-less monochrome defaults to an inverted B&W negative');
assert.equal(readFilm(mono, { fallback: 'color' }).filmType, 'bw', 'the monochrome verdict ignores the fallback');
const bw = fixture((x, y, edge) => { const v = edge ? 230 : 30 + (x + y) % 100; return [v, v, v]; });
assert.equal(readFilm(bw).filmType, 'bw');
const white = fixture(() => [255, 255, 255]);
assert.equal(readFilm(white).confidence, 'low');
const black = fixture(() => [0, 0, 0]);
assert.equal(readFilm(black).confidence, 'low');
const transparent = fixture(orange); transparent.data.fill(0);
assert.equal(readFilm(transparent).confidence, 'low');
assert.equal(readFilm(fixture(orange, true)).filmType, 'color', '16-bit decode follows the same classifier');
assert.equal(readFilm(positive, { filmEdge: { found: true, filmKind: 'bw', polarity: 'dark' } }).filmType, 'bw');
assert.notEqual(readFilm(positive, { filmEdge: { found: true, filmKind: 'color', polarity: 'light' } }).filmType, 'color', 'contradictory DX evidence is rejected');
assert.equal(detectedImportSettings(positive, { automatic: false, filmType: 'bw' }).filmType, 'bw', 'manual import setting wins');
assert.equal(detectedImportSettings(positive, { filmType: 'color' }).filmType, 'positive', 'mixed imports do not inherit preceding negative type');
assert.equal(detectedImportSettings(croppedNegative, { filmType: 'positive' }).filmType, 'color');
console.log('filmTypeDetection: borderless/bordered scans, ambiguity, DX, precision and manual import passed');

for (const sixteen of [false, true]) {
  for (const base of [230, 255]) {
    const scan = fixture((x, y) => {
      const v = x < 3 || x >= 157 ? base : 30 + (x + y) % 100;
      return [v, v * .91, v * .84];
    }, sixteen);
    assert.deepEqual(readFilm(scan), { filmType: 'bw', confidence: 'medium', reason: 'clearRebate' }, 'tinted black-and-white with only two thin rebates');
  }
  const clipped = fixture((x, y, edge) => { const v = edge ? 255 : 30 + (x + y) % 100; return [v, v, v]; }, sixteen);
  assert.equal(readFilm(clipped).filmType, 'bw', 'clipped clear film must not discard rebate evidence');
  const tinted = fixture((x, y) => { const v = 40 + (x + y) % 160; return [v, v * .91, v * .84]; }, sixteen);
  assert.equal(readFilm(tinted).reason, 'monochrome', 'borderless tinted monochrome keeps uncertain polarity');
  assert.equal(readFilm(tinted).confidence, 'low');
  assert.equal(readFilm(tinted).filmType, 'bw');
}
const mutedColor = fixture((x, y) => x < 80 ? [110, 115, 120] : [120, 115, 110]);
assert.notEqual(readFilm(mutedColor).filmType, 'bw', 'muted colour alone is not negative evidence');

const clippedColorBorder = fixture((x, y) => x < 30 || x >= 130 ? [255, 255, 255] : orange(x, y));
assert.equal(readFilm(clippedColorBorder).filmType, 'color', 'clipped margins must not dilute existing orange-mask evidence');

// Block size follows the short side, about one box side per 800 px: 8 at 60 MP
// (6336 px; 4 left one frame of the real B&W roll a positive), 5 at 24 MP, 2 at
// 4 MP and single pixels on small previews and the fixtures above.
assert.equal(detectionBlockSize(9536, 6336), 8);
assert.equal(detectionBlockSize(6000, 4000), 5);
assert.equal(detectionBlockSize(4000, 2672), 3);
assert.equal(detectionBlockSize(2448, 1630), 2);
assert.equal(detectionBlockSize(1000, 917), 1);
assert.equal(detectionBlockSize(160, 120), 1);
assert.equal(detectionBlockSize(20000, 15000), 8, 'automatic size is capped');
assert.equal(detectionBlockSize(160, 120, 4), 4, 'tests and callers can force the size');
assert.equal(detectionBlockSize(160, 120, 0), 1);

// Seeded grain: ±3 % of full scale, independent per channel, as demosaiced
// grain of a neutral negative. Single pixels fail the grey tests; block means
// recover the neutral frame without making a colour image grey.
function seeded(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function noisy(pixel, { width = 160, height = 120, sixteen = false, seed = 231 } = {}) {
  const random = seeded(seed), maximum = sixteen ? 65535 : 255;
  const data = sixteen ? new Uint16Array(width * height * 4) : new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const rgb = pixel(x, y).map(v => Math.round(Math.max(0, Math.min(maximum, v / 255 * maximum + (random() * 2 - 1) * .03 * maximum))));
    data.set([...rgb, maximum], (y * width + x) * 4);
  }
  return { width, height, data };
}
const neutralRamp = (x, y) => { const v = 40 + (x + y) % 160; return [v, v, v]; };
const colourScene = (x, y) => x < 60 ? [70, 130, 190] : y < 70 ? [40, 150, 50] : [160, 100, 60];
for (const sixteen of [false, true]) {
  const grain = noisy(neutralRamp, { sixteen });
  assert.notEqual(readFilm(grain).reason, 'monochrome', 'single noisy pixels hide the neutral frame (the #231 failure)');
  assert.deepEqual(readFilm(grain, { blockSize: 4 }), { filmType: 'bw', confidence: 'low', reason: 'monochrome' });
  assert.notEqual(readFilm(noisy(colourScene, { sixteen }), { blockSize: 4 }).filmType, 'bw', 'noisy colour positive is not monochrome');
  // Larger than 24 k samples: the stride exceeds one and each box is sparse.
  const large = noisy(neutralRamp, { width: 640, height: 480, sixteen, seed: 7 });
  assert.deepEqual(readFilm(large, { blockSize: 4 }), { filmType: 'bw', confidence: 'low', reason: 'monochrome' });
  assert.notEqual(readFilm(noisy(colourScene, { width: 640, height: 480, sixteen, seed: 7 }), { blockSize: 4 }).filmType, 'bw');
}
for (const [name, image] of Object.entries({ mutedColor, warmSubject, warmWithNeutrals, positive, croppedNegative })) {
  for (const blockSize of [4, 8]) {
    const verdict = readFilm(image, { blockSize });
    if (name === 'croppedNegative') assert.equal(verdict.filmType, 'color', `${name} at ${blockSize} px`);
    else assert.notEqual(verdict.filmType, 'bw', `${name} stays non-B&W at ${blockSize} px blocks`);
  }
}
// Transparent pixels never enter a block mean.
const holed = fixture(orange);
for (let i = 0; i < holed.data.length; i += 8) holed.data[i + 3] = 0;
assert.equal(readFilm(holed, { blockSize: 4 }).filmType, 'color');

// Parity: with 1 px blocks the classifier matches HEAD's single-pixel
// detector on every fixture; the only intended difference is the monochrome
// verdict, which HEAD returned with the positive fallback.
function referenceDetectFilmType(image, { fallback = 'positive', filmEdge = null } = {}) {
  if (filmEdge?.found && ['color', 'bw', 'positive'].includes(filmEdge.filmKind)
      && !(filmEdge.polarity === 'light' && filmEdge.filmKind !== 'positive')) {
    return { filmType: filmEdge.filmKind, confidence: 'high', reason: 'dx' };
  }
  const source = image?.__image16 || image;
  if (!source?.data || !source.width || !source.height) return { filmType: fallback, confidence: 'low', reason: 'empty' };
  const { width, height, data } = source;
  const maximum = data instanceof Uint16Array ? 65535 : 255;
  const stride = Math.max(1, Math.ceil(Math.sqrt(width * height / 24000)));
  const all = [], inner = [], edge = [], sides = [[], [], [], []];
  for (let y = 0; y < height; y += stride) for (let x = 0; x < width; x += stride) {
    const i = (y * width + x) * 4;
    if (!data[i + 3]) continue;
    const r = data[i] / maximum, g = data[i + 1] / maximum, b = data[i + 2] / maximum;
    const peak = Math.max(r, g, b), low = Math.min(r, g, b);
    if (peak < .02) continue;
    const pixel = { r, g, b, luma: .2126 * r + .7152 * g + .0722 * b,
      gray: peak - low < .035,
      maskRed: r > g * 1.15 && r > b * 1.15,
      orange: r > g * 1.18 && g > b * 1.18 && r - b > .16 };
    if (x < width * .015) sides[0].push(pixel);
    if (x >= width * .985) sides[1].push(pixel);
    if (y < height * .015) sides[2].push(pixel);
    if (y >= height * .985) sides[3].push(pixel);
    if (low > .98) continue;
    all.push(pixel);
    if (x < width * .05 || x >= width * .95 || y < height * .05 || y >= height * .95) edge.push(pixel);
    else inner.push(pixel);
  }
  if (all.length < 64) return { filmType: fallback, confidence: 'low', reason: 'empty' };
  const fraction = (pixels, key) => pixels.filter(p => p[key]).length / Math.max(1, pixels.length);
  const quantile = (pixels, key, q) => {
    const values = pixels.map(p => p[key]).sort((a, b) => a - b);
    return values[Math.floor((values.length - 1) * q)] ?? 0;
  };
  const edgeRange = quantile(edge, 'luma', .9) - quantile(edge, 'luma', .1);
  const edgeLuma = quantile(edge, 'luma', .5), innerLuma = quantile(inner, 'luma', .5);
  const orangeFraction = fraction(all, 'orange');
  if (edge.length >= 32 && fraction(edge, 'orange') > .85 && edgeRange < .14
      && edgeLuma > innerLuma + .07 && orangeFraction > .35) {
    return { filmType: 'color', confidence: 'high', reason: 'orangeRebate' };
  }
  const coherentMask = orangeFraction > .5 && fraction(all, 'maskRed') > .95;
  if ((orangeFraction > .72 || coherentMask)
      && quantile(all, 'r', .1) > quantile(all, 'b', .9) * .9) {
    return { filmType: 'color', confidence: 'medium', reason: 'orangeMask' };
  }
  const medians = ['r', 'g', 'b'].map(key => quantile(all, key, .5));
  const balance = Math.max(...medians) / Math.max(.02, Math.min(...medians));
  const coherentGray = balance < 1.6 && all.filter(p => {
    const channels = [p.r, p.g, p.b].map((v, i) => v / Math.max(.02, medians[i]));
    return Math.max(...channels) - Math.min(...channels) < .055;
  }).length / all.length > .96;
  if (fraction(all, 'gray') > .96 || coherentGray) {
    const clearSides = sides.map(pixels => pixels.length >= 16
      && quantile(pixels, 'luma', .8) - quantile(pixels, 'luma', .2) < .08
      && quantile(pixels, 'luma', .5) > .55
      && quantile(pixels, 'luma', .5) > innerLuma + .22);
    if ((clearSides[0] && clearSides[1]) || (clearSides[2] && clearSides[3])) {
      return { filmType: 'bw', confidence: 'medium', reason: 'clearRebate' };
    }
    return { filmType: fallback, confidence: 'low', reason: 'monochrome' };
  }
  if (orangeFraction > .35) return { filmType: fallback, confidence: 'low', reason: 'warmScene' };
  return { filmType: 'positive', confidence: 'medium', reason: 'noMask' };
}
const parityImages = [croppedNegative, warmSubject, warmWithNeutrals, negative, positive, mono, bw, white, black, transparent,
  mutedColor, clippedColorBorder, holed, fixture(orange, true), noisy(neutralRamp), noisy(colourScene), noisy(neutralRamp, { width: 640, height: 480, sixteen: true }),
  noisy((x, y) => x < 3 || x >= 157 ? [240, 240, 240] : neutralRamp(x, y)), noisy(orange, { width: 700, height: 500, seed: 3 })];
let monochromeChanges = 0;
for (const image of parityImages) {
  for (const fallback of ['positive', 'color']) {
    const reference = referenceDetectFilmType(image, { fallback });
    const actual = readFilm(image, { fallback, blockSize: 1 });
    if (reference.reason === 'monochrome') { monochromeChanges++; assert.deepEqual(actual, { ...reference, filmType: 'bw' }); }
    else assert.deepEqual(actual, reference);
  }
}
assert.ok(monochromeChanges > 0, 'parity set includes the flagged monochrome change');
console.log('filmTypeDetection: block means, noisy neutral/colour fixtures and single-pixel parity passed');

// A camera scan of B&W film in a holder: the picture in the middle is tinted
// by an amount that changes with its density, the rebate by another, the
// holder is dark and warm, the perforations are clipped with coloured fringes.
// No single set of RGB ratios holds, yet the tint depends on density alone.
const cameraScan = (picture) => fixture((x, y) => {
  const u = x / 160, v = y / 120;
  if (u < .2 || u >= .8 || v < .12 || v >= .9) return [37, 34, 30];
  if (v < .28 || v >= .76) {
    const hole = Math.floor(u * 40) % 3 === 0;
    return hole ? (Math.floor(u * 80) % 6 === 0 ? [255, 240, 225] : [255, 255, 255]) : [214, 217, 226];
  }
  return picture(x, y);
});
const tintedByDensity = (x, y) => {
  const value = 50 + (x * 5 + y * 3) % 150;
  return [value - 1, value, Math.round(value * (value < 130 ? .93 : .97))];
};
assert.deepEqual(readFilm(cameraScan(tintedByDensity)), { filmType: 'bw', confidence: 'low', reason: 'monochrome' },
  'a camera scan whose tint follows density is monochrome');
// The same holder around a picture with two colours at one luminance.
const twoHues = (x, y) => { const value = 50 + (x * 5 + y * 3) % 150; return x % 2 ? [value + 6, value, value - 6] : [value - 6, value, value + 6]; };
assert.notEqual(readFilm(cameraScan(twoHues)).filmType, 'bw', 'two hues at one luminance are colour, however muted');
assert.notEqual(readFilm(cameraScan((x) => x < 80 ? [110, 115, 120] : [120, 115, 110])).filmType, 'bw', 'two muted colours side by side');
// A grey middle does not make a colour frame monochrome.
const greyMiddle = fixture((x, y) => {
  const u = x / 160, v = y / 120, value = 60 + (x + y) % 120;
  if (u >= .3 && u < .7 && v >= .3 && v < .7) return [value, value, value];
  return u < .5 ? [value + 40, value, value - 30] : [value - 30, value, value + 40];
});
assert.notEqual(readFilm(greyMiddle).filmType, 'bw', 'a grey subject among colours is not a monochrome scan');
// Nearly monochrome: a dense B&W frame whose grain (here ±1.4 % per channel,
// 16-bit) spreads its samples past 0.0175 while the tint still follows the
// density. Alone it keeps its positive reading, uncertain; a roll types it
// (rollFilmType.js). Finer grain is monochrome, coarser grain or two muted
// hues at one density are colour.
function grainy(pixel, grain, seed = 7) {
  const width = 160, height = 120, random = seeded(seed), data = new Uint16Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const rgb = pixel(x, y).map((v) => Math.round(Math.max(0, Math.min(65535, (v / 255 + (random() * 2 - 1) * grain) * 65535))));
    data.set([...rgb, 65535], (y * width + x) * 4);
  }
  return { width, height, data };
}
const denseSlide = (x, y) => { const v = 30 + (x * 3 + y * 2) % 200; return [v - (v < 90 ? 3 : 0), v, v + (v < 90 ? 3 : 1)]; };
assert.deepEqual(readFilm(grainy(denseSlide, .014)), { filmType: 'positive', confidence: 'low', reason: 'nearMonochrome' }, 'a grainy B&W frame is nearly monochrome');
assert.deepEqual(readFilm(grainy(denseSlide, .016)), { filmType: 'positive', confidence: 'low', reason: 'nearMonochrome' });
assert.deepEqual(readFilm(grainy(denseSlide, .006)), { filmType: 'bw', confidence: 'low', reason: 'monochrome' }, 'finer grain stays monochrome');
assert.equal(readFilm(grainy(denseSlide, .03)).reason, 'noMask', 'grain this coarse is not evidence of anything');
const mutedHues = (x, y) => { const v = 60 + (x * 3 + y * 2) % 150; return (x >> 3) % 2 ? [v + 4, v, v - 4] : [v - 4, v, v + 4]; };
for (const grain of [.006, .014]) assert.equal(readFilm(grainy(mutedHues, grain)).reason, 'noMask', 'two muted hues at one density are colour');
// Put together with the picture (filmTypeEvidence.js) it is black and white either way.
const denseGrain = detectFilmType(grainy(denseSlide, .014));
assert.ok(denseGrain.filmType === 'bw' || denseGrain.monochrome, 'a nearly monochrome frame is black and white film');
assert.equal(denseGrain.evidence.length, FILM_KINDS.length);
console.log('filmTypeDetection: camera scans whose tint follows density passed');

// A masked colour negative that is not orange: red to magenta, the mask over
// the whole frame and deepening with density (camera scans of C-41 rolls under
// a cool white balance). Its base is pink, its densest film deep red.
const maskedNegative = (hue = 0) => fixture((x, y) => {
  const density = ((x * 7 + y * 5) % 100) / 100;
  // Each layer's own density, so the frame has colours and is not monochrome.
  const layer = (shift) => Math.min(1, Math.max(0, density + .12 * Math.sin((x + shift) / 9) * Math.cos(y / 7)));
  const mix = (clear, dense, d) => Math.round(255 * clear * (dense / clear) ** d);
  return [mix(.94, .25, layer(0)), mix(.75, .08, layer(20 + hue)), mix(.84, .08, layer(40))];
});
assert.deepEqual(readFilm(maskedNegative()), { filmType: 'color', confidence: 'medium', reason: 'magentaMask' },
  'a red-to-magenta mask over the whole frame is a colour negative');
assert.equal(readFilm(maskedNegative(30), { blockSize: 4 }).filmType, 'color');
// A red-lit positive: red everywhere, but its shadows fall to black and its lights to white.
const redLit = fixture((x, y) => { const v = ((x * 7 + y * 5) % 100) / 100; return [Math.round(255 * v ** .6), Math.round(255 * v ** 1.2), Math.round(255 * v ** 1.1)]; });
assert.notEqual(readFilm(redLit).filmType, 'color', 'a red-lit positive is not a masked negative');
// A slide faded to magenta: red shadows, clear film still white.
const fadedSlide = fixture((x, y) => { const v = .04 + .96 * ((x * 7 + y * 5) % 100) / 100; return [Math.round(255 * v ** .45), Math.round(255 * v), Math.round(255 * v ** .9)]; });
assert.notEqual(readFilm(fadedSlide).filmType, 'color', 'a slide faded to magenta keeps its white clear film');
// A magenta subject on white: no mask in the paper.
const magentaSubject = fixture((x, y) => (x > 40 && x < 120 && y > 30 && y < 90 ? [200, 60, 150] : [245, 244, 240]));
assert.notEqual(readFilm(magentaSubject).filmType, 'color');
// A scan exposed for the bare light in it: a holder (black), two rows of
// perforations (light), and film far below the light.
const underLight = (film, light = [222, 220, 216]) => fixture((x, y) => {
  if (x < 16 || x >= 144 || y < 8 || y >= 112) return [2, 2, 2];
  if ((y > 12 && y < 24 || y > 96 && y < 108) && x % 16 > 5 && x % 16 < 12) return light;
  return film(x, y);
}, true);
const darkOrange = (x, y) => { const t = (x * 7 + y * 3) % 40; return y > 28 && y < 92 ? [16 + t * .5, 6 + t * .2, 2 + t * .07] : [58, 30, 10]; };
assert.deepEqual(readFilm(underLight(darkOrange)), { filmType: 'color', confidence: 'medium', reason: 'orangeUnderLight' }, 'dark orange film beside bare light');
// The camera balanced a little off the light: still the light.
assert.equal(readFilm(underLight(darkOrange, [196, 220, 240])).reason, 'orangeUnderLight');
// A print with a white border: its highlights reach the border.
const warmPrint = (x, y) => { const t = (x * 7 + y * 3) % 100; return [60 + t * 1.7, 30 + t * 1.3, 12 + t * .9]; };
assert.notEqual(readFilm(underLight(warmPrint)).reason, 'orangeUnderLight', 'a warm picture that reaches its light is not film under it');
// A B&W negative under a warm light: the light has the film's tint.
const tinted = (x, y) => { const t = (x * 7 + y * 3) % 40; return [30 + t, 20 + t * .66, 11 + t * .37]; };
assert.notEqual(readFilm(underLight(tinted, [230, 150, 84])).reason, 'orangeUnderLight', 'a light of the film\'s own tint is not bare light over a mask');
// A slide with its perforations: no mask under the light.
const slide = (x, y) => (y > 28 && y < 92 ? [(x * 3) % 60, (y * 5) % 70, (x + y) % 80] : [3, 3, 3]);
assert.notEqual(readFilm(underLight(slide)).filmType, 'color', 'a slide beside bare light is not a negative');
console.log('filmTypeDetection: red-to-magenta masks and the positives that are not passed, orange film under bare light');

