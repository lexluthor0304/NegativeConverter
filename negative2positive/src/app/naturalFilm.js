// The small irregularities of a real 35 mm negative, measured on scans of
// real film (docs/film-edge-rendering.md, "Natural film"), for the drawn film
// border: where the camera's gate sits against the perforations, the gate's
// soft edge and round corners, the perforations' own corners and their few
// microns of error, the edge print's uneven density and drift, and the
// scissors' cut at a strip's ends.
//
// Everything here is deterministic: a value comes from an integer hash of a
// key (the roll: style, text and roll name; the frame: its number) and is
// computed with + - * / and Math.sqrt only, which every engine rounds the
// same way, so the preview, the export, Export All, a contact sheet and the
// neighbouring frames draw the same border for the same photo on every
// platform. All lengths are millimetres of film; a strength of 0 is the
// border drawn before (callers skip this module then), 1 the measured amount.

export const NATURAL_FILM = Object.freeze({
  // The picture's outer edge where the gate may darken it: no pixel deeper
  // than this into the photo is ever changed (asserted in sprocketFrame.test.mjs).
  gateBandMm: 0.2,
  // The gate's edge sits this far inside the photo's edge (its 50 % point),
  // with its unevenness on top: a long wave and a short one, each side its own.
  gateInsetMm: 0.04,
  gateWaveLongMm: 0.011,
  gateWaveLongPeriodMm: 5,
  gateWaveShortMm: 0.004,
  gateWaveShortPeriodMm: 0.35,
  // The share of a frame's own wobble in a gate edge; the rest is the camera's
  // (the same gate on every frame of a roll).
  gateFrameShare: 0.35,
  // The width of the gate's edge, 20-80 %, per camera.
  gateEdgeMm: [0.025, 0.045],
  // Gate corner radii: a camera's, then each corner apart from it.
  gateCornerMm: [0.06, 0.26],
  gateCornerSpreadMm: 0.05,
  gateCornerMaxMm: 0.32,
  // The gate off the middle between the two perforation rows (a camera's),
  // and how much a frame wanders from it.
  gateOffsetMm: 0.15,
  gateWanderMm: 0.015,
  // The gate's place along the film against the holes: a camera's, then a
  // frame's own (the film's play on the sprocket).
  phaseRollMm: 0.3,
  phaseFrameMm: 0.2,
  // KS perforations: corner radius, and the holes' error against their grid
  // (standard deviation; bounded at three of them).
  holeRadiusMm: 0.5,
  holeJitterXMm: 0.004,
  holeJitterYMm: 0.002,
  // The edge print: its band a little higher or lower on a roll and from one
  // frame to the next, a little along the film against the holes on a roll,
  // its density along the film, and how far it bleeds (times the drawn blur).
  printShiftYMm: 0.04,
  printSlotYMm: 0.015,
  printShiftXMm: 0.25,
  printDensity: 0.05,
  printDensityPeriodMm: 25,
  printBlur: [1, 1.3],
  // A strip's cut ends: off square by up to this angle, and up to this far
  // in from the middle of the gap.
  cutTiltDeg: 1,
  cutInsetMm: 0.35
});

const N = NATURAL_FILM;

