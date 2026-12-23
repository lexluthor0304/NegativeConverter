// The paper side of the print model: stops of light per layer → the print.
//
// The enlarger has an exposure, a filter per dye layer and a paper grade, and
// so does this: each is a shift or a slope in stops of print light, applied
// before the paper's own curve. More exposure therefore rolls the highlights
// off instead of cutting them, and a filter moves a colour by the same amount
// from the shadows to the highlights. Where the film base was measured, it
// prints as the paper's black in all three layers, whatever the filters are.

import { BASE_LEVEL, STOP_DENSITY, cleanCode, cleanLevel, layerStops } from './filmLayers.js';
import { BARE_FILM, greyKnots } from './greyNegative.js';
import { PRINT_GREYS } from './printBalance.js';

// The print of an 18% grey, and how hard the highlights bend into the paper's
// white.
const MIDDLE = 0.184;
const SHOULDER = 1.6;

/** Linear print (0 black, 1 paper white) for `stops` of print light around middle grey. */
export function paperLight(stops) {
  const light = MIDDLE * Math.pow(2, stops);
  return light / Math.pow(1 + Math.pow(light, SHOULDER), 1 / SHOULDER);
}

const encode = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const decode = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

// Slider units → stops of print light. At middle grey a unit of temperature,
// tint or cyan is as strong as it is in the other colour models.
export const EXPOSURE_UNIT = 1 / 28;
export const FILTER_UNIT = 1 / 22;

// A black and white print is not filtered but toned: its warmth goes from the brown of
// sepia (hue 77) to the blue of a cold paper, at the lightness it has. Per unit of warmth;
// 100 is a print toned through. Nothing else colours it.
const TONING_UNIT = 1 / 60;
const TONING = Object.freeze({ Cyan: -0.55, Tint: 0.1, Temp: 1 });
// The film presets' tones were drawn with a green that is gone: as strong without it.
const ZONE_TONING = 1.5;

/** `settings` with the shadow, middle and highlight colours of a black and white print made tones. */
export function tonedZones(settings) {
  const next = { ...settings };
  for (const zone of ['shadow', 'mid', 'highlight']) {
    const warmth = settings[`${zone}Temp`] || 0;
    for (const [filter, share] of Object.entries(TONING)) next[zone + filter] = warmth * share * ZONE_TONING;
  }
  return next;
}
// Contrast 100 is a paper two grades harder, -100 one that halves the contrast.
export function gradeOf(contrast = 0) {
  const c = Math.max(-100, Math.min(100, contrast)) / 100;
  return c >= 0 ? 1 + 0.7 * c : 1 + 0.5 * c;
}

// A film at its rated exposure, developed as usual: what a print is made from
// when the automatic tone is off.
const PLAIN_GRADE = 1.25;

// How far apart two neighbouring greys may lie: a picture of one tone must not
// be stretched to black and white.
const MIN_STEP = 0.7;
const MAX_STEP = 3.4;

/** The four greys of a layer (null: their luminance), `tone` and `colour` of the way to the automatic ones. */
function greysOf(channelData, layer, tone, colour) {
  const luma = PRINT_GREYS.map((grey, k) => {
    const automatic = channelData[0].print.luma[k];
    return grey / PLAIN_GRADE + (automatic - grey / PLAIN_GRADE) * tone;
  });
  const middle = PRINT_GREYS.indexOf(0);
  for (let k = middle + 1; k < luma.length; k++) luma[k] = luma[k - 1] + Math.max(MIN_STEP, Math.min(MAX_STEP, luma[k] - luma[k - 1]));
  for (let k = middle - 1; k >= 0; k--) luma[k] = luma[k + 1] - Math.max(MIN_STEP, Math.min(MAX_STEP, luma[k + 1] - luma[k]));
  if (layer === null) return luma;
  const { cast, film } = channelData[layer].print;
  const greys = luma.map((value, k) => value + film[k] + (cast[k] - film[k]) * colour);
  for (let k = 1; k < greys.length; k++) greys[k] = Math.max(greys[k], greys[k - 1] + MIN_STEP / 2);
  return greys;
}

