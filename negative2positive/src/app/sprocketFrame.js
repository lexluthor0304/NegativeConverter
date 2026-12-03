import {
  NATIVE_PIXEL_SIZE, nativePixelFontLocale, nativePixelFontFamily,
  hasNativePixelGlyph, isNativePixelFontReady, ensureNativePixelFont
} from './nativePixelFont.js';
import { edgeMarkingStyle, edgeStyleAnchor, edgeStyleCode, edgeTextForFrame, normalizeEdgeStyleId, EDGE_STYLE_AUTO, EDGE_STYLE_PLAIN } from './edgeMarkingStyles.js';
import { rasterizeEdgeGlyphSteps, rasterizeEdgeShape, fujiOutlineArrow, hasEdgeGlyphs, edgeGlyphText, edgeGlyphAdvance } from './edgeGlyphs.js';
import { NATURAL_FILM, naturalRoll, naturalFrame, gateMask, holeJitterMm, printDensityAt, printSlotShiftMm, cutEndMm } from './naturalFilm.js';

const DEFAULT_FILM_COLOR = [6, 6, 6, 255];
const DEFAULT_HOLE_COLOR = [255, 255, 255, 255];
const DEFAULT_MARKING_COLOR = [196, 122, 0, 255];
const DEFAULT_OVEREXPOSURE_COLOR = [237, 156, 0, 255];
const DX_EDGE_COLUMN_COUNT = 31;
const DX_EDGE_CODE_WIDTH_MM = 13;
const NATURAL_FILM_TEXTURE_SEED = 3508;

// 35mm still-film proportions: 34.98mm film width, 24x36mm image gate,
// eight perforations per still frame, and KS/BH-style sprocket dimensions.
export const THIRTY_FIVE_MM_SPROCKET_SPEC = Object.freeze({
  filmWidthMm: 34.98,
  stillFrameWidthMm: 36,
  stillFrameHeightMm: 24,
  perforationsPerStillFrame: 8,
  perforationPitchMm: 4.75,
  perforationWidthMm: 1.98,
  perforationHeightMm: 2.80,
  perforationOuterMarginMm: 2.00
});

export const DEFAULT_SPROCKET_EDGE_MARKINGS = Object.freeze({
  textEnabled: false,
  text: 'KODAK PORTRA 160',
  frameNumberEnabled: false,
  frameNumber: 18,
  frameNumberHole: 1,
  firstHoleOffsetMm: 0,
  dxEnabled: false,
  dx1: 82,
  dx2: 3,
  halfFrameMarksEnabled: true,
  overexposedSprockets: false,
  overexposureStrength: 1,
  fontStyle: 'edgePixel',
  fontFamily: '',
  holeColor: '#ffffff',
  letteringColor: '#c47a00',
  overexposureColor: '#ed9c00',
  // A setting without a style is drawn as it always was.
  style: 'custom',
  // The film running on past the picture to a sliver of the photo before
  // and of the photo after (NEIGHBOUR_FRAME_SLIVER_MM).
  neighbourFrames: false,
  // The irregularities of real film (naturalFilm.js), 0-1. A setting without
  // it is drawn as before; a new session starts at 1.
  natural: 0
});

// With the neighbouring frames: the film between two pictures, as strips
// show it (1.4-2.05 mm, median 1.7, on eleven gaps of eight rectified rolls:
// the cameras expose a little more than 36 mm of the 38 mm pitch), and how
// much of each neighbour shows beyond it, the strip a scan of a cut negative
// shows when it is taken a little wide (3 mm on DSC_8798, before the holder).
export const NEIGHBOUR_FRAME_GAP_MM = 1.7;
export const NEIGHBOUR_FRAME_SLIVER_MM = 4;

const FONT_STYLE_OPTIONS = new Set(['edgePixel', 'monoBold', 'mono', 'sansBold', 'serif']);

