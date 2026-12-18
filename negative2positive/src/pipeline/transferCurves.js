// The tone curves decoded frames are encoded with, for the stages that need
// linear light: a flat field multiplies the light, and a multiplication only
// commutes with a pure power law. LibRaw writes BT.709 (its default gamma
// 0.45 / toe slope 4.5), browsers and scanning software write sRGB; treating
// either as a 2.2 power bends a 2x correction by 10 to 30 % depending on the
// pixel's level, and differently per channel through an orange mask.
//
// 'gamma22' is what the flat field of a blank frame has always assumed
// (flatField.js keeps its own arithmetic for it, bit for bit).

export const TRANSFER_GAMMA22 = 'gamma22';
export const TRANSFER_SRGB = 'srgb';
export const TRANSFER_REC709 = 'rec709';

// dcraw's gamma_curve() for power 0.45 and toe slope 4.5, which LibRaw runs
// for every decode: the encoded value below which the curve is the straight
// toe, and the offset of the power segment.
const REC709 = (() => {
  const power = 0.45; const slope = 4.5;
  const bound = [0, 1];
  let toe = 0;
  for (let i = 0; i < 48; i++) {
    toe = (bound[0] + bound[1]) / 2;
    bound[(Math.pow(toe / slope, -power) - 1) / power - 1 / toe > -1 ? 1 : 0] = toe;
  }
  return { power, slope, toe, linearToe: toe / slope, offset: toe * (1 / power - 1) };
})();

const CURVES = {
  [TRANSFER_GAMMA22]: {
    toLinear: (v) => Math.pow(v, 2.2),
    fromLinear: (l) => Math.pow(l, 1 / 2.2)
  },
  [TRANSFER_SRGB]: {
    toLinear: (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)),
    fromLinear: (l) => (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055)
  },
  [TRANSFER_REC709]: {
    toLinear: (v) => (v < REC709.toe ? v / REC709.slope : Math.pow((v + REC709.offset) / (1 + REC709.offset), 1 / REC709.power)),
    fromLinear: (l) => (l < REC709.linearToe ? l * REC709.slope : Math.pow(l, REC709.power) * (1 + REC709.offset) - REC709.offset)
  }
};

/** A known transfer name, or the 2.2 power. */
export function normalizeTransfer(name) {
  return Object.prototype.hasOwnProperty.call(CURVES, name) ? name : TRANSFER_GAMMA22;
}

/** `{ toLinear(v), fromLinear(l) }` over 0..1. */
export function transferCurve(name) {
  return CURVES[normalizeTransfer(name)];
}

const lut16 = new Map();
const lut8 = new Map();
const encodeLuts = new Map();

/** Linear light of every 16-bit code (65536 floats, built once per curve). */
export function linearLut16(name) {
  const key = normalizeTransfer(name);
  let lut = lut16.get(key);
  if (!lut) {
    const { toLinear } = CURVES[key];
    lut = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) lut[i] = toLinear(i / 65535);
    lut16.set(key, lut);
  }
  return lut;
}

/** Linear light of every 8-bit code. */
export function linearLut8(name) {
  const key = normalizeTransfer(name);
  let lut = lut8.get(key);
  if (!lut) {
    const { toLinear } = CURVES[key];
    lut = new Float32Array(256);
    for (let i = 0; i < 256; i++) lut[i] = toLinear(i / 255);
    lut8.set(key, lut);
  }
  return lut;
}

export const ENCODE_STEPS = 16384;

/**
 * The encoded value (0..1) of linear light sampled at ENCODE_STEPS + 1 points,
 * for interpolation: within a tenth of a 16-bit code for both curves.
 */
export function encodeLut(name) {
  const key = normalizeTransfer(name);
  let lut = encodeLuts.get(key);
  if (!lut) {
    const { fromLinear } = CURVES[key];
    lut = new Float32Array(ENCODE_STEPS + 1);
    for (let i = 0; i <= ENCODE_STEPS; i++) lut[i] = fromLinear(i / ENCODE_STEPS);
    encodeLuts.set(key, lut);
  }
  return lut;
}
