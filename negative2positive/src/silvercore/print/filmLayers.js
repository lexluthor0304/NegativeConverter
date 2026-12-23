// The film side of the print model: what a scan of a colour negative says
// about the light each of its dye layers received.
//
// A scan is light that passed three stacked dye images and the coloured
// couplers that make up the orange mask. Three steps undo that, each where it is
// physically linear:
//
//   1. sensor     S = P · T, in linear light. An sRGB scan went through a camera's
//                 colour matrix, which subtracts channels from each other: densities
//                 taken there depend on the scan's white balance, and a channel that
//                 came out at zero has none. P undoes an average camera's matrix. A
//                 RAW kept in the camera's own colour is there already.
//   2. density    D = log10(film base / S), per channel. The base carries the mask, so
//                 the mask is gone here, and so is the scan's white balance.
//   3. unmixing   U = M · D. A sensor's channel sees all three dyes. M takes the
//                 unwanted ones back out, and scales the layers, whose contrasts
//                 differ, to one density per stop.
//
// The result goes back into the plane as an sRGB-coded "clean negative": no
// mask, no crosstalk, and a stop of scene light is the same step in all three
// channels. The exposure tools, the dynamic range stage, the GPU preview and
// the band-wise export read it as they read any other prepared negative, and
// light held back over part of the frame changes no colour.
//
// Everything after that is one curve per layer (printCurve.js). An error of the
// film base is only a shift here, so a scan without any bare film in view loses
// nothing.
//
// The constants are averages over twelve current and recent C-41 stocks, seen
// through fourteen digital cameras and nine scan lights (docs/print-model.md).

// Density per stop of scene light in the clean negative.
export const STOP_DENSITY = 0.165;
// The film base's own density there: room for picture brighter than a base that
// was guessed too dark.
export const BASE_LEVEL = 1.1;

// P: linear sRGB to the sensor's primaries, and M.
const SENSOR = Object.freeze([0.566, 0.326, 0.108, 0.055, 0.717, 0.228, 0, 0.260, 0.740]);
const UNMIX = Object.freeze([1.546, -0.502, -0.044, -0.759, 2.158, -0.399, -0.057, -0.884, 1.941]);
// Per layer: density per stop on the straight line, toe position and toe width in stops.
const LAYERS = Object.freeze([[0.115, -4.864, 0.425], [0.148, -5.083, 0.331], [0.188, -4.752, 0.464]]);

/** Where a layer's straight line meets the film base, in stops. */
export const toeOf = (layer) => LAYERS[layer][1];

// Below the toe a stop of light leaves almost no density, and reading the curve
// backwards would turn grain into stops of noise: the slope stays finite.
const TOE_SOFTNESS = 0.18;

/**
 * Stops of scene light (0: an 18% grey at the film's rated speed) for a layer
 * that reads `level` stops above the film base on its straight line. The toe is
 * read back only where the base was measured (`bare`); a guessed base says
 * nothing about where the toe begins.
 */
export function layerStops(level, layer, bare) {
  const [, toe, width] = LAYERS[layer];
  if (!bare) return toe + level;
  if (level <= 0) return toe + width * Math.log2(TOE_SOFTNESS) + level;
  const x = level / width;
  // log2(2^x - 1 + softness), without the power once it would overflow.
  return x > 40 ? toe + level : toe + width * Math.log2(Math.pow(2, x) - 1 + TOE_SOFTNESS);
}

/** The straight-line level behind `stops`: layerStops read backwards. */
export function layerLevel(stops, layer, bare) {
  const [, toe, width] = LAYERS[layer];
  const x = (stops - toe) / width;
  if (!bare || x > 40) return stops - toe;
  return width * Math.log2(Math.max(1e-9, Math.pow(2, x) + 1 - TOE_SOFTNESS));
}

const decode = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const encode = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

// Linear light per 16-bit sRGB code; code 0 reads as half a code.
let lightTable = null;
function lightOfCodes() {
  if (!lightTable) lightTable = Float32Array.from({ length: 65536 }, (_, v) => decode(Math.max(v, 0.5) / 65535));
  return lightTable;
}

// log10 of a light, by the exponent and the first 11 bits of the mantissa of its
// 32-bit float: exact to 0.0001 density from half a code up.
const LOG_SHIFT = 12;
const real = new Float32Array(1);
const bits = new Int32Array(real.buffer);
const bitsOf = (value) => { real[0] = value; return bits[0]; };
const LOG_FIRST = bitsOf(2 ** -21) >> LOG_SHIFT;
const LOG_COUNT = (bitsOf(2) >> LOG_SHIFT) - LOG_FIRST;
let logTable = null;
function logOfLight() {
  if (!logTable) {
    logTable = new Float32Array(LOG_COUNT);
    for (let i = 0; i < LOG_COUNT; i++) {
      bits[0] = ((i + LOG_FIRST) << LOG_SHIFT) + (1 << (LOG_SHIFT - 1));
      logTable[i] = Math.log10(real[0]);
    }
  }
  return logTable;
}