const CANVAS_FONT_STYLES = Object.freeze({
  monoBold: { family: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', weight: '700' },
  mono: { family: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', weight: '500' },
  sansBold: { family: 'Inter, Arial, sans-serif', weight: '700' },
  serif: { family: 'Georgia, Times, serif', weight: '700' }
});

export const BITMAP_FONT = Object.freeze({
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '11100'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10011', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '01010', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  X: ['10001', '01010', '00100', '00100', '00100', '01010', '10001'],
  Y: ['10001', '01010', '00100', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100']
});

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function clampInt(value, min, max) {
  return clamp(Math.round(Number(value) || 0), min, max);
}

function hexToColor(input) {
  if (typeof input !== 'string') return null;
  const match = input.trim().match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/i);
  if (!match) return null;
  const hex = match[1].length === 3
    ? match[1].split('').map((ch) => ch + ch).join('')
    : match[1];
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
    255
  ];
}

function sanitizeColor(input, fallback) {
  const hexColor = hexToColor(input);
  const source = hexColor || (Array.isArray(input) || ArrayBuffer.isView(input) ? input : fallback);
  return [
    clamp(Math.round(Number(source[0]) || 0), 0, 255),
    clamp(Math.round(Number(source[1]) || 0), 0, 255),
    clamp(Math.round(Number(source[2]) || 0), 0, 255),
    clamp(Math.round(Number(source[3]) || 0), 0, 255)
  ];
}

export function normalizeSprocketEdgeMarkings(options = {}) {
  const source = options && typeof options === 'object' ? options : {};
  const defaults = DEFAULT_SPROCKET_EDGE_MARKINGS;
  return {
    textEnabled: Boolean(source.textEnabled),
    text: Array.from(String(source.text ?? defaults.text)).slice(0, 48).join(''),
    frameNumberEnabled: Boolean(source.frameNumberEnabled),
    frameNumber: clampInt(source.frameNumber ?? defaults.frameNumber, 0, 99),
    frameNumberHole: clampInt(source.frameNumberHole ?? defaults.frameNumberHole, 1, 8),
    firstHoleOffsetMm: clamp(Number(source.firstHoleOffsetMm ?? defaults.firstHoleOffsetMm) || 0, -2.5, 2.5),
    dxEnabled: Boolean(source.dxEnabled),
    dx1: clampInt(source.dx1 ?? defaults.dx1, 0, 126),
    dx2: clampInt(source.dx2 ?? defaults.dx2, 0, 15),
    halfFrameMarksEnabled: source.halfFrameMarksEnabled === undefined
      ? defaults.halfFrameMarksEnabled
      : Boolean(source.halfFrameMarksEnabled),
    overexposedSprockets: Boolean(source.overexposedSprockets),
    overexposureStrength: clamp(Number(source.overexposureStrength ?? defaults.overexposureStrength) || 0, 0, 2),
    fontStyle: FONT_STYLE_OPTIONS.has(source.fontStyle) ? source.fontStyle : defaults.fontStyle,
    fontFamily: String(source.fontFamily ?? defaults.fontFamily).slice(0, 80),
    fontLocale: nativePixelFontLocale(source.fontLocale),
    holeColor: sanitizeColor(source.holeColor ?? defaults.holeColor, DEFAULT_HOLE_COLOR),
    letteringColor: sanitizeColor(source.letteringColor ?? defaults.letteringColor, DEFAULT_MARKING_COLOR),
    overexposureColor: sanitizeColor(source.overexposureColor ?? defaults.overexposureColor, DEFAULT_OVEREXPOSURE_COLOR),
    style: normalizeEdgeStyleId(source.style ?? defaults.style),
    neighbourFrames: Boolean(source.neighbourFrames),
    natural: clamp(Number(source.natural ?? defaults.natural) || 0, 0, 1),
    // Which of a stock's codes this roll prints (the roll's name and date;
    // empty: the first). Set at compose time, never stored.
    rollSeed: String(source.rollSeed ?? '').slice(0, 120)
  };
}

function getComposeEdgeMarkings(options = {}) {
  return normalizeSprocketEdgeMarkings(options.edgeMarkings || options.filmEdgeMarkings || {});
}

function hasVisibleEdgeMarkings(edge) {
  return Boolean(edge.textEnabled || edge.frameNumberEnabled || edge.dxEnabled);
}

export function getSprocketFrameMetrics(width, height, options = {}) {
  const edge = getComposeEdgeMarkings(options);
  const sourceWidth = Math.max(1, Math.round(Number(width) || 1));
  const sourceHeight = Math.max(1, Math.round(Number(height) || 1));
  const shortSide = Math.min(sourceWidth, sourceHeight);
  const showMarkings = hasVisibleEdgeMarkings(edge);
  const spec = THIRTY_FIVE_MM_SPROCKET_SPEC;

  // Input is always landscape at this point (portrait images are pre-rotated by the caller).
  const sy = sourceHeight;
  // 画面の縦横比で穴を伸ばさない。パノラマではピッチを保って穴の数を増やす。
  // The picture is the camera's gate, 24 mm tall, unless the caller says
  // otherwise (a contact-sheet strip: 24.2, see filmStripGeometry).
  const pictureHeightMm = Number(options.pictureHeightMm) > 0 ? Number(options.pictureHeightMm) : spec.stillFrameHeightMm;
  const imagePxPerMmX = sy / pictureHeightMm;
  const filmEdgeBandMm = (spec.filmWidthMm - pictureHeightMm) / 2;
  const physicalBandHeight = Math.round(sy * filmEdgeBandMm / pictureHeightMm);
  const filmSideMargin = clamp(
    Math.round(imagePxPerMmX * 1.0),
    8,
    Math.max(8, Math.round(shortSide * 0.08))
  );
  const bandMin = showMarkings ? 36 : 18;
  const bandHeight = clamp(
    physicalBandHeight,
    bandMin,
    Math.max(bandMin, Math.round(sy * 0.36))
  );
  const filmEdgePxPerMmY = bandHeight / filmEdgeBandMm;
  const mm = Math.max(1, (imagePxPerMmX + filmEdgePxPerMmY) / 2);
  const edgeGap = Math.max(2, Math.round(filmEdgePxPerMmY * 0.18));
  const holeWidth = Math.max(8, Math.round(spec.perforationWidthMm * imagePxPerMmX));
  const holeHeight = clamp(
    Math.round(spec.perforationHeightMm * filmEdgePxPerMmY),
    10,
    Math.max(10, bandHeight - edgeGap * 2)
  );
  const holeRadius = Math.max(1, filmEdgePxPerMmY * 0.32);
  const pitch = Math.max(holeWidth + edgeGap * 2, Math.round(spec.perforationPitchMm * imagePxPerMmX));
  // With the neighbouring frames the film runs on past the picture: the
  // film between two frames and then a sliver of each neighbour.
  const neighbourGap = edge.neighbourFrames ? Math.max(1, Math.round(NEIGHBOUR_FRAME_GAP_MM * imagePxPerMmX)) : 0;
  const neighbourWidth = edge.neighbourFrames ? Math.max(1, Math.round(NEIGHBOUR_FRAME_SLIVER_MM * imagePxPerMmX)) : 0;
  const sideMargin = edge.neighbourFrames ? neighbourGap + neighbourWidth : filmSideMargin;
  const outputWidth = sourceWidth + sideMargin * 2;
  const outputHeight = sourceHeight + bandHeight * 2;
  const edgeTextPixelSize = Math.max(7, filmEdgePxPerMmY * 1.35);
  const frameNumberPixelSize = Math.max(7, filmEdgePxPerMmY * 1.65);
  const edgeTextHeight = Math.ceil(frameNumberPixelSize);
  const perforationsPerFrame = spec.perforationsPerStillFrame;
  const span = (perforationsPerFrame - 1) * pitch + holeWidth;
  const firstHoleOffsetPx = Math.round(edge.firstHoleOffsetMm * imagePxPerMmX);
  const frameStartX = Math.round((outputWidth - span) / 2 + firstHoleOffsetPx);
  const firstHoleIndex = Math.floor((0 - frameStartX - holeWidth) / pitch);
  const lastHoleIndex = Math.ceil((outputWidth - frameStartX) / pitch);
  const holeCount = Math.max(0, lastHoleIndex - firstHoleIndex + 1);
  const startX = frameStartX + firstHoleIndex * pitch;
  const outerPerfMargin = clamp(
    Math.round(spec.perforationOuterMarginMm * filmEdgePxPerMmY),
    edgeGap,
    Math.max(edgeGap, bandHeight - holeHeight - edgeGap)
  );
  const topY = outerPerfMargin;
  const topTextY = showMarkings ? Math.max(0, Math.floor((topY - edgeTextHeight - edgeGap) / 2)) : 0;
  const topMarkingY = topTextY;
  const bottomBandTop = bandHeight + sourceHeight;
  const bottomY = bottomBandTop + bandHeight - outerPerfMargin - holeHeight;
  const bottomOuterTop = bottomY + holeHeight;
  const bottomOuterHeight = Math.max(edgeGap, outputHeight - bottomOuterTop);
  const dxRowGap = 0;
  const dxBarHeight = Math.max(1, filmEdgePxPerMmY * 1.15);
  const dxCodeHeight = dxBarHeight * 2 + dxRowGap;
  const bottomDxY = showMarkings
    ? outputHeight - dxCodeHeight
    : 0;
  const bottomMarkingY = showMarkings
    ? outputHeight - edgeTextHeight - Math.max(1, filmEdgePxPerMmY * 0.08)
    : 0;

  return {
    sourceWidth,
    sourceHeight,
    outputWidth,
    outputHeight,
    sideMargin,
    neighbourGap,
    neighbourWidth,
    bandHeight,
    bottomBandTop,
    holeWidth,
    holeHeight,
    holeRadius,
    pitch,
    holeCount,
    perforationsPerFrame,
    firstHoleIndex,
    frameStartX,
    startX,
    topY,
    bottomY,
    topMarkingY,
    topTextY,
    bottomMarkingY,
    bottomDxY,
    edgeTextPixelSize,
    frameNumberPixelSize,
    edgeTextHeight,
    dxCodeHeight,
    dxBarHeight,
    dxRowGap,
    edgeGap,
    filmEdgePxPerMmY,
    imagePxPerMmX,
    bottomOuterTop,
    bottomOuterHeight,
    mm,
    showMarkings
  };
}

/**
 * Where a width x height photo sits in its film-border frame, portrait photos
 * included (composeSprocketFrame turns them, frames them and turns them
 * back): the frame's size and the photo's rectangle inside it.
 */
export function getSprocketFrameLayout(width, height, options = {}) {
  const portrait = Number(height) > Number(width);
  const metrics = portrait
    ? getSprocketFrameMetrics(height, width, options)
    : getSprocketFrameMetrics(width, height, options);
  return {
    frameWidth: portrait ? metrics.outputHeight : metrics.outputWidth,
    frameHeight: portrait ? metrics.outputWidth : metrics.outputHeight,
    x: portrait ? metrics.bandHeight : metrics.sideMargin,
    y: portrait ? metrics.sideMargin : metrics.bandHeight,
    width: portrait ? metrics.sourceHeight : metrics.sourceWidth,
    height: portrait ? metrics.sourceWidth : metrics.sourceHeight
  };
}

function blendPixel(data, index, fill, alpha) {
  blendChannels(data, index, fill[0], fill[1], fill[2], fill[3], alpha);
}

// blendPixel with the colour as four numbers: a loop that blends a pixel of
// another image need not build an array for each one.
function blendChannels(data, index, red, green, blue, opacity, alpha) {
  const amount = clamp(alpha, 0, 1);
  const keep = 1 - amount;
  data[index] = Math.round(data[index] * keep + red * amount);
  data[index + 1] = Math.round(data[index + 1] * keep + green * amount);
  data[index + 2] = Math.round(data[index + 2] * keep + blue * amount);
  data[index + 3] = Math.max(data[index + 3], Math.round(opacity * amount));
}

function addPixel(data, index, fill, alpha) {
  const amount = clamp(alpha, 0, 1);
  data[index] = clamp(Math.round(data[index] + fill[0] * amount), 0, 255);
  data[index + 1] = clamp(Math.round(data[index + 1] + fill[1] * amount), 0, 255);
  data[index + 2] = clamp(Math.round(data[index + 2] + fill[2] * amount), 0, 255);
  data[index + 3] = Math.max(data[index + 3], Math.round(fill[3] * amount));
}

function mixColor(a, b, amount) {
  const t = clamp(amount, 0, 1);
  const keep = 1 - t;
  return [
    clamp(Math.round(a[0] * keep + b[0] * t), 0, 255),
    clamp(Math.round(a[1] * keep + b[1] * t), 0, 255),
    clamp(Math.round(a[2] * keep + b[2] * t), 0, 255),
    clamp(Math.round((a[3] ?? 255) * keep + (b[3] ?? 255) * t), 0, 255)
  ];
}

function hashNoise(x, y, seed = NATURAL_FILM_TEXTURE_SEED) {
  let value = Math.imul(Math.round(x), 374761393)
    ^ Math.imul(Math.round(y), 668265263)
    ^ Math.imul(seed, 1442695041);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x, y, scale, seed) {
  const sx = Math.floor(x / scale), sy = Math.floor(y / scale);
  const fx = x / scale - sx, fy = y / scale - sy;
  const tx = fx * fx * (3 - 2 * fx), ty = fy * fy * (3 - 2 * fy);
  const a = hashNoise(sx, sy, seed) * (1 - tx) + hashNoise(sx + 1, sy, seed) * tx;
  const b = hashNoise(sx, sy + 1, seed) * (1 - tx) + hashNoise(sx + 1, sy + 1, seed) * tx;
  return a * (1 - ty) + b * ty;
}

// smoothNoise(x / divisor, y / divisor, scale, seed) for every x of [x0, x1),
// one row at a time: `row(y)` returns the row's values (indexed x - x0) in a
// buffer it reuses. The same arithmetic per pixel; what depends on the column
// is computed once, and the lattice hashes once per lattice row instead of
// four per pixel.
function smoothNoiseRows(x0, x1, divisor, scale, seed) {
  const count = Math.max(0, x1 - x0);
  const cell = new Int32Array(count), weight = new Float64Array(count), rest = new Float64Array(count);
  let first = 0, last = -1;
  for (let i = 0; i < count; i++) {
    const u = (x0 + i) / divisor;
    const sx = Math.floor(u / scale), fx = u / scale - sx;
    if (i === 0) first = sx;
    last = sx;
    cell[i] = sx;
    weight[i] = fx * fx * (3 - 2 * fx);
    rest[i] = 1 - weight[i];
  }
  for (let i = 0; i < count; i++) cell[i] -= first;
  const cells = Math.max(0, last - first) + 2;
  const upper = new Float64Array(cells), lower = new Float64Array(cells), values = new Float64Array(count);
  let latticeRow = NaN;
  return (y) => {
    const v = y / divisor;
    const sy = Math.floor(v / scale), fy = v / scale - sy;
    const ty = fy * fy * (3 - 2 * fy), restY = 1 - ty;
    if (sy !== latticeRow) {
      for (let i = 0; i < cells; i++) { upper[i] = hashNoise(first + i, sy, seed); lower[i] = hashNoise(first + i, sy + 1, seed); }
      latticeRow = sy;
    }
    for (let i = 0; i < count; i++) {
      const c = cell[i], tx = weight[i], restX = rest[i];
      const a = upper[c] * restX + upper[c + 1] * tx;
      const b = lower[c] * restX + lower[c + 1] * tx;
      values[i] = a * restY + b * ty;
    }
    return values;
  };
}

// hashNoise's term of a seed, and the hash of integer coordinates with it.
function noiseSeedTerm(seed) {
  return Math.imul(seed, 1442695041);
}

function hashNoiseAt(x, y, seedTerm) {
  let value = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ seedTerm;
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

// The film base: a dark, slightly uneven density over the whole border. Each
// pixel's value is the sum filmBasePixel computed (radial falloff, the outer
// edge of the bands, a shade per frame and per perforation, coarse and fine
// noise), term by term and in the same order, so the bytes are the same.
// What depends on the column or on the row alone is computed once per column
// or row, and the coarse noise's four lattice hashes once per lattice cell
// instead of once per pixel. One step per row.
function* fillFilmBaseSteps(data, metrics, filmColor, interiorSpans = [], rects = []) {
  const outputWidth = metrics.outputWidth, outputHeight = metrics.outputHeight;
  // The whole frame in the film colour first, as one 32-bit fill where the
  // platform is little-endian (every one the app runs on).
  const packed = new Uint8ClampedArray([filmColor[0], filmColor[1], filmColor[2], filmColor[3]]);
  if (data.byteOffset % 4 === 0 && new Uint8Array(new Uint32Array([1]).buffer)[0] === 1) {
    const words = new Uint32Array(data.buffer, data.byteOffset, data.length >> 2), word = new Uint32Array(packed.buffer)[0];
    for (let from = 0; from < words.length; from += 4194304) {
      words.fill(word, from, Math.min(words.length, from + 4194304));
      yield;
    }
  } else {
    for (let i = 0; i < data.length; i += 4) { data[i] = packed[0]; data[i + 1] = packed[1]; data[i + 2] = packed[2]; data[i + 3] = packed[3]; }
    yield;
  }

  const cx = outputWidth / 2, cy = outputHeight / 2;
  const framePitch = Math.max(1, getEdgeFramePitch(metrics));
  const phaseStartX = metrics.frameStartX ?? metrics.startX;
  const pitch = Math.max(1, metrics.pitch);
  const COARSE = 18;
  const coarseSeed = noiseSeedTerm(NATURAL_FILM_TEXTURE_SEED + 19), fineSeed = noiseSeedTerm(NATURAL_FILM_TEXTURE_SEED + 31);
  const nxSquared = new Float64Array(outputWidth), shade = new Float64Array(outputWidth), sprocketShade = new Float64Array(outputWidth);
  const cell = new Int32Array(outputWidth), weight = new Float64Array(outputWidth), rest = new Float64Array(outputWidth);
  for (let x = 0; x < outputWidth; x++) {
    const nx = Math.abs((x + 0.5 - cx) / Math.max(1, cx));
    nxSquared[x] = nx * nx;
    shade[x] = Math.sin(((x - phaseStartX) / framePitch) * Math.PI * 2) * 0.55;
    sprocketShade[x] = Math.sin(((x - phaseStartX) / pitch) * Math.PI * 2) * 0.12;
    const sx = Math.floor(x / COARSE), fx = x / COARSE - sx;
    cell[x] = sx;
    weight[x] = fx * fx * (3 - 2 * fx);
    rest[x] = 1 - weight[x];
  }
  const cells = Math.floor((outputWidth - 1) / COARSE) + 2;
  const upper = new Float64Array(cells), lower = new Float64Array(cells);
  let latticeRow = NaN;
  const red = filmColor[0], green = filmColor[1], blue = filmColor[2], opacity = filmColor[3];

  const paintSpan = function* (left, top, width, height) {
    const x0 = Math.max(0, left), right = Math.min(outputWidth, left + width);
    const bottom = Math.min(outputHeight, top + height);
    for (let y = Math.max(0, top); y < bottom; y++) {
      const ny = Math.abs((y + 0.5 - cy) / Math.max(1, cy));
      const nySquared = ny * ny;
      const inTopBand = y < metrics.bandHeight;
      const inBottomBand = y >= metrics.bottomBandTop;
      const bandDepth = inTopBand
        ? y / Math.max(1, metrics.bandHeight)
        : (inBottomBand ? (outputHeight - y - 1) / Math.max(1, metrics.bandHeight) : 0.48);
      const outerEdge = inTopBand || inBottomBand ? 1 - clamp(bandDepth, 0, 1) : 0.22;
      const sy = Math.floor(y / COARSE), fy = y / COARSE - sy;
      const ty = fy * fy * (3 - 2 * fy), restY = 1 - ty;
      if (sy !== latticeRow) {
        for (let i = 0; i < cells; i++) { upper[i] = hashNoiseAt(i, sy, coarseSeed); lower[i] = hashNoiseAt(i, sy + 1, coarseSeed); }
        latticeRow = sy;
      }
      let index = (y * outputWidth + x0) * 4;
      for (let x = x0; x < right; x++, index += 4) {
        const radial = clamp((nxSquared[x] + nySquared) * 0.9, 0, 1);
        const sx = cell[x], tx = weight[x], restX = rest[x];
        const a = upper[sx] * restX + upper[sx + 1] * tx;
        const b = lower[sx] * restX + lower[sx + 1] * tx;
        const coarse = (a * restY + b * ty) - 0.5;
        const fine = hashNoiseAt(x, y, fineSeed) - 0.5;
        const density = 1.5 + radial * 3.5 + outerEdge * 2.6 + shade[x] + sprocketShade[x] + coarse * 6 + fine * 2.4;
        // A clamped array clamps the rounded value as clamp(…, 0, 255) did.
        data[index] = Math.round(red + density);
        data[index + 1] = Math.round(green + density * 0.9);
        data[index + 2] = Math.round(blue + density * 0.62);
        data[index + 3] = opacity;
      }
      yield;
    }
  };

  yield* paintSpan(0, 0, outputWidth, metrics.bandHeight);
  yield* paintSpan(0, metrics.bottomBandTop, outputWidth, outputHeight - metrics.bottomBandTop);
  if (metrics.sideMargin > 0) {
    const middleTop = metrics.bandHeight;
    const middleHeight = metrics.sourceHeight;
    yield* paintSpan(0, middleTop, metrics.sideMargin, middleHeight);
    yield* paintSpan(metrics.sideMargin + metrics.sourceWidth, middleTop, metrics.sideMargin, middleHeight);
  }
  // A strip's film between and around its pictures.
  for (const span of interiorSpans) yield* paintSpan(span.left, metrics.bandHeight, span.width, metrics.sourceHeight);
  // Film under the outer edge of a picture, where the gate's shadow falls on it.
  for (const rect of rects) yield* paintSpan(rect.left, rect.top, rect.width, rect.height);
}

// Rows of a plain copy between two steps: about 4 MB.
function rowsPerStep(rowBytes) {
  return Math.max(1, Math.floor(4194304 / Math.max(1, rowBytes)));
}

function* copyPhotoRegionSteps(data, metrics, imageData) {
  const src = imageData.data, rowBytes = metrics.sourceWidth * 4, chunk = rowsPerStep(rowBytes);
  for (let y = 0; y < metrics.sourceHeight; y++) {
    const srcOffset = y * rowBytes;
    const dstOffset = ((y + metrics.bandHeight) * metrics.outputWidth + metrics.sideMargin) * 4;
    data.set(src.subarray(srcOffset, srcOffset + rowBytes), dstOffset);
    if (y % chunk === chunk - 1) yield;
  }
}

function* clearPhotoRegionSteps(data, metrics) {
  const rowBytes = metrics.sourceWidth * 4, chunk = rowsPerStep(rowBytes);
  for (let y = 0; y < metrics.sourceHeight; y++) {
    const dstOffset = ((y + metrics.bandHeight) * metrics.outputWidth + metrics.sideMargin) * 4;
    data.fill(0, dstOffset, dstOffset + rowBytes);
    if (y % chunk === chunk - 1) yield;
  }
}

function paintSprocketHole(data, metrics, left, top, fill) {
  // 薄い打ち抜き縁。立体的なベベルではなく、走査時の柔らかい境界を描く。
  const softness = Math.max(0.65, metrics.mm * 0.035);
  const rectLeft = Math.max(0, Math.floor(left - softness));
  const rectTop = Math.max(0, Math.floor(top - softness));
  const rectRight = Math.min(metrics.outputWidth, Math.ceil(left + metrics.holeWidth + softness));
  const rectBottom = Math.min(metrics.outputHeight, Math.ceil(top + metrics.holeHeight + softness));
  for (let y = rectTop; y < rectBottom; y++) {
    for (let x = rectLeft; x < rectRight; x++) {
      // Measured on real holes, a punched edge is rougher by half this (natural film).
      const edgeVariation = (smoothNoise(x / metrics.mm, y / metrics.mm, 0.2, 8107) - 0.5) * metrics.mm * (metrics.natural ? 0.0125 : 0.025);
      const distance = roundedRectDistance(x + 0.5, y + 0.5, left, top, metrics.holeWidth, metrics.holeHeight, metrics.holeRadius) + edgeVariation;
      const coverage = clamp(0.5 - distance / (softness * 2), 0, 1);
      if (coverage === 0) continue;
      const i = (y * metrics.outputWidth + x) * 4;
      if (fill[3] === 0) {
        data[i + 3] = Math.round(data[i + 3] * (1 - coverage));
        if (coverage === 1) data.fill(0, i, i + 3);
      } else {
        for (let c = 0; c < 4; c++) data[i + c] = Math.round(data[i + c] * (1 - coverage) + fill[c] * coverage);
      }
    }
  }
}

// Every hole as [left, top], the upper row's and the lower row's in turn.
function sprocketHoles(metrics) {
  const holes = [];
  const natural = metrics.natural;
  for (let i = 0; i < metrics.holeCount; i++) {
    const holeIndex = (metrics.firstHoleIndex || 0) + i;
    const left = (metrics.frameStartX ?? metrics.startX) + holeIndex * metrics.pitch;
    if (natural) {
      // A few microns off the grid, each hole its own (counted along the film).
      const index = natural.holeBase + holeIndex;
      const top = holeJitterMm(natural.roll, index, 0), bottom = holeJitterMm(natural.roll, index, 1);
      holes.push([left + top.x * metrics.imagePxPerMmX, metrics.topY + top.y * metrics.filmEdgePxPerMmY],
        [left + bottom.x * metrics.imagePxPerMmX, metrics.bottomY + bottom.y * metrics.filmEdgePxPerMmY]);
    } else {
      holes.push([left, metrics.topY], [left, metrics.bottomY]);
    }
  }
  return holes;
}

function roundedRectDistance(px, py, left, top, width, height, radius) {
  const centerX = left + width / 2;
  const centerY = top + height / 2;
  const qx = Math.abs(px - centerX) - (width / 2 - radius);
  const qy = Math.abs(py - centerY) - (height / 2 - radius);
  // Math.hypot(a, 0) is a itself: only a point beyond a corner needs the
  // root, and every other point (most of them) skips it for the same value.
  const outside = qx <= 0 ? Math.max(qy, 0) : qy <= 0 ? qx : Math.hypot(qx, qy);
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - radius;
}

function getSprocketBandClip(metrics, top) {
  return top < metrics.bandHeight
    ? { top: 0, bottom: metrics.bandHeight }
    : { top: metrics.bottomBandTop, bottom: metrics.outputHeight };
}

function* paintSprocketGlowSteps(data, metrics, left, top, fill, strength = 1) {
  const amount = clamp(Number(strength) || 0, 0, 2);
  if (amount <= 0) return;
  // 拡張した孔マスクの二段階の羽根ぼかし。外側の低密度ハローと内側の暖色芯を分ける。
  const sigma = Math.max(1, metrics.mm * (0.42 + amount * 0.15));
  const spread = Math.ceil(sigma * 3.5);
  const core = mixColor(fill, [255, 235, 155, fill[3]], 0.35);
  const bandClip = getSprocketBandClip(metrics, top);
  const rectLeft = Math.max(0, Math.round(left - spread));
  const rectTop = Math.max(bandClip.top, Math.round(top - spread));
  const rectRight = Math.min(metrics.outputWidth, Math.round(left + metrics.holeWidth + spread));
  const rectBottom = Math.min(bandClip.bottom, Math.round(top + metrics.holeHeight + spread));

  const noiseRow = smoothNoiseRows(rectLeft, rectRight, metrics.mm, 1.1, 914);
  for (let y = rectTop; y < rectBottom; y++) {
    const noise = noiseRow(y);
    for (let x = rectLeft; x < rectRight; x++) {
      const distance = roundedRectDistance(
        x + 0.5, y + 0.5,
        left, top, metrics.holeWidth, metrics.holeHeight, metrics.holeRadius
      );
      if (distance < 0 || distance > spread) continue;
      const d = Math.max(0, distance - metrics.mm * 0.18);
      const localExposure = 0.92 + (noise[x - rectLeft] - 0.5) * 0.3;
      const inner = Math.exp(-(d * d) / (2 * sigma * sigma));
      const outer = Math.exp(-(d * d) / (4 * sigma * sigma));
      const index = (y * metrics.outputWidth + x) * 4;
      addPixel(data, index, fill, outer * amount * 0.16 * localExposure);
      addPixel(data, index, core, inner * amount * 0.54 * localExposure);
    }
    if ((y & 31) === 31) yield;
  }
}

function* paintSprocketRowsSteps(data, metrics, fill) {
  for (const [left, top] of sprocketHoles(metrics)) {
    paintSprocketHole(data, metrics, left, top, fill);
    yield;
  }
}

function* paintOverexposedSprocketsSteps(data, metrics, fill) {
  for (const [left, top] of sprocketHoles(metrics)) {
    yield* paintSprocketGlowSteps(data, metrics, left, top, fill, metrics.edgeOverexposureStrength);
    yield;
  }
}

const unicodeBitmapGlyphs = new Map();
const pendingGlyphRows = Array(NATIVE_PIXEL_SIZE).fill('0'.repeat(NATIVE_PIXEL_SIZE));

function needsNativePixelFont(options) {
  const edge = getComposeEdgeMarkings(options);
  return edge.fontStyle === 'edgePixel' && edge.textEnabled
    && Array.from(edge.text.toUpperCase()).some(char => !BITMAP_FONT[char] && hasNativePixelGlyph(char));
}

export function areSprocketFrameFontsReady(options = {}) {
  return !needsNativePixelFont(options) || isNativePixelFontReady(getComposeEdgeMarkings(options).fontLocale);
}

export async function ensureSprocketFrameFonts(options = {}) {
  if (needsNativePixelFont(options)) await ensureNativePixelFont(getComposeEdgeMarkings(options).fontLocale);
}

function getGlyphRows(char, fontLocale) {
  if (BITMAP_FONT[char]) return BITMAP_FONT[char];
  const native = hasNativePixelGlyph(char);
  // A temporary blank must never be cached as the final glyph.
  if (native && !isNativePixelFontReady(fontLocale)) return pendingGlyphRows;
  const family = native ? nativePixelFontFamily(fontLocale) : 'sans-serif';
  const key = `${family}\0${char}`;
  if (unicodeBitmapGlyphs.has(key)) return unicodeBitmapGlyphs.get(key);

  // Fusion Pixel's outlines use a 100-unit grid at 1200 units/em. At 12px,
  // each designed pixel is exactly one canvas pixel. Keep the native grid:
  // no fitting transforms, fractional origins, or synthetic font weights.
  // Rare characters outside the bundled cmap retain the previous system-font
  // fallback instead of regressing to question marks. It is never used for a
  // supported native glyph, including while its font is still loading.
  const size = native ? NATIVE_PIXEL_SIZE : 16;
  const canvas = createTextCanvas(size, size);
  const ctx = canvas?.getContext('2d');
  if (!ctx || typeof ctx.measureText !== 'function' || typeof ctx.getImageData !== 'function') {
    return BITMAP_FONT['?'];
  }
  const font = `400 ${size}px ${native ? `"${family}"` : family}`;
  ctx.font = font;
  ctx.textBaseline = 'alphabetic';
  const measured = ctx.measureText(char);
  // Native coordinates are integers; browser text metrics can return values
  // like 10.0000019. Ceil would add a spurious row and shrink the whole glyph.
  const snap = native ? Math.round : Math.ceil;
  const left = snap(measured.actualBoundingBoxLeft ?? 0);
  const right = snap(measured.actualBoundingBoxRight ?? measured.width);
  const ascent = snap(measured.actualBoundingBoxAscent ?? size);
  const descent = snap(measured.actualBoundingBoxDescent ?? 0);
  const height = Math.max(size, Math.ceil(ascent) + Math.ceil(descent));
  const width = Math.max(1, Math.ceil(measured.width), Math.ceil(left) + Math.ceil(right));
  canvas.width = width;
  canvas.height = height;
  ctx.font = font;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#fff';
  ctx.fillText(char, Math.max(0, Math.ceil(left)), Math.floor((height - Math.ceil(ascent) - Math.ceil(descent)) / 2) + Math.ceil(ascent));
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const rows = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => (
    pixels[(y * width + x) * 4 + 3] >= 128 ? '1' : '0'
  )).join(''));
  // Bound the cache when users repeatedly edit labels or font families.
  if (unicodeBitmapGlyphs.size >= 256) unicodeBitmapGlyphs.delete(unicodeBitmapGlyphs.keys().next().value);
  unicodeBitmapGlyphs.set(key, rows);
  return rows;
}