/** Stops of a layer → stops of print light: a monotone curve through its four greys. */
export function printStopsThrough(greys) {
  const n = greys.length;
  const slope = [];
  for (let k = 0; k + 1 < n; k++) slope.push((PRINT_GREYS[k + 1] - PRINT_GREYS[k]) / (greys[k + 1] - greys[k]));
  // Fritsch-Carlson tangents: no overshoot between the greys.
  const tangent = [slope[0]];
  for (let k = 1; k + 1 < n; k++) tangent.push(2 * slope[k - 1] * slope[k] / (slope[k - 1] + slope[k]));
  tangent.push(slope[n - 2]);
  return (stops) => {
    if (stops <= greys[0]) return PRINT_GREYS[0] + (stops - greys[0]) * tangent[0];
    if (stops >= greys[n - 1]) return PRINT_GREYS[n - 1] + (stops - greys[n - 1]) * tangent[n - 1];
    let k = 0;
    while (stops > greys[k + 1]) k++;
    const h = greys[k + 1] - greys[k];
    const t = (stops - greys[k]) / h;
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * PRINT_GREYS[k] + (t3 - 2 * t2 + t) * h * tangent[k]
      + (3 * t2 - 2 * t3) * PRINT_GREYS[k + 1] + (t3 - t2) * h * tangent[k + 1];
  };
}

// The darkest part of the picture is taken for black up to this print light (L* 16),
// and the print bends into it over TOE times that light instead of ending there.
const DARKEST_LIGHT = 0.02;
const TOE = 0.8;

// The chroma that a black keeps (ImageProcessor.adjustSaturation). A black point per
// layer pulls the layers of a shadow apart; a paper's own black brings them together.
export const DEEP_CHROMA = 0.5;

// The brightest part prints near the paper's white (L* 92), for at most a stop of
// extra exposure: a night scene stays one. A black and white negative needs none, its
// greys were fitted to the whole print (fit_tones.py).
const WHITE_STOPS = 3.25;
const WHITE_LIFT = 1;

// Knots of the curve: every tenth of a stop over everything the clean negative
// can hold, so a step between two of them is below one 8-bit level.
const FIRST_LEVEL = -BASE_LEVEL / STOP_DENSITY;
const KNOT_COUNT = 300;
let knotLevels = null;
let knotCodes = null;
function knots() {
  if (!knotCodes) {
    knotLevels = Array.from({ length: KNOT_COUNT }, (_, k) => FIRST_LEVEL + k / 10);
    knotCodes = knotLevels.map(cleanCode);
  }
  return { levels: knotLevels, codes: knotCodes };
}

// What a frame's codes mean: `codes` (falling), the stops of a layer behind each of them,
// and those behind bare film. A black and white negative (`grey`, the light of its base) is
// its own scale (greyNegative.js); a colour one has been brought to the clean negative.
function scaleOf({ grey, bare }) {
  const { levels, codes } = grey ? greyKnots(grey) : knots();
  return grey ? { codes, stops: () => levels, base: () => BARE_FILM }
    : { codes, stops: (layer) => levels.map((level) => layerStops(level, layer, bare)), base: (layer) => layerStops(0, layer, bare) };
}

// The light of a print whose black is `black`: 0 at none, 1 at the paper's white,
// and the difference itself well above the toe.
function toeOver(black) {
  const width = black * TOE;
  if (width < 1e-6) return (light) => light;
  const soft = (x) => (x > 30 * width ? x : width * Math.log(1 + Math.exp(x / width)));
  const floor = soft(-black), range = soft(1 - black) - floor;
  return (light) => Math.max(0, Math.min(1, (soft(light - black) - floor) / range));
}

/**
 * The print per layer before the tone sliders: `x`, codes of the negative as it was
 * analysed (falling), and `y`, the print there (0..1, sRGB-coded, rising).
 */