// Density → sRGB code, one entry per 1/ENCODE_STEPS of density.
const ENCODE_STEPS = 16384;
const ENCODE_RANGE = 5;
let encodeTable = null;
function codesOfDensity() {
  if (!encodeTable) {
    encodeTable = new Uint16Array(ENCODE_STEPS * ENCODE_RANGE + 2);
    for (let i = 0; i < encodeTable.length; i++) {
      encodeTable[i] = Math.round(encode(Math.pow(10, -i / ENCODE_STEPS)) * 65535);
    }
  }
  return encodeTable;
}

/** Stops above the film base, on the straight line, behind a clean negative's code. */
export function cleanLevel(code) {
  return (-Math.log10(lightOfCodes()[code]) - BASE_LEVEL) / STOP_DENSITY;
}

/** The clean negative's code for a level in stops above the film base. */
export function cleanCode(level) {
  const density = Math.max(0, Math.min(ENCODE_RANGE, level * STOP_DENSITY + BASE_LEVEL));
  return codesOfDensity()[Math.round(density * ENCODE_STEPS)];
}

/** Linear light in the sensor's primaries of one colour given in 16-bit scan codes. */
export function sensorLight(codes, primaries = 'srgb') {
  const light = lightOfCodes();
  const linear = Array.from(codes, (code) => light[Math.max(0, Math.min(65535, Math.round(code)))]);
  if (primaries === 'camera') return linear;
  return [0, 3, 6].map((row) => SENSOR[row] * linear[0] + SENSOR[row + 1] * linear[1] + SENSOR[row + 2] * linear[2]);
}

/**
 * Where a film base (16-bit scan codes) lies in its scan, in stops per layer. A
 * frame's levels less its base's are the light of the scan itself, so what two
 * frames read over different bases compares there.
 */
export function baseLevels(base, primaries = 'srgb') {
  const log = sensorLight(base, primaries).map((light) => Math.log10(Math.max(1e-6, light)));
  return LAYERS.map(([density], c) => (UNMIX[c * 3] * log[0] + UNMIX[c * 3 + 1] * log[1] + UNMIX[c * 3 + 2] * log[2]) / density);
}

/**
 * Turns a scanned negative (RGBA16, sRGB-coded, linear in transmittance once
 * decoded) into the clean negative, in place. `base` is the film base in the
 * scan's own 16-bit codes, per channel; `primaries` 'camera' for a RAW decoded in
 * the camera's own colour, else 'srgb'.
 */
export function unmixNegative(data, base, primaries = 'srgb') {
  const light = lightOfCodes();
  const log = logOfLight();
  const codes = codesOfDensity();
  const last = codes.length - 1;
  const baseLog = sensorLight(base, primaries).map(Math.log10);
  // Rows of the matrix in table steps, and what the base and its level add.
  const m = [], k = [];
  for (let c = 0; c < 3; c++) {
    const scale = ENCODE_STEPS * STOP_DENSITY / LAYERS[c][0];
    const row = UNMIX.slice(c * 3, c * 3 + 3).map((value) => value * scale);
    m.push(...row);
    k.push(row[0] * baseLog[0] + row[1] * baseLog[1] + row[2] * baseLog[2] + BASE_LEVEL * ENCODE_STEPS + 0.5);
  }
  const [ra, rb, rc, ga, gb, gc, ba, bb, bc] = m;
  const [kr, kg, kb] = k;
  const [pa, pb, pc, qa, qb, qc, sa, sb, sc] = primaries === 'camera' ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : SENSOR;
  const value = new Float32Array(3);
  const word = new Int32Array(value.buffer);
  for (let p = 0; p < data.length; p += 4) {
    const tr = light[data[p]], tg = light[data[p + 1]], tb = light[data[p + 2]];
    value[0] = pa * tr + pb * tg + pc * tb;
    value[1] = qa * tr + qb * tg + qc * tb;
    value[2] = sa * tr + sb * tg + sc * tb;
    const lr = log[(word[0] >> LOG_SHIFT) - LOG_FIRST];
    const lg = log[(word[1] >> LOG_SHIFT) - LOG_FIRST];
    const lb = log[(word[2] >> LOG_SHIFT) - LOG_FIRST];
    const r = kr - ra * lr - rb * lg - rc * lb;
    const g = kg - ga * lr - gb * lg - gc * lb;
    const b = kb - ba * lr - bb * lg - bc * lb;
    data[p] = codes[r < 0 ? 0 : r > last ? last : r | 0];
    data[p + 1] = codes[g < 0 ? 0 : g > last ? last : g | 0];
    data[p + 2] = codes[b < 0 ? 0 : b > last ? last : b | 0];
  }
}