function drawBitmapText(data, metrics, text, x, y, scale, fill, align = 'left', fontLocale = 'sc') {
  const safeText = String(text || '').toUpperCase();
  if (!safeText || scale <= 0) return;

  const glyphs = Array.from(safeText, (char) => {
    const rows = getGlyphRows(char, fontLocale);
    const cellSize = scale * 7 / rows.length;
    return { rows, cellSize, width: rows[0].length * cellSize };
  });
  const measured = glyphs.reduce((sum, glyph) => sum + glyph.width + scale, -scale);
  let cursorX = x;
  if (align === 'center') cursorX -= measured / 2;
  if (align === 'right') cursorX -= measured;

  const rectangles = [];
  for (const { rows, cellSize, width } of glyphs) {
    for (let row = 0; row < rows.length; row++) {
      for (let col = 0; col < rows[row].length; col++) {
        if (rows[row][col] !== '1') continue;
        rectangles.push([cursorX + col * cellSize, y + row * cellSize, cellSize, cellSize]);
      }
    }
    cursorX += width + scale;
  }
  paintMarkingRectangles(data, metrics, rectangles, fill);
}

function createTextCanvas(width, height) {
  if (typeof OffscreenCanvas === 'function') {
    return new OffscreenCanvas(width, height);
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  return null;
}

function toCssFontFamilyList(input) {
  const families = String(input || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 4);
  if (!families.length) return '';
  return families.map((family) => {
    const clean = family.replace(/["'\\]/g, '');
    return /^[a-z0-9_-]+$/i.test(clean) ? clean : `"${clean}"`;
  }).join(', ');
}

// 文字とバーコードを一枚の露光マスクにしてから走査の柔らかさを付ける。
// 隣接する筆画を加算しないので、交点だけ黄色く発光することがない。
// Each sum runs over the same taps in the same order as before; rows of the
// mask that are empty are not summed (they add nothing), and the taps are a
// typed array. One step per 64 rows.
function* softenMarkingMaskSteps(mask, width, height, sigma) {
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const weights = Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const total = weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) weights[i] /= total;
  const kernel = Float64Array.from(weights);
  const horizontal = new Float32Array(mask.length), result = new Float32Array(mask.length);
  // Rows with anything in them: the horizontal pass keeps a row's emptiness.
  const filled = new Uint8Array(height);
  for (let y = 0; y < height; y++) {
    const end = (y + 1) * width;
    for (let i = y * width; i < end; i++) if (mask[i] !== 0) { filled[y] = 1; break; }
  }
  // Tap by tap along a whole row: every pixel still adds its taps in the same
  // order, and the loops read and write memory in a straight line. A step is
  // about a million taps (a mask as wide as a 60 MP frame, Fujicolor's
  // stripes, took 50-60 ms over 64 rows).
  const rowsPerYield = Math.max(1, Math.min(64, Math.floor(1048576 / Math.max(1, width * (radius * 2 + 1)))));
  const sums = new Float64Array(width);
  for (let y = 0; y < height; y++) {
    if (filled[y]) {
      const row = y * width;
      sums.fill(0);
      for (let k = -radius; k <= radius; k++) {
        const tap = kernel[k + radius], to = Math.min(width, width - k);
        for (let x = Math.max(0, -k); x < to; x++) sums[x] += mask[row + x + k] * tap;
      }
      horizontal.set(sums, row);
    }
    if (y % rowsPerYield === rowsPerYield - 1) yield;
  }
  for (let y = 0; y < height; y++) {
    const from = Math.max(-radius, -y), to = Math.min(radius, height - 1 - y);
    let any = false;
    for (let k = from; k <= to; k++) if (filled[y + k]) { any = true; break; }
    if (any) {
      sums.fill(0);
      for (let k = from; k <= to; k++) {
        // An empty row adds nothing.
        if (!filled[y + k]) continue;
        const tap = kernel[k + radius], source = (y + k) * width;
        for (let x = 0; x < width; x++) sums[x] += horizontal[source + x] * tap;
      }
      result.set(sums, y * width);
    }
    if (y % rowsPerYield === rowsPerYield - 1) yield;
  }
  return result;
}

function* compositeMarkingMaskSteps(data, metrics, mask, width, height, left, top, fill) {
  const softened = yield* softenMarkingMaskSteps(mask, width, height, markingSigma(metrics));
  const glow = metrics.edgeOverexposed ? metrics.edgeOverexposureStrength : 0;
  const core = mixColor(fill, [255, 232, 125, fill[3]], glow * 0.22);
  // A brand style may print denser than the custom markings (Ilford's print
  // is clipped white on the reference scans).
  const inkDensity = metrics.styleInkDensity ?? 0.88;
  const firstX = Math.max(0, -left), endX = Math.min(width, metrics.outputWidth - left);
  const noiseRow = smoothNoiseRows(left + firstX, left + Math.max(firstX, endX), metrics.mm, 0.27, 4501);
  // Real edge print is exposed unevenly: its density drifts along the film.
  let along = null;
  if (metrics.natural) {
    along = new Float64Array(Math.max(0, endX - firstX));
    for (let x = firstX; x < endX; x++) along[x - firstX] = printDensityAt(metrics.natural.roll, metrics.natural.filmMm + (left + x - metrics.frameStartX) / metrics.imagePxPerMmX);
  }
  for (let y = 0; y < height; y++) {
    const py = top + y;
    if (py >= 0 && py < metrics.outputHeight) {
      let noise = null;
      for (let x = firstX; x < endX; x++) {
        const px = left + x;
        const coverage = softened[y * width + x];
        if (coverage < 0.002) continue;
        noise ??= noiseRow(py);
        const density = along
          ? (inkDensity + (noise[x - firstX] - 0.5) * 0.14) * along[x - firstX]
          : inkDensity + (noise[x - firstX] - 0.5) * 0.14;
        blendChannels(data, (py * metrics.outputWidth + px) * 4, core[0], core[1], core[2], core[3], coverage * density);
      }
    }
    if ((y & 63) === 63) yield;
  }
}

// While a frame is composed in steps, the markings stage only builds its
// masks: each composite is kept here, in order, and run in steps afterwards.
// The stage itself never yields, so two frames composed at once cannot mix
// their lists.
let deferredMarkings = null;

function compositeMarkingMask(data, metrics, mask, width, height, left, top, fill) {
  if (deferredMarkings) {
    deferredMarkings.push([data, metrics, mask, width, height, left, top, fill]);
    return;
  }
  for (const step of compositeMarkingMaskSteps(data, metrics, mask, width, height, left, top, fill)) void step;
}

// The blur of the edge print: how far its exposure bleeds.
function markingSigma(metrics) {
  const sigma = Math.max(0.38, metrics.mm * 0.026);
  return metrics.natural ? sigma * metrics.natural.roll.printBlur : sigma;
}

function paintMarkingRectangles(data, metrics, rectangles, fill) {
  if (!rectangles.length) return;
  const pad = Math.ceil(markingSigma(metrics) * 2.5) + 1;
  const left = Math.max(-pad, Math.floor(Math.min(...rectangles.map(r => r[0]))) - pad);
  const top = Math.max(-pad, Math.floor(Math.min(...rectangles.map(r => r[1]))) - pad);
  const right = Math.min(metrics.outputWidth + pad, Math.ceil(Math.max(...rectangles.map(r => r[0] + r[2]))) + pad);
  const bottom = Math.min(metrics.outputHeight + pad, Math.ceil(Math.max(...rectangles.map(r => r[1] + r[3]))) + pad);
  const width = right - left, height = bottom - top;
  if (width <= 0 || height <= 0) return;
  const mask = new Float32Array(width * height);
  for (const [rx, ry, rw, rh] of rectangles) {
    for (let y = Math.max(top, Math.floor(ry)); y < Math.min(bottom, Math.ceil(ry + rh)); y++) {
      for (let x = Math.max(left, Math.floor(rx)); x < Math.min(right, Math.ceil(rx + rw)); x++) {
        const coverage = Math.max(0, Math.min(x + 1, rx + rw) - Math.max(x, rx)) * Math.max(0, Math.min(y + 1, ry + rh) - Math.max(y, ry));
        const i = (y - top) * width + x - left;
        mask[i] = Math.min(1, mask[i] + coverage);
      }
    }
  }
  compositeMarkingMask(data, metrics, mask, width, height, left, top, fill);
}

function compositeExposedMask(data, metrics, maskPixels, maskWidth, maskHeight, dstLeft, dstTop, fill) {
  const mask = new Float32Array(maskWidth * maskHeight);
  for (let i = 0; i < mask.length; i++) mask[i] = maskPixels[i * 4 + 3] / 255;
  compositeMarkingMask(data, metrics, mask, maskWidth, maskHeight, dstLeft, dstTop, fill);
}

function drawCanvasText(data, metrics, text, x, y, pixelSize, fill, align, fontStyle, fontFamily = '') {
  const safeText = String(text || '').trim();
  if (!safeText || pixelSize <= 0) return false;

  const style = CANVAS_FONT_STYLES[fontStyle] || CANVAS_FONT_STYLES.monoBold;
  const measureCanvas = createTextCanvas(1, 1);
  if (!measureCanvas) return false;
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx || typeof measureCtx.measureText !== 'function') return false;

  const customFamily = toCssFontFamilyList(fontFamily);
  const family = customFamily ? `${customFamily}, ${style.family}` : style.family;
  const font = `${style.weight} ${Math.round(pixelSize)}px ${family}`;
  measureCtx.font = font;
  const measured = Math.max(1, Math.ceil(measureCtx.measureText(safeText).width));
  const textWidth = measured + 6;
  const textHeight = Math.max(1, Math.ceil(pixelSize * 1.35));
  const textCanvas = createTextCanvas(textWidth, textHeight);
  if (!textCanvas) return false;
  const textCtx = textCanvas.getContext('2d');
  if (!textCtx || typeof textCtx.getImageData !== 'function') return false;

  textCtx.clearRect(0, 0, textWidth, textHeight);
  textCtx.font = font;
  textCtx.textBaseline = 'top';
  textCtx.textAlign = 'left';
  textCtx.fillStyle = 'rgba(255, 255, 255, 1)';
  textCtx.fillText(safeText, 3, 0);

  const textPixels = textCtx.getImageData(0, 0, textWidth, textHeight).data;
  let dstLeft = Math.round(x);
  if (align === 'center') dstLeft -= Math.round(textWidth / 2);
  if (align === 'right') dstLeft -= textWidth;
  const dstTop = Math.round(y);

  compositeExposedMask(data, metrics, textPixels, textWidth, textHeight, dstLeft, dstTop, fill, pixelSize);
  return true;
}

function drawEdgeText(data, metrics, edge, text, x, y, pixelSize, align = 'left', fill = edge.letteringColor) {
  if (edge.fontStyle === 'edgePixel') {
    const scale = pixelSize / 7;
    drawBitmapText(data, metrics, text, x, y, scale, fill, align, edge.fontLocale);
    return;
  }

  const rendered = drawCanvasText(
    data,
    metrics,
    text,
    x,
    y,
    pixelSize,
    fill,
    align,
    edge.fontStyle,
    edge.fontFamily
  );
  if (rendered) return;
  const scale = pixelSize / 7;
  drawBitmapText(data, metrics, text, x, y, scale, fill, align);
}

export function buildDxEdgeCodeBlocks(options = {}) {
  const source = options && typeof options === 'object' ? options : {};
  const edge = normalizeSprocketEdgeMarkings(source);
  const hasExplicitAFlag = Object.prototype.hasOwnProperty.call(source, 'aFlag');
  const aFlag = hasExplicitAFlag ? (source.aFlag ? 1 : 0) : (edge.frameNumber > 36 ? 1 : 0);
  const blocks = [];
  const seen = new Set();
  const add = (column, row) => {
    const key = `${column}:${row}`;
    if (column < 0 || column >= DX_EDGE_COLUMN_COUNT || row < 0 || row > 1 || seen.has(key)) return;
    seen.add(key);
    blocks.push({ column, row });
  };
  const addBinary = (value, startColumn, startBit) => {
    let bit = startBit;
    let column = startColumn;
    while (bit >= 1) {
      if ((value & bit) !== 0) add(column, 1);
      bit >>= 1;
      column++;
    }
  };

  for (let column = 0; column <= 4; column++) add(column, 0);
  for (let column = 0; column <= 4; column += 2) add(column, 1);
  for (let column = 6; column <= 30; column += 2) add(column, 0);

  addBinary(edge.dx1, 6, 64);
  addBinary(edge.dx2, 14, 8);
  addBinary(clampInt(edge.frameNumber, 0, 63), 18, 32);

  if (aFlag) add(24, 1);
  // ISO 1007 parity: the parity bit equals the number of set data bits
  // (product, generation, frame number and half-frame flag) modulo 2.
  const setBits = (value) => {
    let count = 0;
    for (let v = value; v > 0; v >>= 1) count += v & 1;
    return count;
  };
  const dataBitCount = setBits(edge.dx1) + setBits(edge.dx2) + setBits(clampInt(edge.frameNumber, 0, 63)) + aFlag;
  if (dataBitCount % 2 === 1) add(26, 1);

  add(29, 0);
  add(28, 1);
  add(30, 1);
  return blocks;
}

function getEdgeFramePitch(metrics) {
  return metrics.pitch * THIRTY_FIVE_MM_SPROCKET_SPEC.perforationsPerStillFrame;
}

function getFrameNumberAnchorX(metrics, edge) {
  return Math.round((metrics.frameStartX ?? metrics.startX) + metrics.holeWidth + (edge.frameNumberHole - 1) * metrics.pitch);
}

function forEachVisibleFrameRepeat(metrics, edge, callback) {
  const framePitch = getEdgeFramePitch(metrics);
  if (metrics.filmFrames) {
    // A strip of several photos (composeFilmStrip): each frame by its own
    // first perforation and number.
    metrics.filmFrames.forEach((frame, index) => {
      const mainX = Math.round(frame.x + (metrics.natural?.printShiftX ?? 0) + metrics.holeWidth + (edge.frameNumberHole - 1) * metrics.pitch);
      callback({ index, frameNumber: clampInt(frame.number, 0, 99), mainX, halfX: mainX + framePitch / 2 });
    });
    return;
  }
  const baseX = getFrameNumberAnchorX(metrics, edge) + Math.round(metrics.natural?.printShiftX ?? 0);
  const minIndex = Math.floor((0 - baseX - framePitch) / framePitch);
  const maxIndex = Math.ceil((metrics.outputWidth - baseX + framePitch) / framePitch);
  for (let index = minIndex; index <= maxIndex; index++) {
    const frameNumber = clampInt(edge.frameNumber + index, 0, 99);
    callback({
      index,
      frameNumber,
      mainX: baseX + index * framePitch,
      halfX: baseX + (index + 0.5) * framePitch
    });
  }
}

function isHorizontallyVisible(metrics, left, width) {
  return left + width >= 0 && left <= metrics.outputWidth;
}

function paintDxSequence(data, metrics, edge, left, top, modulePitch, barWidth, blockHeight, rowPitch, aFlag, frameNumber) {
  if (!isHorizontallyVisible(metrics, left, modulePitch * DX_EDGE_COLUMN_COUNT)) return;
  const rectangles = buildDxEdgeCodeBlocks({ ...edge, frameNumber, aFlag }).map(block => [
    left + block.column * modulePitch, top + block.row * rowPitch, barWidth, blockHeight
  ]);
  paintMarkingRectangles(data, metrics, rectangles, edge.letteringColor);
}

function paintDxEdgeCode(data, metrics, edge) {
  const codeWidth = Math.max(
    DX_EDGE_COLUMN_COUNT,
    Math.round(DX_EDGE_CODE_WIDTH_MM * metrics.imagePxPerMmX)
  );
  const modulePitch = codeWidth / DX_EDGE_COLUMN_COUNT;
  const barWidth = modulePitch * 0.96;
  const blockHeight = Math.max(1, metrics.dxBarHeight || Math.round(metrics.filmEdgePxPerMmY * 0.78));
  const rowGap = metrics.dxRowGap;
  const rowPitch = blockHeight + rowGap;
  const top = clamp(
    metrics.bottomDxY,
    metrics.bottomBandTop,
    Math.max(metrics.bottomBandTop, metrics.outputHeight - (blockHeight * 2 + rowGap))
  );
  const dxOffset = Math.round(metrics.pitch - metrics.imagePxPerMmX * 0.5);

  forEachVisibleFrameRepeat(metrics, edge, (repeat) => {
    paintDxSequence(data, metrics, edge, repeat.mainX + dxOffset, top, modulePitch, barWidth, blockHeight, rowPitch, false, repeat.frameNumber);
    paintDxSequence(data, metrics, edge, repeat.halfX + dxOffset, top, modulePitch, barWidth, blockHeight, rowPitch, true, repeat.frameNumber);
  });
}

function getTriangleBarycentric(px, py, p0, p1, p2) {
  const area = (p1.y - p2.y) * (p0.x - p2.x) + (p2.x - p1.x) * (p0.y - p2.y);
  if (area === 0) return null;
  const a = ((p1.y - p2.y) * (px - p2.x) + (p2.x - p1.x) * (py - p2.y)) / area;
  const b = ((p2.y - p0.y) * (px - p2.x) + (p0.x - p2.x) * (py - p2.y)) / area;
  return { a, b, c: 1 - a - b };
}

function isInsideTriangle(px, py, p0, p1, p2) {
  const bary = getTriangleBarycentric(px, py, p0, p1, p2);
  return Boolean(bary && bary.a >= 0 && bary.b >= 0 && bary.c >= 0);
}

function getTriangleCoverage(x, y, p0, p1, p2) {
  let hits = 0;
  const samples = [0.25, 0.5, 0.75];
  for (const oy of samples) {
    for (const ox of samples) {
      if (isInsideTriangle(x + ox, y + oy, p0, p1, p2)) hits++;
    }
  }
  return hits / 9;
}

function paintExposedTriangle(data, metrics, p0, p1, p2, fill) {
  const pad = Math.ceil(metrics.mm * 0.08) + 2;
  const left = Math.floor(Math.min(p0.x, p1.x, p2.x)) - pad;
  const top = Math.floor(Math.min(p0.y, p1.y, p2.y)) - pad;
  const width = Math.ceil(Math.max(p0.x, p1.x, p2.x)) - left + pad;
  const height = Math.ceil(Math.max(p0.y, p1.y, p2.y)) - top + pad;
  const mask = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    mask[y * width + x] = getTriangleCoverage(left + x, top + y, p0, p1, p2);
  }
  compositeMarkingMask(data, metrics, mask, width, height, left, top, fill);
}