export function printKnots(channelData, settings) {
  const { bare, grey, white } = channelData[0].print;
  const grade = gradeOf(settings.contrast);
  const tone = settings.autoToneLevel ?? 1, colour = settings.autoColorLevel ?? 1;
  const curves = [0, 1, 2].map((c) => printStopsThrough(greysOf(channelData, c, tone, colour)));
  const brightest = white === null || grey ? WHITE_STOPS : printStopsThrough(greysOf(channelData, null, tone, colour))(white);
  const lift = Math.max(0, Math.min(WHITE_LIFT, WHITE_STOPS - brightest)) * tone;
  const exposure = (settings.exposure || 0) * EXPOSURE_UNIT + lift;
  const filters = grey ? Object.values(TONING).map((share) => -(settings.temp || 0) * share * TONING_UNIT)
    : [settings.cyan, settings.tint, settings.temp].map((value) => -(value || 0) * FILTER_UNIT);
  const { codes, stops, base } = scaleOf(channelData[0].print);
  const lights = curves.map((curve, c) => (stops) => paperLight(curve(stops) * grade + exposure + filters[c]));
  // The film base prints black, and so does the darkest part of the picture as
  // far as it is dark at all: haze and high key keep their greys.
  const darkest = lights.map((light, c) => (channelData[c].print.black === null ? 0 : light(channelData[c].print.black)));
  const share = Math.min(1, DARKEST_LIGHT / Math.max(1e-6, 0.3 * darkest[0] + 0.5 * darkest[1] + 0.2 * darkest[2]));
  const y = lights.map((light, c) => {
    const black = Math.max(bare ? light(base(c)) : 0, darkest[c] * share);
    const above = toeOver(black);
    return stops(c).map((value) => encode(above(light(value))));
  });
  return { x: [codes, codes, codes], y };
}

// The slider of each layer's filter, in the engine's settings.
const FILTERS = Object.freeze(['cyan', 'tint', 'temp']);

/**
 * The filters that print one colour of the clean negative (three 16-bit codes)
 * grey at the lightness it has: what to add to the `cyan`, `tint` and `temp`
 * sliders. Null where the paper is at its white or black and shows no colour.
 */
export function neutralFilters(channelData, settings, codes) {
  const wanted = { ...settings };
  const { levels } = knots();
  const at = Array.from(codes, (code) => (cleanLevel(code) - levels[0]) * 10);
  const printed = () => {
    const { y } = printKnots(channelData, wanted);
    return y.map((curve, c) => {
      const k = Math.max(0, Math.min(curve.length - 2, Math.floor(at[c])));
      return decode(curve[k] + (curve[k + 1] - curve[k]) * Math.max(0, Math.min(1, at[c] - k)));
    });
  };
  const lightness = (light) => 0.2126 * light[0] + 0.7152 * light[1] + 0.0722 * light[2];
  const grey = lightness(printed());
  if (grey < 0.002 || grey > 0.98) return null;
  // The paper is monotone in every filter: steps in its own stops converge on it.
  for (let round = 0; round < 40; round++) {
    const light = printed();
    FILTERS.forEach((name, c) => {
      const stops = Math.log2(Math.max(1e-5, grey) / Math.max(1e-5, light[c]));
      wanted[name] = Math.max(-300, Math.min(300, (wanted[name] || 0) - 0.7 * stops / FILTER_UNIT));
    });
  }
  return Object.fromEntries(FILTERS.map((name) => [name, wanted[name] - (settings[name] || 0)]));
}

/** The codes where a layer prints near white and near black; `film` as `print` has it. */
export function printLevels(greys, layer, film) {
  const curve = printStopsThrough(greys);
  let white = 0, black = 65535;
  const { codes, stops } = scaleOf(film);
  for (const [k, value] of stops(layer).entries()) {
    const light = curve(value);
    if (light <= -5) black = codes[k];
    if (light >= 4) { white = codes[k]; break; }
  }
  return { whitePointOrigin: white, blackPointOrigin: Math.max(black, white + 1) };
}