// FNV-1a of a string: the key of a roll.
function hashString(text) {
  let h = 2166136261;
  const s = String(text);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

// An integer hash of a seed and up to three integers.
function mix(seed, a = 0, b = 0, c = 0) {
  let h = seed ^ Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return (h ^ (h >>> 16)) >>> 0;
}

// Uniform in [0, 1) and in [-1, 1).
function unit(seed, a, b, c) { return mix(seed, a, b, c) / 4294967296; }
function signed(seed, a, b, c) { return unit(seed, a, b, c) * 2 - 1; }

// About a normal of standard deviation 1, bounded at ±3: three uniforms summed.
function bell(seed, a, b) {
  return (unit(seed, a, b, 1) + unit(seed, a, b, 2) + unit(seed, a, b, 3) - 1.5) * 2;
}

// Smooth noise along one line, in [-1, 1]: values at whole `t` joined by smoothstep.
export function lineNoise(seed, t, lane = 0) {
  const i = Math.floor(t), f = t - i, s = f * f * (3 - 2 * f);
  const a = signed(seed, i, lane, 7), b = signed(seed, i + 1, lane, 7);
  return a + (b - a) * s;
}

/** A frame number as an integer (0-99 on film; any integer is accepted). */
function frameKey(number) {
  const n = Math.round(Number(number));
  return Number.isFinite(n) ? n : 0;
}

/**
 * The roll's (and camera's) irregularities, for edge markings `edge`
 * (normalizeSprocketEdgeMarkings) at strength `strength` (0-1). Null at 0.
 */
export function naturalRoll(edge, strength = edge?.natural) {
  const s = Math.max(0, Math.min(1, Number(strength) || 0));
  if (!(s > 0)) return null;
  const seed = hashString(`${edge.style}|${String(edge.text || '').trim().toUpperCase()}|${edge.rollSeed || ''}`);
  const corner = N.gateCornerMm[0] + (N.gateCornerMm[1] - N.gateCornerMm[0]) * unit(seed, 11);
  return {
    strength: s,
    seed,
    // The gate's edge, 20-80 %; as the half-width of a smoothstep ramp.
    edgeHalfMm: (N.gateEdgeMm[0] + (N.gateEdgeMm[1] - N.gateEdgeMm[0]) * unit(seed, 12)) / 0.8516 * s,
    corners: [0, 1, 2, 3].map((k) => Math.max(0, Math.min(N.gateCornerMaxMm, corner + N.gateCornerSpreadMm * signed(seed, 13, k))) * s),
    offsetYMm: N.gateOffsetMm * signed(seed, 14) * s,
    phaseMm: N.phaseRollMm * signed(seed, 15) * s,
    printShiftYMm: N.printShiftYMm * signed(seed, 16) * s,
    printShiftXMm: N.printShiftXMm * signed(seed, 17) * s,
    printBlur: 1 + (N.printBlur[1] - N.printBlur[0]) * unit(seed, 18) * s,
    holeRadiusMm: 0.32 + (N.holeRadiusMm - 0.32) * s
  };
}

/** One frame's own part (its number on the film) of the gate's place. */
export function naturalFrame(roll, number) {
  const n = frameKey(number);
  return {
    number: n,
    // Where the gate sits along the film against the holes (mm, + towards the
    // higher numbers) and across it (mm, + towards the DX edge).
    phaseMm: roll.phaseMm + N.phaseFrameMm * signed(roll.seed, 21, n) * roll.strength,
    offsetYMm: roll.offsetYMm + N.gateWanderMm * signed(roll.seed, 22, n) * roll.strength
  };
}

/**
 * How far in from the photo's edge the gate's edge lies (mm) at `alongMm`
 * along side `side` (0 top, 1 right, 2 bottom, 3 left) of frame `number`.
 */
export function gateInsetMm(roll, number, side, alongMm) {
  const n = frameKey(number);
  const camera = N.gateWaveLongMm * lineNoise(roll.seed + 101, alongMm / N.gateWaveLongPeriodMm, side)
    + N.gateWaveShortMm * lineNoise(roll.seed + 103, alongMm / N.gateWaveShortPeriodMm, side);
  const own = N.gateWaveLongMm * lineNoise(mix(roll.seed, 31, n), alongMm / N.gateWaveLongPeriodMm, side)
    + N.gateWaveShortMm * lineNoise(mix(roll.seed, 32, n), alongMm / N.gateWaveShortPeriodMm, side);
  const wave = camera * (1 - N.gateFrameShare) + own * N.gateFrameShare;
  return (N.gateInsetMm + wave) * roll.strength;
}

/** Hole `index` (counted along the film) of row `row` (0 top, 1 bottom): its error, mm. */
export function holeJitterMm(roll, index, row) {
  return {
    x: N.holeJitterXMm * bell(roll.seed + 41, index, row) * roll.strength,
    y: N.holeJitterYMm * bell(roll.seed + 43, index, row) * roll.strength
  };
}

/** The edge print's density at `filmMm` along the film: a factor about 1. */
export function printDensityAt(roll, filmMm) {
  return 1 + N.printDensity * lineNoise(roll.seed + 51, filmMm / N.printDensityPeriodMm) * roll.strength;
}

/** The edge print's band beside one numbered frame: its shift across the film, mm. */
export function printSlotShiftMm(roll, count) {
  return roll.printShiftYMm + N.printSlotYMm * signed(roll.seed, 52, frameKey(count)) * roll.strength;
}

/**
 * A strip's cut at its `end` (0 the start, 1 the end) beside frame `number`:
 * how far in from the middle of the gap the cut lies at the film's top and
 * bottom edges (mm, both ≥ 0, at most `roomMm`).
 */
export function cutEndMm(roll, number, end, roomMm) {
  const room = Math.max(0, roomMm);
  const tilt = 34.98 * N.cutTiltDeg / 57.29577951308232 * signed(roll.seed, 61, frameKey(number), end) * roll.strength;
  const span = Math.min(room, Math.abs(tilt));
  const inset = Math.min(room - span, N.cutInsetMm * unit(roll.seed, 62, frameKey(number), end) * roll.strength);
  const top = inset + (tilt > 0 ? span : 0), bottom = inset + (tilt > 0 ? 0 : span);
  return { top, bottom };
}

// Coverage of a smoothstep ramp: 0 at d <= -half, 1 at d >= half.
function ramp(d, half) {
  if (half <= 0) return d >= 0 ? 1 : 0;
  const u = (d / half + 1) / 2;
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  return u * u * (3 - 2 * u);
}

/**
 * The gate over one picture: `width` × `height` pixels at `pxPerMm`, frame
 * `number`; `sides` [top, right, bottom, left] true where the picture meets
 * the gate (false where the image ends, a neighbour's cut side). Returns
 * { depth, film(x, y) } with `depth` the band in pixels and `film` the share
 * of film (0-255, the gate's shadow) at a pixel inside the band; 0 deeper.
 */
export function gateMask(roll, number, width, height, pxPerMm, sides = [true, true, true, true]) {
  const depth = Math.max(0, Math.min(Math.floor(N.gateBandMm * pxPerMm), Math.floor(Math.min(width, height) / 2)));
  const half = roll.edgeHalfMm;
  // Per side, the inset (mm) at each pixel along it; sampled once.
  const along = (side, count) => {
    const values = new Float64Array(count);
    if (!sides[side]) return values.fill(-1e9);
    for (let i = 0; i < count; i++) values[i] = gateInsetMm(roll, number, side, (i + 0.5) / pxPerMm);
    return values;
  };
  const top = along(0, width), right = along(1, height), bottom = along(2, width), left = along(3, height);
  const r = roll.corners;
  // [corner radius mm] for top-left, top-right, bottom-right, bottom-left.
  const cornerOf = (a, b) => (sides[a] && sides[b]);
  const film = (x, y) => {
    const px = (x + 0.5) / pxPerMm, py = (y + 0.5) / pxPerMm;
    const ax = px - left[y], bx = (width - x - 0.5) / pxPerMm - right[y];
    const ay = py - top[x], by = (height - y - 0.5) / pxPerMm - bottom[x];
    // The distance inside the gate: to the nearest side, rounded at a corner.
    let d = Math.min(ax, bx, ay, by);
    const corner = (dx, dy, radius) => {
      if (radius > 0 && dx < radius && dy < radius) {
        const qx = radius - dx, qy = radius - dy;
        d = Math.min(d, radius - Math.sqrt(qx * qx + qy * qy));
      }
    };
    if (cornerOf(0, 3)) corner(ax, ay, r[0]);
    if (cornerOf(0, 1)) corner(bx, ay, r[1]);
    if (cornerOf(2, 1)) corner(bx, by, r[2]);
    if (cornerOf(2, 3)) corner(ax, by, r[3]);
    const keep = ramp(d, half);
    return Math.round(255 * (1 - keep));
  };
  return { depth, film };
}