function paintHalfFrameMarker(data, metrics, edge, repeat) {
  const label = `${repeat.frameNumber}A`;
  const pixelSize = Math.max(6, Math.round(metrics.edgeTextPixelSize * 0.84));
  const triangleHeight = clamp(
    Math.round(metrics.filmEdgePxPerMmY * 1.45),
    5,
    Math.max(5, metrics.outputHeight - metrics.bottomMarkingY - 1)
  );
  const triangleWidth = Math.max(4, Math.round(metrics.imagePxPerMmX * 1.65));
  const triangleLeft = repeat.halfX - metrics.imagePxPerMmX;
  const triangleTop = metrics.bottomMarkingY + Math.max(0, Math.round((metrics.edgeTextHeight - triangleHeight) / 2));

  if (isHorizontallyVisible(metrics, triangleLeft, triangleWidth)) {
    paintExposedTriangle(
      data,
      metrics,
      { x: triangleLeft, y: triangleTop },
      { x: triangleLeft + triangleWidth, y: triangleTop + triangleHeight / 2 },
      { x: triangleLeft, y: triangleTop + triangleHeight },
      edge.letteringColor
    );
  }

  drawEdgeText(
    data,
    metrics,
    edge,
    label,
    repeat.halfX + Math.round(metrics.imagePxPerMmX * 0.8),
    metrics.bottomMarkingY,
    pixelSize,
    'left'
  );
}

function paintFrameNumberMarker(data, metrics, edge) {
  const pixelSize = metrics.frameNumberPixelSize;
  const textWidth = Math.max(metrics.imagePxPerMmX * 2.2, pixelSize * 2);
  forEachVisibleFrameRepeat(metrics, edge, (repeat) => {
    const label = String(repeat.frameNumber);
    if (isHorizontallyVisible(metrics, repeat.mainX, textWidth)) {
      drawEdgeText(data, metrics, edge, label, repeat.mainX, metrics.topMarkingY, pixelSize, 'left');
      drawEdgeText(data, metrics, edge, label, repeat.mainX, metrics.bottomMarkingY, pixelSize, 'left');
    }
    if (edge.halfFrameMarksEnabled) {
      paintHalfFrameMarker(data, metrics, edge, repeat);
    }
  });
}

function* paintSprocketTextureSmearSteps(data, metrics, sourceImageData, strength = 1) {
  const source = sourceImageData?.data;
  if (!source) return;
  const amount = clamp(Number(strength) || 0, 0, 2);
  if (amount <= 0) return;
  const spread = Math.max(5, Math.round(metrics.holeHeight * 0.58));

  for (const [left, top] of sprocketHoles(metrics)) {
    const isTopRow = top < metrics.bandHeight;
    const bandClip = getSprocketBandClip(metrics, top);
    const rectLeft = Math.max(0, Math.round(left - spread));
    const rectTop = Math.max(bandClip.top, Math.round(top - spread));
    const rectRight = Math.min(metrics.outputWidth, Math.round(left + metrics.holeWidth + spread));
    const rectBottom = Math.min(bandClip.bottom, Math.round(top + metrics.holeHeight + spread));
    // A hole beside none of the picture's columns takes nothing from it.
    if (rectRight <= metrics.sideMargin || rectLeft >= metrics.sideMargin + metrics.sourceWidth) continue;

    for (let y = rectTop; y < rectBottom; y++) {
      for (let x = rectLeft; x < rectRight; x++) {
        const distance = roundedRectDistance(
          x + 0.5,
          y + 0.5,
          left,
          top,
          metrics.holeWidth,
          metrics.holeHeight,
          metrics.holeRadius
        );
        if (distance < 0 || distance > spread) continue;
        const sourceXFloat = x - metrics.sideMargin;
        if (sourceXFloat < 0 || sourceXFloat >= metrics.sourceWidth) continue;
        const sourceX = clampInt(sourceXFloat, 0, metrics.sourceWidth - 1);
        const edgeDistance = isTopRow
          ? Math.max(0, metrics.bandHeight - y)
          : Math.max(0, y - (metrics.bandHeight + metrics.sourceHeight - 1));
        const sourceY = isTopRow
          ? clampInt(edgeDistance, 0, metrics.sourceHeight - 1)
          : clampInt(metrics.sourceHeight - 1 - edgeDistance, 0, metrics.sourceHeight - 1);
        const srcIndex = (sourceY * metrics.sourceWidth + sourceX) * 4;
        const falloff = 1 - distance / spread;
        const grain = clamp(0.68 + smoothNoise(x, y, Math.max(4, Math.round(metrics.holeHeight * 0.4)), 777) * 0.62, 0.45, 1.3);
        const alpha = falloff * falloff * clamp(0.045 + amount * 0.055, 0.03, 0.16) * grain;
        blendChannels(data, (y * metrics.outputWidth + x) * 4, source[srcIndex], source[srcIndex + 1], source[srcIndex + 2], 255, alpha);
      }
      if ((y & 31) === 31) yield;
    }
    yield;
  }
}

function paintPhotoText(data, metrics, edge) {
  const pixelSize = metrics.edgeTextPixelSize;
  const text = edge.text.trim();
  if (!text) return;
  forEachVisibleFrameRepeat(metrics, edge, (frame) => {
    drawEdgeText(
      data,
      metrics,
      edge,
      text,
      frame.mainX + getEdgeFramePitch(metrics) / 2,
      metrics.topTextY,
      pixelSize,
      'center'
    );
  });
}

// ---- Brand styles (edgeMarkingStyles.js) --------------------------------
//
// A style places each marking in perforations along the film from the frame's
// main number and in millimetres in from the film's outer edge. Along the
// film one millimetre is imagePxPerMmX pixels (the perforations' scale);
// across it filmEdgePxPerMmY (the band's). Letters keep their proportions
// against the perforations: where a small preview widens the band beyond its
// physical size, they are narrowed by the ratio of the two.

// A marking whose mask is built in steps: run at once outside a stepped compose.
function deferStyledMarking(build) {
  if (deferredMarkings) {
    deferredMarkings.push({ build });
    return;
  }
  const steps = build();
  let step;
  do { step = steps.next(); } while (!step.done);
  if (step.value) for (const s of compositeMarkingMaskSteps(...step.value)) void s;
}

function markingPad(metrics) {
  return Math.ceil(markingSigma(metrics) * 2.5) + 1;
}

/**
 * The frames whose markings a styled border draws: { x, number } with x the
 * main number's position (pixels from the left of the frame image). One frame
 * per eight perforations, numbered on from the photo's own number; a film
 * that numbers itself more often (Fomapan: every four perforations,
 * `numberEvery`) has a slot per number, counting on by one. `count` is the
 * number before it is kept to 0-99, for markings printed once every so many
 * numbers. A caller that composes several photos on one film names its
 * frames itself (`filmFrames`: each frame's first perforation and number).
 */
export function styledFrameSlots(metrics, edge, style) {
  const perFrame = THIRTY_FIVE_MM_SPROCKET_SPEC.perforationsPerStillFrame;
  const every = style.numberEvery ?? perFrame;
  const slotPitch = every * metrics.pitch;
  let anchor = (metrics.frameStartX ?? metrics.startX) + edgeStyleAnchor(style, edge.text) * metrics.pitch;
  let first0 = edge.frameNumber;
  if (style.framePosition) {
    // A film whose printing repeats over several still frames (Vision3:
    // every 64 perforations): the photo's frame number places it along the
    // film, eight perforations a frame, so frame after frame shows the
    // part of the cycle that falls beside it; `count` counts the cycles.
    const position = perFrame * Math.max(0, Math.round(Number(edge.frameNumber) || 0));
    anchor -= (position % every) * metrics.pitch;
    first0 = Math.floor(position / every);
  }
  // Far enough on both sides for a marking that starts off the frame and
  // runs into it; a style whose markings sit further than the next frame
  // from their number reaches back that much more.
  const farthest = Math.max(0, ...style.elements.map((element) => element.at ?? 0));
  const reachBack = (9 + Math.max(0, farthest - 8)) * metrics.pitch, reach = 9 * metrics.pitch;
  const first = Math.floor((0 - reachBack - anchor) / slotPitch);
  const last = Math.ceil((metrics.outputWidth + reach - anchor) / slotPitch);
  // A film whose odd numbers sit nearer the even ones before them than after
  // (Fomapan 200: 3.5 and 4.5 perforations in turn, `oddNumberShiftByStock`).
  const shift = style.oddNumberShiftByStock?.[String(edge.text || '').trim().toUpperCase()] ?? 0;
  const perfOf = (count) => every * count + (shift && Math.abs(count) % 2 === 1 ? shift : 0);
  const slots = [];
  for (let k = first; k <= last; k++) {
    const count = first0 + k;
    slots.push({ x: anchor + (perfOf(count) - every * first0) * metrics.pitch, number: clampInt(count, 0, 99), count, perf: perfOf(count), nextPerf: perfOf(count + 1) });
  }
  return slots;
}

// A marking printed once every `every` numbers, on the numbers that leave
// `onNumber` (Fomapan's name, speed and batch every 24 numbers).
function isOnRepeat(element, slot) {
  if (!element.every) return true;
  const count = Math.round(slot.count ?? slot.number);
  return ((count % element.every) + element.every) % element.every === (element.onNumber ?? 0);
}

// Where a marking falls beside one numbered frame, in perforations from its
// number. Most markings are locked to the numbers: once, at `at`. A film
// that prints its name and code on cycles of its own (Rollei Retro: the
// name every 14 perforations, the code every 28; Fomapan 200's group every
// 40: `cyclePerf`) has them at `at` + k cycles along the film from number
// 0's place; a slot draws those that start between its number and the next
// (eight perforations a frame, or the film's own number pitch).
function cycleOffsets(element, slot, at) {
  const cycle = element.cyclePerf;
  if (!cycle) return [at];
  const base = slot.perf ?? 8 * Math.round(slot.count ?? slot.number);
  const end = slot.nextPerf ?? base + 8;
  const offsets = [];
  for (let k = Math.ceil((base - at) / cycle); at + k * cycle < end; k++) offsets.push(at + k * cycle - base);
  return offsets;
}

// The words `[from, to)` of a text, for a style that prints them apart.
function textWords(text, element) {
  if (!element.words) return text;
  return String(text || '').trim().split(/\s+/).slice(element.words[0], element.words[1]).join(' ');
}

function styledBand(metrics, element) {
  const sY = metrics.filmEdgePxPerMmY;
  const [near, far] = element.from;
  const height = (far - near) * sY;
  const top = element.edge === 'top' ? near * sY : metrics.outputHeight - far * sY;
  const shift = metrics.natural ? metrics.natural.filmShiftY + metrics.natural.slotShiftY : 0;
  if (!shift) return { top, height };
  // The print a little higher or lower, never off a film edge it kept to.
  return { top: clamp(top + shift, Math.min(top, 0), Math.max(top, metrics.outputHeight - height)), height };
}

// The length of a styled text in pixels, from the advances styledText sets it
// with. A font chosen in the panel is taken to run as long.
function styledTextLength(metrics, element, text) {
  const { height: capPx } = styledBand(metrics, element);
  const xScale = Math.min(1, metrics.imagePxPerMmX / Math.max(1e-6, metrics.filmEdgePxPerMmY));
  const set = element.glyphs;
  const digitScale = element.digitWidth ? element.digitWidth / edgeGlyphAdvance(set, '0') : 1;
  const tracking = (element.tracking ?? 0.2) * capPx * xScale;
  const wordGap = (element.wordSpace ?? 0.6) * capPx * xScale;
  let length = 0;
  for (const char of Array.from(edgeGlyphText(set, String(text || '').trim()))) {
    if (char === ' ') { length += wordGap - tracking; continue; }
    const widthScale = (/[0-9]/.test(char) ? digitScale : (element.letterWidth ?? 1)) * xScale;
    length += (edgeGlyphAdvance(set, char, widthScale) || 0.7 * xScale) * capPx + tracking;
  }
  return length;
}

// Where a key number's bar code goes when the text is longer than the film's
// own ("EJ 07 7020"): the bar code keeps its distance and moves along, up to
// the next print; past that the key number is set narrower. The hyphens the
// bar code then reaches are left out. A stock's own text changes nothing.
const KEY_NUMBER_GAP_PERF = 0.3;
function keyNumberFits(metrics, edge, style) {
  const fits = new Map();
  const text = String(edge.text || '').trim();
  const elements = style.elements;
  if (!text || !elements.some((element) => element.kind === 'keyNumber')) return fits;
  const cycle = style.numberEvery || 8;
  const blocked = [];
  elements.forEach((element, index) => {
    const bar = elements[index + 1];
    if (element.kind !== 'keyNumber' || bar?.kind !== 'barcode') return;
    const lengthOf = (prefix) => styledTextLength(metrics, element, `${prefix} 0000${element.suffix || ''}`) / metrics.pitch;
    const length = lengthOf(text);
    const gap = clamp(bar.at - element.at - lengthOf(style.text), 0, KEY_NUMBER_GAP_PERF);
    let shift = Math.max(0, element.at + length + gap - bar.at);
    if (!shift) return;
    const next = elements.filter((other) => (other.kind === 'code' || other.kind === 'keyNumber') && other.at > bar.at).map((other) => other.at);
    const limit = Math.max(0, Math.min(...next, cycle + elements.find((other) => other.kind === 'keyNumber').at) - KEY_NUMBER_GAP_PERF - bar.lengthPerf - bar.at);
    if (shift > limit) {
      fits.set(element, { squeeze: Math.max(0.3, (bar.at + limit - gap - element.at) / length) });
      shift = limit;
    }
    fits.set(bar, { shift });
    blocked.push([element.at, bar.at + shift + bar.lengthPerf + KEY_NUMBER_GAP_PERF]);
  });
  for (const element of elements) {
    if (element.kind === 'dash' && blocked.some(([from, to]) => element.at > from && element.at < to)) fits.set(element, { hidden: true });
  }
  return fits;
}

function styledText(data, metrics, edge, element, text, x, fill, cache, brand = '') {
  const label = String(text || '').trim();
  if (!label) return;
  const { top, height: capPx } = styledBand(metrics, element);
  if (capPx < 1) return;
  // `squeeze`: a key number too long for its place, set narrower (keyNumberFits).
  const xScale = Math.min(1, metrics.imagePxPerMmX / Math.max(1e-6, metrics.filmEdgePxPerMmY)) * (element.squeeze ?? 1);
  if (edge.fontStyle !== 'edgePixel') {
    // A canvas font chosen in the panel: its capitals are about 0.72 of the font size.
    if (drawCanvasText(data, metrics, label, x, top - capPx * 0.08, capPx / 0.72, fill, 'left', edge.fontStyle, edge.fontFamily)) return;
  }
  const set = element.glyphs;
  // `mixedCase`: a film that prints lower case (Bergger's "Pancro400") keeps
  // the case of the text when the set has every letter in it.
  const exactCase = Boolean(element.mixedCase) && Array.from(label).every((char) => edgeGlyphAdvance(set, char) > 0);
  if (!exactCase && !hasEdgeGlyphs(set, label)) {
    // Letters the style has no shape for (CJK and other scripts): the pixel font.
    drawBitmapText(data, metrics, label, x, top, capPx / 7, fill, 'left', edge.fontLocale);
    return;
  }
  // `romanNumerals: false`: a film that spells its II as two letters (Phoenix II).
  const chars = Array.from(exactCase ? label : element.romanNumerals === false ? String(label || '').toUpperCase() : edgeGlyphText(set, label));
  const digitScale = element.digitWidth ? element.digitWidth / edgeGlyphAdvance(set, '0') : 1;
  const tracking = (element.tracking ?? 0.2) * capPx * xScale;
  const wordGap = (element.wordSpace ?? 0.6) * capPx * xScale;
  // Kodak sets its name further apart from the stock than the stock's words
  // from each other ("KODAK  GC 400", "GC 400  KODAK").
  const brandGap = (element.brandGap ?? element.wordSpace ?? 0.6) * capPx * xScale;
  const words = chars.join('').split(' ');
  const firstSpace = brand && words[0] === brand ? chars.indexOf(' ') : -1;
  const lastSpace = brand && words.length > 1 && words[words.length - 1] === brand ? chars.lastIndexOf(' ') : -1;
  const pad = markingPad(metrics);
  // Characters set at a fixed pitch along the film (Fomapan's speed and
  // batch digits, one every so many perforations), left edge to left edge.
  const charPitch = element.pitchPerf ? element.pitchPerf * metrics.pitch : 0;
  // Harman prints the "-11" of an emulsion code smaller, on the same
  // baseline ("3446-11"): `suffixScale` sizes the characters from the hyphen on.
  const suffixAt = element.suffixScale ? chars.indexOf('-') : -1;
  deferStyledMarking(function* () {
    const placed = [];
    let pen = 0;
    for (let i = 0; i < chars.length; i++) {
      const char = chars[i];
      if (charPitch) pen = i * charPitch;
      if (char === ' ') { if (!charPitch) pen += (i === firstSpace || i === lastSpace ? brandGap : wordGap) - tracking; continue; }
      const small = suffixAt >= 0 && i >= suffixAt;
      const cap = small ? capPx * element.suffixScale : capPx;
      const widthScale = (/[0-9]/.test(char) ? digitScale : (element.letterWidth ?? 1)) * xScale;
      const key = `${set}\0${char}\0${cap.toFixed(3)}\0${element.stroke}\0${widthScale.toFixed(4)}`;
      let glyph = cache.get(key);
      if (!glyph) {
        glyph = yield* rasterizeEdgeGlyphSteps(set, char, { capPx: cap, stroke: element.stroke, widthScale });
        cache.set(key, glyph);
        yield;
      }
      placed.push([Math.round(pen), glyph, small ? Math.round(capPx - cap) : 0]);
      pen += glyph.advance + (small ? tracking * element.suffixScale : tracking);
    }
    if (!placed.length) return null;
    const left = Math.round(x) - 1 - pad, maskTop = Math.round(top) - 1 - pad;
    const width = Math.ceil(pen) + 2 + pad * 2, height = Math.ceil(capPx) + 2 + pad * 2;
    const mask = new Float32Array(width * height);
    for (const [offset, glyph, drop] of placed) {
      for (let y = 0; y < glyph.height && y + drop + pad < height; y++) {
        const row = (y + drop + pad) * width + offset + pad, src = y * glyph.width;
        for (let gx = 0; gx < glyph.width; gx++) {
          const v = glyph.mask[src + gx];
          if (v > mask[row + gx]) mask[row + gx] = v;
        }
      }
    }
    return [data, metrics, mask, width, height, left, maskTop, fill];
  });
}

function styledShape(data, metrics, element, x, fill, draw, widthUnits) {
  const { top, height } = styledBand(metrics, element);
  if (height < 1) return;
  const pad = markingPad(metrics);
  deferStyledMarking(function* () {
    const shape = rasterizeEdgeShape(draw, widthUnits, { capPx: height, stroke: element.stroke ?? 0.14 });
    yield;
    const width = shape.width + pad * 2, maskHeight = shape.height + pad * 2;
    const mask = new Float32Array(width * maskHeight);
    for (let y = 0; y < shape.height; y++) mask.set(shape.mask.subarray(y * shape.width, (y + 1) * shape.width), (y + pad) * width + pad);
    return [data, metrics, mask, width, maskHeight, Math.round(x) - 1 - pad, Math.round(top) - 1 - pad, fill];
  });
}

function styledDx(data, metrics, edge, style, x, frameNumber, half) {
  const geometry = style.dxGeometry;
  const modulePitch = Math.max(1, geometry.moduleMm * metrics.imagePxPerMmX);
  const blockHeight = Math.max(1, geometry.rowMm * metrics.filmEdgePxPerMmY);
  // The DX code is printed to the film's edge; with natural film it moves up
  // with the film, never off it.
  const base = metrics.outputHeight - blockHeight * 2;
  const top = metrics.natural ? Math.min(base, base + metrics.natural.filmShiftY) : base;
  // On film the bars of neighbouring modules run together into solid blocks.
  paintDxSequence(data, metrics, edge, x, top, modulePitch, modulePitch * (geometry.barFill ?? 1.02), blockHeight, blockHeight, half, frameNumber);
}

function paintStyledEdgeMarkings(data, metrics, edge, style) {
  const fill = edge.letteringColor;
  const sX = metrics.imagePxPerMmX, pitch = metrics.pitch;
  if (style.inkDensity) metrics.styleInkDensity = style.inkDensity;
  // On a strip each frame carries its own number; a film that numbers
  // itself more often than once a frame (Fomapan) counts on along the film
  // from the strip's first picture, whatever the camera's frames.
  const slots = !metrics.filmFrames
    ? styledFrameSlots(metrics, edge, style)
    : style.numberEvery
      ? styledFrameSlots(metrics, { frameNumber: metrics.filmFrames[1].number, text: edge.text }, style)
      : metrics.filmFrames.map((frame) => ({ x: frame.x + edgeStyleAnchor(style, edge.text) * metrics.pitch, number: clampInt(frame.number, 0, 99) }));
  const cache = new Map();
  const halfMarks = edge.frameNumberEnabled && edge.halfFrameMarksEnabled;
  const natural = metrics.natural;
  const fits = keyNumberFits(metrics, edge, style);
  for (const slot of slots) {
    if (natural) {
      // The printer's place against the holes on this roll, and its band beside this frame.
      slot.x += natural.printShiftX;
      natural.slotShiftY = printSlotShiftMm(natural.roll, slot.count ?? slot.number) * metrics.filmEdgePxPerMmY;
    }
    for (const element of style.elements) {
      // A stock that prints a marking somewhere else (Fujicolor C200's "200").
      const at = element.atByStock?.[String(edge.text).trim().toUpperCase()] ?? element.at;
      for (const offset of cycleOffsets(element, slot, at)) {
        const fit = fits.get(element);
        if (fit?.hidden) continue;
        const x = slot.x + (offset + (fit?.shift ?? 0)) * pitch;
        // Nothing a style prints is longer than 30 mm.
        if (x > metrics.outputWidth || x < -30 * sX) continue;
        // A marking printed every other frame.
        if (element.parity && (Math.abs(slot.number) % 2 === 0) !== (element.parity === 'even')) continue;
        if (!isOnRepeat(element, slot)) continue;
        // A marking only some stocks print, or that some stocks print otherwise
        // (Kentmere's "K 400" and "KENTMERE PAN 400" in letters of two sizes).
        if (element.onlyStocks || element.exceptStocks) {
          const stock = String(edge.text || '').trim().toUpperCase();
          if (element.onlyStocks && !element.onlyStocks.includes(stock)) continue;
          if (element.exceptStocks?.includes(stock)) continue;
        }
        switch (element.kind) {
          case 'number':
            if (edge.frameNumberEnabled) styledText(data, metrics, edge, element, String(slot.number), x, fill, cache);
            break;
          case 'halfNumber':
            if (halfMarks) styledText(data, metrics, edge, element, `${slot.number}A`, x, fill, cache);
            break;
          case 'code': {
            // An emulsion code printed with the text, when the style knows it for
            // this text; one of several where rolls differ, the same on a whole roll.
            const code = edgeStyleCode(style, edge.text, edge.rollSeed);
            if (edge.textEnabled && code) styledText(data, metrics, edge, element, textWords(code, element), x, fill, cache);
            break;
          }
          case 'stripes': {
            // Coloured lines along the perforation rows (Fujicolor), by stock.
            // They are brand marks: shown with the text switch.
            const stripes = edge.textEnabled ? style.stripes?.[String(edge.text).trim().toUpperCase()] || [] : [];
            const sY = metrics.filmEdgePxPerMmY;
            for (const stripe of stripes) {
              // One mask per perforation row: a mask spanning both rows of a
              // 60 MP frame was some 90 million pixels, most of them empty.
              for (const row of stripe.rows) {
                const rects = [];
                const middle = (row === 'top' ? metrics.topY : metrics.bottomY) + metrics.holeHeight / 2;
                const centre = middle + (row === 'top' ? 1 : -1) * stripe.offsetMm * sY;
                const height = Math.max(1, stripe.widthMm * sY);
                for (let k = 0; k * stripe.period < 8; k++) {
                  const a = slot.x + (stripe.on[0] + k * stripe.period) * pitch, b = slot.x + (stripe.on[1] + k * stripe.period) * pitch;
                  if (b < 0 || a > metrics.outputWidth) continue;
                  rects.push([a, centre - height / 2, b - a, height]);
                }
                paintMarkingRectangles(data, metrics, rects, sanitizeColor(stripe.color, fill));
              }
            }
            break;
          }
          case 'keyNumber': {
            // Kodak's KeyKode key number: the roll's prefix (the text), a count
            // that goes up by one every cycle, then the element's suffix
            // ("•", "+32 •"). A brand print: shown with the text switch.
            if (!edge.textEnabled || !String(edge.text || '').trim()) break;
            const base = style.keyCounts?.[String(edge.text).trim().toUpperCase()] ?? 0;
            const count = String(((base + (slot.count ?? slot.number)) % 10000 + 10000) % 10000).padStart(4, '0');
            styledText(data, metrics, edge, fit?.squeeze ? { ...element, squeeze: fit.squeeze } : element, `${String(edge.text).trim()} ${count}${element.suffix || ''}`, x, fill, cache);
            break;
          }
          case 'barcode': {
            // A machine-readable bar code beside the key number, drawn with
            // the DX switch: bars and spaces of one to four modules from a
            // pattern seeded by the text and count (not a decodable code).
            if (!edge.dxEnabled) break;
            const { top, height } = styledBand(metrics, element);
            const modules = element.modules ?? 123, length = element.lengthPerf * pitch, unit = length / modules;
            let seed = 2166136261;
            for (const ch of `${edge.text}|${slot.count ?? slot.number}|${element.at}`) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
            const rects = [];
            let m = 0, bar = true;
            while (m < modules) {
              seed = Math.imul(seed ^ (seed >>> 15), 2246822519) >>> 0;
              const width = Math.min(modules - m, 1 + (seed % 4));
              if (bar) rects.push([x + m * unit, top, width * unit, height]);
              m += width; bar = !bar;
            }
            paintMarkingRectangles(data, metrics, rects, fill);
            break;
          }
          case 'dash': {
            // Kodak's frame-index hyphen.
            if (!edge.frameNumberEnabled) break;
            const { top, height } = styledBand(metrics, element);
            paintMarkingRectangles(data, metrics, [[x, top, element.lengthMm * sX, Math.max(1, height)]], fill);
            break;
          }
          case 'label':
            if (element.always ? edge.textEnabled : halfMarks) styledText(data, metrics, edge, element, element.value, x, fill, cache);
            break;
          case 'text':
            if (edge.textEnabled) styledText(data, metrics, edge, element, textWords(edgeTextForFrame(style, edge.text, slot.number), element), x, fill, cache, style.brand);
            break;
          case 'dx':
            if (edge.dxEnabled) styledDx(data, metrics, edge, style, x, slot.number, element.half);
            break;
          case 'arrow': {
            if (!halfMarks) break;
            // Kodak: a thin shaft and a solid head, pointing to the higher numbers.
            const { top, height } = styledBand(metrics, element);
            const length = element.lengthMm * sX, head = Math.min(length, element.headMm * sX);
            const shaft = Math.max(1, element.shaftMm * metrics.filmEdgePxPerMmY);
            const middle = top + height / 2;
            paintMarkingRectangles(data, metrics, [[x, middle - shaft / 2, length - head * 0.9, shaft]], fill);
            paintExposedTriangle(data, metrics, { x: x + length - head, y: top }, { x: x + length, y: middle }, { x: x + length - head, y: top + height }, fill);
            break;
          }
          case 'triangle': {
            if (!halfMarks) break;
            // Ilford: a solid triangle pointing to the higher numbers.
            const { top, height } = styledBand(metrics, element);
            const length = element.lengthMm * sX;
            if (element.steps) {
              // Harman's wedge: blocks of falling height, centred on one line,
              // each `lengthMm / steps` long, the last one the needle's start.
              const step = length / element.steps.length, middle = top + height / 2;
              paintMarkingRectangles(data, metrics, element.steps.map((f, i) => [x + i * step, middle - height * f / 2, step, Math.max(1, height * f)]), fill);
              break;
            }
            paintExposedTriangle(data, metrics, { x, y: top }, { x: x + length, y: top + height / 2 }, { x, y: top + height }, fill);
            // AgfaPhoto APX: a thin needle runs on from the tip.
            if (element.needleMm) {
              const needle = Math.max(1, element.needleWidthMm * metrics.filmEdgePxPerMmY);
              paintMarkingRectangles(data, metrics, [[x + length * 0.8, top + height / 2 - needle / 2, length * 0.2 + element.needleMm * sX, needle]], fill);
            }
            break;
          }
          case 'outlineArrow': {
            if (!halfMarks) break;
            const { height } = styledBand(metrics, element);
            if (height >= 1) styledShape(data, metrics, element, x, fill, fujiOutlineArrow, element.lengthMm * sX / height);
            break;
          }
          default:
            break;
        }
      }
    }
  }
}

function paintEdgeMarkings(data, metrics, edge) {
  // A brand style draws its own layout; custom (and every setting saved
  // before styles existed) draws the markings below, unchanged.
  const style = edgeMarkingStyle(edge.style === EDGE_STYLE_AUTO ? EDGE_STYLE_PLAIN : edge.style);
  if (style) {
    paintStyledEdgeMarkings(data, metrics, edge, style);
    return;
  }
  if (edge.textEnabled) paintPhotoText(data, metrics, edge);
  if (edge.dxEnabled) paintDxEdgeCode(data, metrics, edge);
  if (edge.frameNumberEnabled) paintFrameNumberMarker(data, metrics, edge);
}

// ---- Neighbouring frames -------------------------------------------------
//
// With `edgeMarkings.neighbourFrames` the frame image is wider: past the
// picture the film runs on by the gap between two frames and a sliver of
// each neighbour (`neighbourGap`, `neighbourWidth`), and `options.neighbourFrames`
// ({ previous, next }) gives the photos before and after, each an ImageData
// or the part of one that neighbourFrameEdges keeps. They are turned into the
// gate as a strip turns its pictures (a quarter clockwise when their
// orientation differs from the photo's), scaled to the picture's 24 mm and set
// against the gap; a side without one is film. They are copied in with the
// photo, after everything else, so nothing of the border touches them.

function neighbourPicture(input) {
  if (!input) return null;
  if (Array.isArray(input.parts)) {
    const parts = input.parts.filter((part) => part?.imageData?.data && part.imageData.width > 0 && part.imageData.height > 0);
    return parts.length && input.width > 0 && input.height > 0 ? { width: input.width, height: input.height, parts } : null;
  }
  return input.data && input.width > 0 && input.height > 0
    ? { width: input.width, height: input.height, parts: [{ imageData: input, left: 0, top: 0 }] }
    : null;
}

/**
 * What a neighbour needs of a photo: the two ends of its long side, as deep
 * as a sliver reaches into it (NEIGHBOUR_FRAME_SLIVER_MM of its 24 mm short
 * side, the natural film's wander and a few pixels for the resampling), all four sides of a square
 * one. A part of `imageData` the compose reads like the whole photo:
 * { width, height, parts: [{ imageData, left, top }] }, copies of its pixels.
 */
export function neighbourFrameEdges(imageData) {
  const { width, height } = imageData;
  const short = Math.min(width, height), long = Math.max(width, height);
  // With natural film the gap between two frames follows the camera's
  // advance, so a sliver can reach deeper by the two frames' wander.
  const reachMm = NEIGHBOUR_FRAME_SLIVER_MM + 2 * NATURAL_FILM.phaseFrameMm;
  const depth = Math.ceil(short * reachMm / THIRTY_FIVE_MM_SPROCKET_SPEC.stillFrameHeightMm) + 4;
  const crop = (left, top, w, h) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) data.set(imageData.data.subarray(((top + y) * width + left) * 4, ((top + y) * width + left + w) * 4), y * w * 4);
    return { imageData: new ImageData(data, w, h), left, top };
  };
  if (depth * 2 >= long) return { width, height, parts: [crop(0, 0, width, height)] };
  const parts = [];
  if (width >= height) parts.push(crop(0, 0, depth, height), crop(width - depth, 0, depth, height));
  if (height >= width) parts.push(crop(0, 0, width, depth), crop(0, height - depth, width, depth));
  return { width, height, parts };
}

// A neighbour turned a quarter clockwise, its parts with it.
function* rotateNeighbourPictureSteps(picture) {
  const parts = [];
  for (const part of picture.parts) {
    const imageData = yield* rotateImageData90Steps(part.imageData);
    parts.push({ imageData, left: picture.height - part.top - part.imageData.height, top: part.left });
  }
  return { width: picture.height, height: picture.width, parts };
}

// Source pixels and weights of each of `count` output pixels starting at
// `start` (output pixels from the picture's edge), the picture `scale` times
// its size: linear between the two nearest when enlarging, the area each
// covers when reducing. At scale 1 on whole pixels each is one source pixel.
function resampleTaps(count, start, scale, size) {
  const taps = [];
  for (let i = 0; i < count; i++) {
    if (scale >= 1) {
      const centre = clamp((start + i + 0.5) / scale - 0.5, 0, size - 1);
      const first = Math.floor(centre), t = centre - first;
      taps.push(t > 0 && first + 1 < size ? [first, 1 - t, first + 1, t] : [first, 1]);
    } else {
      const from = clamp((start + i) / scale, 0, size), to = clamp((start + i + 1) / scale, 0, size);
      const tap = [];
      for (let p = Math.floor(from); p < Math.ceil(to); p++) {
        const w = Math.min(to, p + 1) - Math.max(from, p);
        if (w > 0) tap.push(p, w / Math.max(1e-9, to - from));
      }
      taps.push(tap.length ? tap : [clampInt(from, 0, size - 1), 1]);
    }
  }
  return taps;
}

// The visible part of one neighbour: `width` x sourceHeight pixels to go at
// column `left` of the frame image. The picture's columns `firstColumn` on
// (in pixels of its scaled size).
function* resampleNeighbourSteps(picture, left, width, firstColumn, metrics) {
  const height = metrics.sourceHeight, scale = height / picture.height;
  const columns = resampleTaps(width, firstColumn, scale, picture.width);
  const rows = resampleTaps(height, 0, scale, picture.height);
  // The part that holds every column read (the edges hold all a sliver needs).
  let lo = picture.width, hi = 0;
  for (const tap of columns) for (let k = 0; k < tap.length; k += 2) { lo = Math.min(lo, tap[k]); hi = Math.max(hi, tap[k]); }
  const part = picture.parts.find((p) => p.left <= lo && p.left + p.imageData.width > hi && p.top === 0 && p.imageData.height >= picture.height)
    || picture.parts[0];
  const src = part.imageData.data, partWidth = part.imageData.width, partHeight = part.imageData.height;
  const out = new Uint8ClampedArray(width * height * 4);
  const horizontal = new Float32Array(width * 4);
  for (let y = 0; y < height; y++) {
    horizontal.fill(0);
    const rowTap = rows[y];
    for (let r = 0; r < rowTap.length; r += 2) {
      const sy = clampInt(rowTap[r] - part.top, 0, partHeight - 1), wy = rowTap[r + 1];
      for (let x = 0; x < width; x++) {
        const tap = columns[x];
        for (let k = 0; k < tap.length; k += 2) {
          const si = (sy * partWidth + clampInt(tap[k] - part.left, 0, partWidth - 1)) * 4, w = tap[k + 1] * wy;
          horizontal[x * 4] += src[si] * w;
          horizontal[x * 4 + 1] += src[si + 1] * w;
          horizontal[x * 4 + 2] += src[si + 2] * w;
          horizontal[x * 4 + 3] += src[si + 3] * w;
        }
      }
    }
    out.set(horizontal, y * width * 4);
    if ((y & 31) === 31) yield;
  }
  return new ImageData(out, width, height);
}

// Each neighbour's visible pixels: [{ left, imageData }], none for a side
// without a picture.
function* neighbourSliversSteps(metrics, frames, natural = null) {
  const slivers = [];
  if (!metrics.neighbourWidth || !frames) return slivers;
  for (const side of ['previous', 'next']) {
    let picture = neighbourPicture(frames[side]);
    if (!picture) continue;
    if (picture.width !== picture.height && picture.height > picture.width) picture = yield* rotateNeighbourPictureSteps(picture);
    const scaledWidth = picture.width * metrics.sourceHeight / picture.height;
    // On real film the gap between two frames is the camera's advance: each
    // frame sits a little apart from its place against the holes.
    let gap = metrics.neighbourGap;
    if (natural) {
      const roll = metrics.natural.roll, other = naturalFrame(roll, natural.number + (side === 'previous' ? -1 : 1));
      gap = Math.max(1, gap + Math.round((side === 'previous' ? natural.phaseMm - other.phaseMm : other.phaseMm - natural.phaseMm) * metrics.imagePxPerMmX));
    }
    let left, right, firstColumn;
    if (side === 'previous') {
      right = metrics.sideMargin - gap;
      left = Math.max(0, Math.round(right - scaledWidth));
      firstColumn = left - (right - scaledWidth);
    } else {
      left = metrics.sideMargin + metrics.sourceWidth + gap;
      right = Math.min(metrics.outputWidth, Math.round(left + scaledWidth));
      firstColumn = 0;
    }
    if (right - left < 1) continue;
    slivers.push({ side, left, imageData: yield* resampleNeighbourSteps(picture, left, right - left, firstColumn, metrics) });
  }
  return slivers;
}

// The same metrics for a picture at `left`, `imageData.width` wide: the
// photo's own copy and smear steps place and sample a neighbour with them.
function neighbourMetrics(metrics, sliver) {
  return { ...metrics, sideMargin: sliver.left, sourceWidth: sliver.imageData.width };
}

// ---- Natural film (naturalFilm.js) ---------------------------------------
//
// With `edgeMarkings.natural` above 0 the border takes the irregularities
// measured on real negatives: the film sits a little off the camera's gate
// (along it and across it, a camera's amount and each frame's own), the
// perforations have KS's round corners and a few microns of error, the edge
// print drifts and its density varies, and the gate's soft edge with round
// corners falls on the picture's outer edge, never deeper than
// NATURAL_FILM.gateBandMm. At 0 none of this runs.

// The holes, markings and film moved against the picture: `frame` is
// naturalFrame's. `holeBase` counts the first frame's holes along the film.
function applyNaturalMetrics(metrics, roll, frame, holeBase, { alongFilm = true } = {}) {
  const sX = metrics.imagePxPerMmX, sY = metrics.filmEdgePxPerMmY;
  if (alongFilm) {
    metrics.frameStartX -= Math.round(frame.phaseMm * sX);
    metrics.firstHoleIndex = Math.floor((0 - metrics.frameStartX - metrics.holeWidth) / metrics.pitch);
    metrics.holeCount = Math.max(0, Math.ceil((metrics.outputWidth - metrics.frameStartX) / metrics.pitch) - metrics.firstHoleIndex + 1);
    metrics.startX = metrics.frameStartX + metrics.firstHoleIndex * metrics.pitch;
  }
  // The gate lower on the film moves the holes up against the picture.
  const dy = -frame.offsetYMm * sY;
  metrics.topY += dy;
  metrics.bottomY += dy;
  metrics.holeRadius = Math.max(1, sY * roll.holeRadiusMm);
  // The print is on the film: it moves with the holes, and a little more on
  // this roll (the custom markings' band); never off a film edge it keeps to.
  const shift = dy + roll.printShiftYMm * sY;
  if (metrics.showMarkings) {
    metrics.topTextY = Math.max(Math.min(metrics.topTextY, 0), metrics.topTextY + shift);
    metrics.topMarkingY = Math.max(Math.min(metrics.topMarkingY, 0), metrics.topMarkingY + shift);
    metrics.bottomMarkingY = Math.min(metrics.bottomMarkingY, metrics.bottomMarkingY + shift);
    metrics.bottomDxY = Math.min(metrics.bottomDxY, metrics.bottomDxY + dy);
  }
  metrics.natural = {
    roll,
    holeBase,
    // Where the frame's first hole lies along the film, for the print's density.
    filmMm: frame.number * THIRTY_FIVE_MM_SPROCKET_SPEC.perforationsPerStillFrame * THIRTY_FIVE_MM_SPROCKET_SPEC.perforationPitchMm,
    printShiftX: Math.round(roll.printShiftXMm * sX),
    filmShiftY: dy,
    slotShiftY: 0
  };
}

// The four strips of a picture's edge the gate can reach, as rectangles of the output.
function gateBandRects(left, top, width, height, depth) {
  if (depth <= 0) return [];
  const d = Math.min(depth, Math.floor(height / 2), Math.floor(width / 2));
  return [
    { left, top, width, height: d },
    { left, top: top + height - d, width, height: d },
    { left, top: top + d, width: d, height: height - 2 * d },
    { left: left + width - d, top: top + d, width: d, height: height - 2 * d }
  ];
}

// A picture into the output at (left, top) with the gate's shadow over its
// outer band (`mask`, gateMask's): film and picture mixed in whole steps of
// 1/255 there, the picture's own pixels everywhere deeper. Without the
// picture (`includePhoto` false: the display's background), the band is the
// film with the gate's share as its alpha and the rest is clear.
function* copyPictureWithGateSteps(data, outputWidth, imageData, left, top, mask, includePhoto = true) {
  const width = imageData.width, height = imageData.height, src = imageData.data;
  const depth = Math.min(mask.depth, Math.floor(height / 2), Math.floor(width / 2));
  const rowBytes = width * 4, chunk = rowsPerStep(rowBytes);
  const blend = (x, y) => {
    const a = mask.film(x, y);
    const o = ((top + y) * outputWidth + left + x) * 4, i = (y * width + x) * 4;
    if (!includePhoto) {
      if (a === 0) { data[o] = data[o + 1] = data[o + 2] = data[o + 3] = 0; } else data[o + 3] = a;
      return;
    }
    if (a === 0) { data[o] = src[i]; data[o + 1] = src[i + 1]; data[o + 2] = src[i + 2]; data[o + 3] = src[i + 3]; return; }
    const keep = 255 - a;
    data[o] = Math.round((src[i] * keep + data[o] * a) / 255);
    data[o + 1] = Math.round((src[i + 1] * keep + data[o + 1] * a) / 255);
    data[o + 2] = Math.round((src[i + 2] * keep + data[o + 2] * a) / 255);
    data[o + 3] = Math.round((src[i + 3] * keep + data[o + 3] * a) / 255);
  };
  for (let y = 0; y < height; y++) {
    if (y < depth || y >= height - depth) {
      for (let x = 0; x < width; x++) blend(x, y);
      if ((y & 7) === 7) yield;
    } else {
      for (let x = 0; x < depth; x++) blend(x, y);
      const from = y * rowBytes + depth * 4, to = y * rowBytes + (width - depth) * 4;
      const at = ((top + y) * outputWidth + left + depth) * 4;
      if (includePhoto) data.set(src.subarray(from, to), at); else data.fill(0, at, at + (to - from));
      for (let x = width - depth; x < width; x++) blend(x, y);
    }
    if (y % chunk === chunk - 1) yield;
  }
}

/**
 * The gate's share of film at each pixel of the photo rectangle of a frame
 * composed with `options`: { x, y, width, height, depth, film(x, y) } in the
 * frame's coordinates, or null without natural film. For a display that
 * puts the photo into a background composed apart (sprocketFrameCache):
 * mixing as composeSprocketFrame does gives its bytes.
 */
export function naturalGateOf(width, height, options = {}) {
  const edge = getComposeEdgeMarkings(options);
  const roll = naturalRoll(edge);
  if (!roll) return null;
  const portrait = Number(height) > Number(width);
  const metrics = getSprocketFrameMetrics(portrait ? height : width, portrait ? width : height, { edgeMarkings: edge });
  const mask = gateMask(roll, edge.frameNumber, metrics.sourceWidth, metrics.sourceHeight, metrics.imagePxPerMmX);
  if (!portrait) return { x: metrics.sideMargin, y: metrics.bandHeight, width: metrics.sourceWidth, height: metrics.sourceHeight, depth: mask.depth, film: mask.film };
  // The frame is composed turned a quarter clockwise and turned back.
  const w = metrics.sourceWidth;
  return { x: metrics.bandHeight, y: metrics.sideMargin, width: metrics.sourceHeight, height: w, depth: mask.depth, film: (x, y) => mask.film(w - 1 - y, x) };
}

// A frame in steps: the same passes in the same order, each long one yielding
// between rows, holes or markings, so a caller can let the page breathe
// between steps (composeSprocketFrameAsync) or run them through at once.
function* createSprocketFrameSteps(imageData, options = {}, { includePhoto = true } = {}) {
  if (!imageData || !imageData.data || !imageData.width || !imageData.height) {
    throw new Error('ImageData is required to compose sprocket holes.');
  }

  const edge = getComposeEdgeMarkings(options);
  const metrics = getSprocketFrameMetrics(imageData.width, imageData.height, { edgeMarkings: edge });
  metrics.edgeOverexposureStrength = edge.overexposureStrength;
  metrics.edgeOverexposed = edge.overexposedSprockets;
  const filmColor = sanitizeColor(options.filmColor, DEFAULT_FILM_COLOR);
  const holeColor = options.transparentHoles === true
    ? [0, 0, 0, 0]
    : sanitizeColor(options.holeColor ?? edge.holeColor, DEFAULT_HOLE_COLOR);
  const roll = naturalRoll(edge);
  let gates = null, frame = null;
  if (roll) {
    frame = naturalFrame(roll, edge.frameNumber);
    applyNaturalMetrics(metrics, roll, frame, frame.number * THIRTY_FIVE_MM_SPROCKET_SPEC.perforationsPerStillFrame);
  }
  const neighbours = yield* neighbourSliversSteps(metrics, edge.neighbourFrames ? options.neighbourFrames : null, roll && frame);
  const output = new Uint8ClampedArray(metrics.outputWidth * metrics.outputHeight * 4);

  if (roll) {
    // The gate over the photo and over each neighbour (its cut side is no gate).
    gates = [{ left: metrics.sideMargin, top: metrics.bandHeight, imageData, mask: gateMask(roll, frame.number, metrics.sourceWidth, metrics.sourceHeight, metrics.imagePxPerMmX) }];
    for (const sliver of neighbours) {
      const previous = sliver.side === 'previous';
      gates.push({ left: sliver.left, top: metrics.bandHeight, imageData: sliver.imageData,
        mask: gateMask(roll, frame.number + (previous ? -1 : 1), sliver.imageData.width, sliver.imageData.height, metrics.imagePxPerMmX, [true, previous, true, !previous]) });
    }
  }
  yield* fillFilmBaseSteps(output, metrics, filmColor, [], gates ? gates.flatMap((g) => gateBandRects(g.left, g.top, g.imageData.width, g.imageData.height, g.mask.depth)) : []);

  if (edge.overexposedSprockets) {
    yield* paintSprocketTextureSmearSteps(output, metrics, imageData, edge.overexposureStrength);
    for (const sliver of neighbours) yield* paintSprocketTextureSmearSteps(output, neighbourMetrics(metrics, sliver), sliver.imageData, edge.overexposureStrength);
    yield* paintOverexposedSprocketsSteps(output, metrics, edge.overexposureColor);
  }
  // The markings build their masks at once; the composites run in steps.
  const markings = [];
  deferredMarkings = markings;
  try {
    paintEdgeMarkings(output, metrics, edge);
  } finally {
    deferredMarkings = null;
  }
  for (const marking of markings) {
    if (Array.isArray(marking)) {
      yield* compositeMarkingMaskSteps(...marking);
    } else {
      // A styled marking builds its mask in steps too (one glyph per step).
      const args = yield* marking.build();
      if (args) yield* compositeMarkingMaskSteps(...args);
    }
    yield;
  }
  // バーコードは孔の外に隔離せず外縁まで印字し、打ち抜き部分を最後に抜く。
  yield* paintSprocketRowsSteps(output, metrics, holeColor);
  if (gates) {
    // Natural film: the gate's shadow on the pictures' outer band only;
    // deeper, every pixel is the picture's.
    yield* copyPictureWithGateSteps(output, metrics.outputWidth, imageData, gates[0].left, gates[0].top, gates[0].mask, includePhoto);
    for (const gate of gates.slice(1)) yield* copyPictureWithGateSteps(output, metrics.outputWidth, gate.imageData, gate.left, gate.top, gate.mask);
  } else {
    if (includePhoto) {
      // Hard guardrail: edge effects are allowed to touch only the added film border.
      yield* copyPhotoRegionSteps(output, metrics, imageData);
    } else {
      yield* clearPhotoRegionSteps(output, metrics);
    }
    // The neighbours are pictures too, copied in as they are.
    for (const sliver of neighbours) yield* copyPhotoRegionSteps(output, neighbourMetrics(metrics, sliver), sliver.imageData);
  }

  return new ImageData(output, metrics.outputWidth, metrics.outputHeight);
}

function isPortrait(imageData) {
  return imageData && imageData.height > imageData.width;
}

function* rotateImageData90Steps(imageData) {
  // Rotate 90° clockwise: landscape → portrait, or portrait → landscape
  const srcW = imageData.width, srcH = imageData.height;
  const dstW = srcH, dstH = srcW;
  const src = imageData.data;
  const dst = new Uint8ClampedArray(dstW * dstH * 4);
  const chunk = rowsPerStep(srcW * 16);
  for (let y = 0; y < srcH; y++) {
    for (let x = 0; x < srcW; x++) {
      const si = (y * srcW + x) * 4;
      const di = ((x) * dstW + (dstW - 1 - y)) * 4;
      dst[di] = src[si]; dst[di + 1] = src[si + 1];
      dst[di + 2] = src[si + 2]; dst[di + 3] = src[si + 3];
    }
    if (y % chunk === chunk - 1) yield;
  }
  return new ImageData(dst, dstW, dstH);
}

function* rotateImageData270Steps(imageData) {
  // Rotate 270° clockwise (90° counter-clockwise)
  // Source (x,y) → Destination (dstH-1-x, y)
  const srcW = imageData.width, srcH = imageData.height;
  const dstW = srcH, dstH = srcW;
  const src = imageData.data;
  const dst = new Uint8ClampedArray(dstW * dstH * 4);
  const chunk = rowsPerStep(srcW * 16);
  for (let y = 0; y < srcH; y++) {
    for (let x = 0; x < srcW; x++) {
      const si = (y * srcW + x) * 4;
      const di = ((dstH - 1 - x) * dstW + y) * 4;
      dst[di] = src[si]; dst[di + 1] = src[si + 1];
      dst[di + 2] = src[si + 2]; dst[di + 3] = src[si + 3];
    }
    if (y % chunk === chunk - 1) yield;
  }
  return new ImageData(dst, dstW, dstH);
}

// The photo with its film border (or, with `includePhoto` false, the border
// around a transparent hole for the photo), as steps: a generator whose
// return value is the frame.
function* composeSprocketFrameSteps(imageData, options, includePhoto) {
  if (!isPortrait(imageData)) return yield* createSprocketFrameSteps(imageData, options, { includePhoto });
  const rotated = yield* rotateImageData90Steps(imageData);
  // The film runs up the photo: its neighbours turn with it.
  const neighbours = getComposeEdgeMarkings(options).neighbourFrames ? options.neighbourFrames : null;
  if (neighbours) {
    const turned = {};
    for (const side of ['previous', 'next']) {
      const picture = neighbourPicture(neighbours[side]);
      turned[side] = picture ? yield* rotateNeighbourPictureSteps(picture) : null;
    }
    options = { ...options, neighbourFrames: turned };
  }
  const framed = yield* createSprocketFrameSteps(rotated, options, { includePhoto });
  return yield* rotateImageData270Steps(framed);
}

function runSteps(steps) {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

export function composeSprocketFrame(imageData, options = {}) {
  return runSteps(composeSprocketFrameSteps(imageData, options, true));
}

export function composeSprocketFrameBackground(imageData, options = {}) {
  return runSteps(composeSprocketFrameSteps(imageData, options, false));
}

/**
 * composeSprocketFrame for a full-size export on the page's own thread: the
 * same frame, byte for byte, composed in slices of `budgetMs` with a task
 * boundary between them (`pause`), so the page keeps painting and answering
 * input while a 60 MP border is drawn (it took one task of five seconds).
 * `pause` defaults to scheduler.yield() where there is one, else a
 * MessageChannel task, which a hidden page does not throttle.
 */
export async function composeSprocketFrameAsync(imageData, options = {}, { budgetMs = 12, pause = pauseForPage, includePhoto = true } = {}) {
  const steps = composeSprocketFrameSteps(imageData, options, includePhoto);
  let sliceStart = performance.now();
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (performance.now() - sliceStart >= budgetMs) {
      await pause();
      sliceStart = performance.now();
    }
  }
}

// ---- Film strips (contact sheets) ----------------------------------------
//
// A cut strip of a 135 roll: several pictures on one continuous film, the
// perforations running through from end to end, the edge markings repeating
// with the frames and each frame carrying its own number. Frames sit eight
// perforations (38 mm) apart, as the camera winds them; a 3:2 picture fills
// the camera's exposure, 36.3 × 24.2 mm, so 1.7 mm of film lies between
// pictures (the median of eleven gaps on eight rectified rolls, 1.4-2.05 mm;
// docs/film-edge-rendering.md) and half of that at each cut. The custom
// border (settings saved before styles) keeps its 36 × 24 mm windows and
// 2 mm gaps; half-frame pictures sit in 18 × 24 mm windows four perforations
// (19 mm) apart. The film's own printing does not change with the camera: on
// a half-frame strip the numbers still come every eight perforations, "nA"
// between them.
export const STRIP_PICTURE_HEIGHT_MM = 24.2;

/**
 * Window and pitch of a strip whose pictures are `windowHeight` pixels tall
 * (24.2 mm, or 24 mm for half-frames and for the custom border, `legacy`).
 */
export function filmStripGeometry(count, { windowHeight, halfFrame = false, legacy = false, pictureHeightMm: asked } = {}) {
  const height = Math.max(8, Math.round(Number(windowHeight) || 0));
  // `pictureHeightMm` sets the picture's height on the film outright (24
  // draws a strip at the single-photo border's scale).
  const pictureHeightMm = Number(asked) > 0 ? Number(asked) : halfFrame || legacy ? THIRTY_FIVE_MM_SPROCKET_SPEC.stillFrameHeightMm : STRIP_PICTURE_HEIGHT_MM;
  const pxPerMm = height / pictureHeightMm;
  const probe = getSprocketFrameMetrics(Math.round(height * 1.5), height, { edgeMarkings: { textEnabled: true }, pictureHeightMm });
  const perforations = halfFrame ? 4 : 8;
  const framePitch = perforations * probe.pitch;
  // A 3:2 window whatever the film's scale: 36 × 24 or 36.3 × 24.2 mm.
  const windowWidth = Math.round((halfFrame ? 18 : 36) * height / THIRTY_FIVE_MM_SPROCKET_SPEC.stillFrameHeightMm);
  const frames = Math.max(1, Math.round(count) || 1);
  return { pxPerMm, pictureHeightMm, pitch: probe.pitch, perforations, framePitch, windowWidth, windowHeight: height, frames, interiorWidth: (frames - 1) * framePitch + windowWidth };
}

function filmStripMetrics(geometry, edge) {
  const metrics = getSprocketFrameMetrics(geometry.interiorWidth, geometry.windowHeight, { edgeMarkings: { ...edge, neighbourFrames: false }, pictureHeightMm: geometry.pictureHeightMm });
  // The cut falls in the middle of the film between two frames.
  metrics.sideMargin = Math.max(1, Math.round((geometry.framePitch - geometry.windowWidth) / 2));
  metrics.outputWidth = metrics.sourceWidth + metrics.sideMargin * 2;
  const span = (geometry.perforations - 1) * metrics.pitch + metrics.holeWidth;
  metrics.frameStartX = metrics.sideMargin + Math.round((geometry.windowWidth - span) / 2 + edge.firstHoleOffsetMm * metrics.imagePxPerMmX);
  metrics.firstHoleIndex = Math.floor((0 - metrics.frameStartX - metrics.holeWidth) / metrics.pitch);
  const lastHoleIndex = Math.ceil((metrics.outputWidth - metrics.frameStartX) / metrics.pitch);
  metrics.holeCount = Math.max(0, lastHoleIndex - metrics.firstHoleIndex + 1);
  metrics.startX = metrics.frameStartX + metrics.firstHoleIndex * metrics.pitch;
  return metrics;
}

// Bilinear resampling of a picture to width × height.
function* resampleImageDataSteps(source, width, height) {
  if (source.width === width && source.height === height) return source;
  const src = source.data, sw = source.width, sh = source.height;
  const out = new Uint8ClampedArray(width * height * 4);
  const sx = sw / width, sy = sh / height;
  for (let y = 0; y < height; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
      const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, d = (y1 * sw + x1) * 4, o = (y * width + x) * 4;
      for (let k = 0; k < 4; k++) {
        out[o + k] = (src[a + k] * (1 - tx) + src[b + k] * tx) * (1 - ty) + (src[c + k] * (1 - tx) + src[d + k] * tx) * ty;
      }
    }
    if ((y & 31) === 31) yield;
  }
  return new ImageData(out, width, height);
}

/**
 * Where each picture goes: turned a quarter clockwise when its orientation
 * differs from the window's (a portrait photo in a 36 × 24 window, a
 * landscape one in a half-frame window), then fitted inside the window,
 * centred, never stretched or cropped. Pure: { rotate, x, y, width, height }
 * relative to the window.
 */
export function fitPictureInWindow(pictureWidth, pictureHeight, windowWidth, windowHeight) {
  const windowPortrait = windowHeight > windowWidth;
  const rotate = pictureWidth !== pictureHeight && (pictureHeight > pictureWidth) !== windowPortrait;
  const w = rotate ? pictureHeight : pictureWidth, h = rotate ? pictureWidth : pictureHeight;
  const scale = Math.min(windowWidth / w, windowHeight / h);
  const width = Math.max(1, Math.min(windowWidth, Math.round(w * scale)));
  const height = Math.max(1, Math.min(windowHeight, Math.round(h * scale)));
  return { rotate, x: Math.floor((windowWidth - width) / 2), y: Math.floor((windowHeight - height) / 2), width, height };
}

function* createFilmStripSteps(pictures, options = {}) {
  if (!Array.isArray(pictures) || !pictures.length) throw new Error('A film strip needs at least one picture.');
  const edge = getComposeEdgeMarkings(options);
  const halfFrame = Boolean(options.halfFrame);
  // The custom border (and every setting saved before styles) keeps the
  // strip it drew before; a brand style draws the measured gap.
  const legacy = !edgeMarkingStyle(edge.style === EDGE_STYLE_AUTO ? EDGE_STYLE_PLAIN : edge.style);
  const geometry = filmStripGeometry(pictures.length, { windowHeight: options.windowHeight, halfFrame, legacy, pictureHeightMm: options.pictureHeightMm });
  const metrics = filmStripMetrics(geometry, edge);
  metrics.edgeOverexposureStrength = edge.overexposureStrength;
  metrics.edgeOverexposed = edge.overexposedSprockets;
  // Natural film: the camera's place against the holes moves the film under
  // every picture; each picture then sits its own little way from its place.
  const roll = naturalRoll(edge);
  if (roll) {
    const first = clampInt(pictures[0].number, 0, 99);
    applyNaturalMetrics(metrics, roll, { number: first, phaseMm: roll.phaseMm, offsetYMm: roll.offsetYMm }, first * 8);
  }
  const ownShift = (i) => (roll ? Math.round((naturalFrame(roll, pictures[i].number).phaseMm - roll.phaseMm) * metrics.imagePxPerMmX) : 0);
  // The film's frames: one per eight perforations, numbered by the picture
  // that starts it, plus one beyond each cut so the printing runs on.
  const step = halfFrame ? 2 : 1;
  const holeOf = (i) => metrics.frameStartX + i * geometry.framePitch;
  const frames = [];
  for (let i = 0; i < pictures.length; i += step) frames.push({ x: holeOf(i), number: clampInt(pictures[i].number, 0, 99) });
  const filmPitch = 8 * metrics.pitch;
  frames.unshift({ x: frames[0].x - filmPitch, number: Math.max(0, frames[0].number - 1) });
  frames.push({ x: frames[frames.length - 1].x + filmPitch, number: Math.min(99, frames[frames.length - 1].number + 1) });
  metrics.filmFrames = frames;

  const filmColor = sanitizeColor(options.filmColor, DEFAULT_FILM_COLOR);
  const holeColor = options.transparentHoles === true
    ? [0, 0, 0, 0]
    : sanitizeColor(options.holeColor ?? edge.holeColor, DEFAULT_HOLE_COLOR);

  // The pictures, turned and fitted into their windows, on one sheet the size
  // of the strip's picture band (the smear of overexposed perforations reads it).
  const band = new Uint8ClampedArray(metrics.sourceWidth * metrics.sourceHeight * 4);
  const placed = [];
  for (let i = 0; i < pictures.length; i++) {
    const source = pictures[i].imageData;
    if (!source?.data) continue;
    const fit = fitPictureInWindow(source.width, source.height, geometry.windowWidth, geometry.windowHeight);
    let picture = source;
    if (fit.rotate) picture = yield* rotateImageData90Steps(picture);
    picture = yield* resampleImageDataSteps(picture, fit.width, fit.height);
    const left = clamp(i * geometry.framePitch + fit.x + ownShift(i), 0, metrics.sourceWidth - fit.width), top = fit.y;
    for (let y = 0; y < fit.height; y++) band.set(picture.data.subarray(y * fit.width * 4, (y + 1) * fit.width * 4), ((top + y) * metrics.sourceWidth + left) * 4);
    placed.push({ left, top, width: fit.width, height: fit.height, number: pictures[i].number, picture: roll ? picture : null });
    yield;
  }
  const bandImage = new ImageData(band, metrics.sourceWidth, metrics.sourceHeight);

  const output = new Uint8ClampedArray(metrics.outputWidth * metrics.outputHeight * 4);
  yield* fillFilmBaseSteps(output, metrics, filmColor, [{ left: metrics.sideMargin, width: metrics.sourceWidth }]);
  if (roll) for (const rect of placed) rect.mask = gateMask(roll, rect.number, rect.width, rect.height, metrics.imagePxPerMmX);
  if (edge.overexposedSprockets) {
    yield* paintSprocketTextureSmearSteps(output, metrics, bandImage, edge.overexposureStrength);
    yield* paintOverexposedSprocketsSteps(output, metrics, edge.overexposureColor);
  }
  const markings = [];
  deferredMarkings = markings;
  try {
    paintEdgeMarkings(output, metrics, edge);
  } finally {
    deferredMarkings = null;
  }
  for (const marking of markings) {
    if (Array.isArray(marking)) {
      yield* compositeMarkingMaskSteps(...marking);
    } else {
      const args = yield* marking.build();
      if (args) yield* compositeMarkingMaskSteps(...args);
    }
    yield;
  }
  yield* paintSprocketRowsSteps(output, metrics, holeColor);
  // Hard guardrail as for one photo: the pictures go in last, untouched
  // (with natural film, but for the gate's shadow on their outer band).
  for (const rect of placed) {
    if (rect.mask) {
      yield* copyPictureWithGateSteps(output, metrics.outputWidth, rect.picture, metrics.sideMargin + rect.left, metrics.bandHeight + rect.top, rect.mask);
      rect.picture = null;
    } else {
      for (let y = 0; y < rect.height; y++) {
        const from = ((rect.top + y) * metrics.sourceWidth + rect.left) * 4;
        output.set(band.subarray(from, from + rect.width * 4), ((metrics.bandHeight + rect.top + y) * metrics.outputWidth + metrics.sideMargin + rect.left) * 4);
      }
    }
    yield;
  }
  if (roll && placed.length) yield* cutStripEndsSteps(output, metrics, roll, placed, pictures);
  const strip = new ImageData(output, metrics.outputWidth, metrics.outputHeight);
  strip.windows = placed.map((rect) => ({ x: metrics.sideMargin + rect.left, y: metrics.bandHeight + rect.top, width: rect.width, height: rect.height }));
  strip.pitch = metrics.pitch;
  strip.frameStartX = metrics.frameStartX;
  return strip;
}

// The scissors' cut at each end of a strip: a little off square and in from
// the middle of the gap, never into a picture (0.25 mm of film is left
// before it). The film beyond the cut is clear, so the page shows there.
function* cutStripEndsSteps(output, metrics, roll, placed, pictures) {
  const sX = metrics.imagePxPerMmX, width = metrics.outputWidth, height = metrics.outputHeight;
  const firstLeft = metrics.sideMargin + placed[0].left;
  const last = placed[placed.length - 1], lastRight = metrics.sideMargin + last.left + last.width;
  const ends = [
    { end: 0, number: pictures[0].number, room: firstLeft / sX - 0.25 },
    { end: 1, number: pictures[pictures.length - 1].number, room: (width - lastRight) / sX - 0.25 }
  ];
  for (const { end, number, room } of ends) {
    const cut = cutEndMm(roll, number, end, room);
    if (!(cut.top > 0 || cut.bottom > 0)) continue;
    const reach = Math.ceil(Math.max(cut.top, cut.bottom) * sX) + 2;
    for (let y = 0; y < height; y++) {
      // The cut's distance in from this end at the row's middle, in pixels.
      const t = (y + 0.5) / height, inset = (cut.top + (cut.bottom - cut.top) * t) * sX;
      for (let k = 0; k < reach && k < width; k++) {
        const x = end === 0 ? k : width - 1 - k;
        // The share of the pixel on the film's side of the cut.
        const keep = clamp(k + 1 - inset, 0, 1);
        if (keep >= 1) break;
        const o = (y * width + x) * 4;
        if (keep <= 0) { output[o] = output[o + 1] = output[o + 2] = output[o + 3] = 0; } else output[o + 3] = Math.round(output[o + 3] * keep);
      }
      if ((y & 63) === 63) yield;
    }
  }
}

/**
 * A strip of `pictures` ([{ imageData, number }]) on one film, with the edge
 * markings of `options.edgeMarkings` (a brand style or the custom markings),
 * the perforations continuous and each frame's own number. `windowHeight`
 * is the pictures' height in pixels (24 mm); `halfFrame` for 18 × 24 mm
 * pictures four perforations apart. Composed in slices like an export.
 * The ImageData carries `windows` (each picture's rectangle) and `pitch`.
 */
export async function composeFilmStripAsync(pictures, options = {}, { budgetMs = 12, pause = pauseForPage } = {}) {
  const steps = createFilmStripSteps(pictures, options);
  let sliceStart = performance.now();
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (performance.now() - sliceStart >= budgetMs) {
      await pause();
      sliceStart = performance.now();
    }
  }
}

export function composeFilmStrip(pictures, options = {}) {
  return runSteps(createFilmStripSteps(pictures, options));
}

function pauseForPage() {
  if (typeof globalThis.scheduler?.yield === 'function') return globalThis.scheduler.yield();
  return new Promise((resolve) => {
    if (typeof MessageChannel !== 'function') { setTimeout(resolve, 0); return; }
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(null);
  });
}

export function hasSprocketFrameEnabled(settings) {
  return Boolean(settings && (
    settings.sprocketHolesEnabled
    || settings.sprocketPreviewEnabled
    || settings.exportSprocketHolesEnabled
  ));
}
