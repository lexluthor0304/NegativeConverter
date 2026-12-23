// GLSL for the Studio display preview (#239): the only display implementation of the
// SilverCore apply stage and of Step 3 once WebGL2 is available.
//
// - applyProgram reads the prepared display-size negative (RGBA16UI, or RGBA8UI
//   promoted by 257 as fromImageData8 does) and runs the SilverCore per-tick stages in
//   the engine's order, storing every stage back to an integer the way the CPU stores
//   it (Math.round, truncating Uint16 stores, clamps), then 16 → 8 bits and Step 3.
//   It draws while SilverCore controls are ahead of the last exact worker frame.
// - step3Program reads the exact 8-bit worker frame (RGBA8) and runs Step 3. It draws
//   whenever that frame is current, which includes every Step-3 drag.
// - The WebGL1 program is the fallback where no WebGL2 context exists.
//
// The CPU engine stays the reference and the only producer of settled and exported
// pixels (Engine._applyLuts, pixelAdjustments.js). Constants below come from the JS
// stage modules so the copies cannot drift apart silently; the parity tests
// (previewShader.test.mjs, the in-browser self-test and gpu-preview-smoke) guard the
// arithmetic itself.
//
// The display modes (#253): the expired-film rescue (fog surfaces, local contrast,
// the luminance-indexed colour offsets, the shared tone curve) before Step 3 and the
// lab-match look (matrix, curves) after it, as pixelAdjustments.js orders them. They
// live in a second variant of each program (STEP3_MODES_FRAGMENT_SHADER,
// APPLY_MODES_FRAGMENT_SHADER), compiled and self-tested at idle, so a driver that
// miscompiles them costs only these modes (webglState.modesReady), never the plain
// display. Their values come from computeAdjustmentParams (displayStageUniforms in
// previewTables.js); display-only, like every GPU frame.

import { HUE_TABLE_SIZE, LUMA_R, LUMA_G, LUMA_B } from '../silvercore/engine/ImageProcessor.js';
import { LINEAR_STEPS } from '../silvercore/util/localExposure.js';
import { LUT_SIZE as PROFILE_LUT_SIZE } from '../silvercore/engine/EnhancedProfiles.js';
import { IMAGE16_MAX } from '../silvercore/util/image16.js';
import { OFFSET_BINS, RESCUE_LUMA } from '../pipeline/expiredRescue.js';
import { DRC_EPSILON, DRC_LUMA, DRC_MAX_LOG_GAIN, DRC_PROTECT_STOPS, DRC_LIMIT_SOFT, DRC_LIMIT_MARGIN } from '../pipeline/dynamicRange.js';

// 65536-entry tables (tone curves, paper, the B&W grey table, the pre-saturation
// ramp) are 256 × 256 textures: entry v is texel (v & 255, v >> 8).
export const TABLE_TEXTURE_SIZE = 256;
// Long 1D tables (hue weights, the exposure LUT) are packed into rows of this many
// texels: a 4097 × 1 texture would exceed MAX_TEXTURE_SIZE 4096 (WebGL2 guarantees
// only 2048).
export const PACKED_ROW_TEXELS = 64;
export const STEP3_CURVE_SIZE = 256;
// Rows of the Step-3 curve texture (RGBA8, 256 wide): the RGB curves, then the
// look's curves (#253), identity while no look has any.
export const STEP3_CURVE_ROWS = 2;
// The rescue's shared tone curve (256 floats) and colour table (OFFSET_BINS bins).
export const RESCUE_TONE_SIZE = 256;
export const RESCUE_OFFSET_BINS = OFFSET_BINS;
// sanitizeExpiredSpatial caps the local-mean grid at 128 × 128.
export const RESCUE_MEAN_MAX = 128;

// Texture units. Every sampler has its own unit, so no unit is ever read through two
// sampler types, and every unit always holds a texture of its sampler's kind.
export const UNITS = Object.freeze({
  image: 0, // applyProgram: prepared negative (usampler2D); step3Program: exact frame (sampler2D)
  curve: 1,
  toneLut: 2,
  paperLut: 3,
  lut3d: 4,
  hueWeights: 5,
  stops: 6,
  linearLut: 7,
  preSatRamp: 8,
  satRamp: 9,
  rescueMean: 10, // R32F local-mean grid, values × 255
  rescueOffsets: 11, // RGBA32F, one texel per luminance bin
  rescueTone: 12, // R32F, the 256-entry tone curve
  drcMap: 13, // RG32F, dynamic range compression's map: log gain, guide
  drcRange: 14, // R32F, its range weights, 64 texels per row
});

export const GLSL_CONSTANTS = Object.freeze({
  HUE_TABLE_SIZE, LUMA_R, LUMA_G, LUMA_B, LINEAR_STEPS, PROFILE_LUT_SIZE, IMAGE16_MAX,
  TABLE_TEXTURE_SIZE, PACKED_ROW_TEXELS, STEP3_CURVE_SIZE, STEP3_CURVE_ROWS, RESCUE_TONE_SIZE,
  RESCUE_OFFSET_BINS, RESCUE_LUMA,
});

// A JS number as a GLSL float literal.
export function glslFloat(value) {
  if (!Number.isFinite(value)) throw new RangeError(`not a finite GLSL float: ${value}`);
  const text = String(value);
  return /[.eE]/.test(text) ? text : `${text}.0`;
}

const f = glslFloat;

export const VERTEX_SHADER_300 = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  // v_uv.y = 0 at the top of the viewport: rows are uploaded top-down as stored and
  // the shader flips instead of UNPACK_FLIP_Y_WEBGL (no flipped copy per upload).
  v_uv = vec2((a_pos.x + 1.0) * 0.5, (1.0 - a_pos.y) * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const PRECISION_300 = `precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp usampler3D;
`;

// The texel a fragment shows: the flipped texture coordinate scaled to the texture,
// so the drawing buffer and the texture may differ in size.
const TEXEL_OF_FRAGMENT = `
ivec2 texelOfFragment(ivec2 size) {
  return clamp(ivec2(v_uv * vec2(size)), ivec2(0), size - 1);
}
`;

// Step 3 (pixelAdjustments.js on the CPU): white-balance gains, vibrance, CMY and the
// 256-entry RGB curves. SilverCore bakes the legacy tone controls (exposure,
// contrast, highlights, shadows, temperature, tint, saturation) into the conversion,
// so they are not part of the display shader.
const STEP3_DECLARATIONS = `
uniform vec3 u_wb;
uniform float u_vib;
uniform vec3 u_cmy;
uniform sampler2D u_curve;
`;

// Shared by the HSL model stage (ImageProcessor.hue2rgb) and Step 3's vibrance.
const HUE2RGB = `
float hue2rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 1.0 / 2.0) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}
`;

const STEP3_FUNCTIONS = `
vec3 rgbToHsl(vec3 c) {
  float r = c.r, g = c.g, b = c.b;
  float maxc = max(r, max(g, b));
  float minc = min(r, min(g, b));
  float h = 0.0;
  float s = 0.0;
  float l = (maxc + minc) * 0.5;
  if (maxc != minc) {
    float d = maxc - minc;
    s = l > 0.5 ? d / (2.0 - maxc - minc) : d / (maxc + minc);
    if (maxc == r) {
      h = (g - b) / d + (g < b ? 6.0 : 0.0);
    } else if (maxc == g) {
      h = (b - r) / d + 2.0;
    } else {
      h = (r - g) / d + 4.0;
    }
    h /= 6.0;
  }
  return vec3(h, s, l);
}

vec3 hslToRgb(float h, float s, float l) {
  float r, g, b;
  if (s == 0.0) {
    r = g = b = l;
  } else {
    float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
    float p = 2.0 * l - q;
    r = hue2rgb(p, q, h + 1.0 / 3.0);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1.0 / 3.0);
  }
  return vec3(r, g, b);
}

vec3 applyCurves(vec3 c) {
  ivec3 index = clamp(ivec3(floor(c * ${f(STEP3_CURVE_SIZE - 1)} + 0.5)), ivec3(0), ivec3(${STEP3_CURVE_SIZE - 1}));
  return vec3(texelFetch(u_curve, ivec2(index.r, 0), 0).r,
              texelFetch(u_curve, ivec2(index.g, 0), 0).g,
              texelFetch(u_curve, ivec2(index.b, 0), 0).b);
}

// WB gains and vibrance.
vec3 step3Colour(vec3 c) {
  c *= u_wb;
  c = clamp(c, 0.0, 1.0);
  if (u_vib != 0.0) {
    vec3 hsl = rgbToHsl(c);
    float s = hsl.y;
    if (u_vib >= 0.0) {
      s *= 1.0 + u_vib * (1.0 - s);
    } else {
      s *= (1.0 + u_vib);
    }
    hsl.y = clamp(s, 0.0, 1.0);
    c = hslToRgb(hsl.x, hsl.y, hsl.z);
  }
  return c;
}

// C/M/Y and the curves.
vec3 step3Finish(vec3 c) {
  vec3 cmy = vec3(1.0) - c;
  cmy = clamp(cmy + u_cmy, 0.0, 1.0);
  c = vec3(1.0) - cmy;
  return applyCurves(c);
}

vec3 applyStep3(vec3 c) {
  return step3Finish(step3Colour(c));
}
`;

// The display modes (#253), in the 0..255 domain of pixelAdjustments.js on the
// integer input, handed back as 0..1: the rescue before Step 3 (R1 fog surfaces, R2
// local contrast, R3 colour offsets, R4 tone curve; expiredRescue.js) and the look
// after it (L1 matrix, L2 curves). A pixel's frame position is its texel index, never
// gl_FragCoord (the border preview draws the photo in a sub-viewport): uv =
// u_frame.xy + (p + 0.5) * u_frame.zw, which the detail layer (#248) sets to its
// region of the whole frame. The mean grid is interpolated by hand with meanAt's
// weights and edge rule, not by LINEAR filtering.
const RESCUE_LUMA_GLSL = `vec3(${RESCUE_LUMA.map(f).join(', ')})`;
const DISPLAY_MODES_DECLARATIONS = `
const vec3 RESCUE_LUMA = ${RESCUE_LUMA_GLSL};
uniform vec4 u_frame;
uniform int u_rescueOn;
uniform int u_fogOn;
uniform float u_fog[18];
uniform vec3 u_fogOffset;
uniform float u_fogScale;
uniform float u_fogLimit;
uniform vec4 u_fraction;
uniform float u_local;
uniform sampler2D u_rescueMean;
uniform int u_offsetsOn;
uniform sampler2D u_rescueOffsets;
uniform sampler2D u_rescueTone;
uniform int u_lookMatrixOn;
uniform mat3 u_lookMatrix;
uniform vec3 u_lookOffset;
uniform int u_lookCurvesOn;
uniform int u_roundBeforeCmy;
`;

const DISPLAY_MODES_FUNCTIONS = `
// meanAt: bilinear over the grid, the far neighbour clamped to the last cell.
float rescueMeanAt(vec2 uv) {
  ivec2 grid = textureSize(u_rescueMean, 0);
  vec2 g = clamp((uv - u_fraction.xy) / u_fraction.zw, 0.0, 1.0) * vec2(grid - 1);
  ivec2 i0 = ivec2(g);
  ivec2 i1 = min(i0 + 1, grid - 1);
  vec2 fr = g - vec2(i0);
  float top = texelFetch(u_rescueMean, i0, 0).r * (1.0 - fr.x) + texelFetch(u_rescueMean, ivec2(i1.x, i0.y), 0).r * fr.x;
  float bottom = texelFetch(u_rescueMean, ivec2(i0.x, i1.y), 0).r * (1.0 - fr.x) + texelFetch(u_rescueMean, i1, 0).r * fr.x;
  return top * (1.0 - fr.y) + bottom * fr.y;
}

// lerpCurve over the ${RESCUE_TONE_SIZE}-entry tone curve.
float rescueToneAt(float x) {
  if (x <= 0.0) return texelFetch(u_rescueTone, ivec2(0, 0), 0).r;
  if (x >= ${f(RESCUE_TONE_SIZE - 1)}) return texelFetch(u_rescueTone, ivec2(${RESCUE_TONE_SIZE - 1}, 0), 0).r;
  int i = int(x);
  float fr = x - float(i);
  float a = texelFetch(u_rescueTone, ivec2(i, 0), 0).r;
  float b = texelFetch(u_rescueTone, ivec2(i + 1, 0), 0).r;
  return a + (b - a) * fr;
}

// applyExpiredSpatial, then applyExpiredTone. px in 0..255.
vec3 rescueStage(vec3 px, vec2 uv) {
  uv = clamp(uv, u_fraction.xy, u_fraction.xy + u_fraction.zw);
  float fogLum = 0.0;
  if (u_fogOn != 0) {
    for (int ch = 0; ch < 3; ch++) {
      int k = ch * 6;
      float q = u_fog[k] + u_fog[k + 1] * uv.x + u_fog[k + 2] * uv.y + u_fog[k + 3] * uv.x * uv.x
        + u_fog[k + 4] * uv.y * uv.y + u_fog[k + 5] * uv.x * uv.y;
      float fog = clamp(q - u_fogOffset[ch], 0.0, u_fogLimit) * u_fogScale;
      if (fog > 0.0) px[ch] = max((px[ch] - fog) / (1.0 - fog / 255.0), 0.0);
      fogLum += fog * RESCUE_LUMA[ch];
    }
  }
  if (u_local > 0.0) {
    float m = rescueMeanAt(uv);
    if (fogLum > 0.0) m = max((m - fogLum) / (1.0 - fogLum / 255.0), 0.0);
    px = clamp(px + (dot(px, RESCUE_LUMA) - m) * u_local, 0.0, 255.0);
  }
  if (u_offsetsOn != 0) {
    float pos = clamp(dot(px, RESCUE_LUMA) / 255.0, 0.0, 1.0) * ${f(RESCUE_OFFSET_BINS - 1)};
    int i0 = int(pos);
    int i1 = min(i0 + 1, ${RESCUE_OFFSET_BINS - 1});
    float fr = pos - float(i0);
    px = clamp(px + texelFetch(u_rescueOffsets, ivec2(i0, 0), 0).rgb * (1.0 - fr)
      + texelFetch(u_rescueOffsets, ivec2(i1, 0), 0).rgb * fr, 0.0, 255.0);
  }
  return vec3(rescueToneAt(px.r), rescueToneAt(px.g), rescueToneAt(px.b));
}

// The look on the curve output (integers 0..255): matrix with offset, clamp, then
// the curves at (v + 0.5) | 0 from row 1 of the curve texture.
vec3 lookStage(vec3 c) {
  vec3 v = floor(c * 255.0 + 0.5);
  if (u_lookMatrixOn != 0) v = clamp(u_lookMatrix * v + u_lookOffset, 0.0, 255.0);
  if (u_lookCurvesOn == 0) return v / 255.0;
  ivec3 index = clamp(ivec3(floor(v + 0.5)), ivec3(0), ivec3(${STEP3_CURVE_SIZE - 1}));
  return vec3(texelFetch(u_curve, ivec2(index.r, 1), 0).r,
              texelFetch(u_curve, ivec2(index.g, 1), 0).g,
              texelFetch(u_curve, ivec2(index.b, 1), 0).b);
}

vec3 displayStep3(vec3 c, ivec2 p) {
  if (u_rescueOn != 0) {
    vec2 uv = u_frame.xy + (vec2(p) + 0.5) * u_frame.zw;
    c = rescueStage(floor(c * 255.0 + 0.5), uv) / 255.0;
  }
  c = step3Colour(c);
  // pixelAdjustments.js's per-pixel loop stores an integer before C/M/Y.
  if (u_roundBeforeCmy != 0) c = floor(c * 255.0 + 0.5) / 255.0;
  c = step3Finish(c);
  if (u_lookMatrixOn != 0 || u_lookCurvesOn != 0) c = lookStage(c);
  return c;
}
`;

// Without the modes, displayStep3 is Step 3 itself.
const DISPLAY_PLAIN_FUNCTIONS = `
vec3 displayStep3(vec3 c, ivec2 p) {
  return applyStep3(c);
}
`;

function displayParts(modes) {
  return modes
    ? { declarations: DISPLAY_MODES_DECLARATIONS, functions: DISPLAY_MODES_FUNCTIONS }
    : { declarations: '', functions: DISPLAY_PLAIN_FUNCTIONS };
}

function step3FragmentShader(modes) {
  const display = displayParts(modes);
  return `#version 300 es
${PRECISION_300}
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_image;
${STEP3_DECLARATIONS}${display.declarations}
${HUE2RGB}
${STEP3_FUNCTIONS}${display.functions}
${TEXEL_OF_FRAGMENT}
void main() {
  ivec2 p = texelOfFragment(textureSize(u_image, 0));
  vec3 c = texelFetch(u_image, p, 0).rgb;
  outColor = vec4(displayStep3(c, p), 1.0);
}
`;
}

export const STEP3_FRAGMENT_SHADER = step3FragmentShader(false);
export const STEP3_MODES_FRAGMENT_SHADER = step3FragmentShader(true);

// The SilverCore stages, each with the CPU's quantisation (see the table in #239):
// 1 B&W mix (Math.round, & 0xFFFF), 2 pre-saturation (clamp, truncating store; exact
// greys from the CPU's ramp),
// 3 positive gain/WB (alpha 0 skipped, Math.round), 4 dodge-and-burn stops (0 stops
// untouched, Math.round), 5 tone LUT, 6 HSL colour model ((v + 0.5) | 0 with clamp),
// 7 3D profile ((v + 0.5) | 0 with clamp), 8 saturation (as 2), 9 paper,
// 10 >> 8. B&W runs 1, 2 (as the engine's pre-saturation ramp), 4 and then one fetch
// from the #238 grey → RGB table, which is stages 5–9 evaluated by the CPU engine.
function applyFragmentShader(modes) {
  const display = displayParts(modes);
  return `#version 300 es
${PRECISION_300}
in vec2 v_uv;
out vec4 outColor;

const float MAX16 = ${f(IMAGE16_MAX)};

uniform usampler2D u_prepared;
uniform int u_prepared8;
uniform int u_mode;
uniform vec3 u_mix;
uniform int u_preSatOn;
uniform float u_preSat;
uniform usampler2D u_preSatRamp;
uniform int u_positiveOn;
uniform float u_gain;
uniform vec3 u_posWb;
uniform int u_stopsOn;
uniform sampler2D u_stops;
uniform sampler2D u_linearLut;
uniform usampler2D u_toneLut;
uniform int u_hslOn;
uniform int u_hueSkip;
uniform ivec3 u_bandActive;
uniform vec3 u_hueShift;
uniform vec3 u_satFactor;
uniform sampler2D u_hueWeights;
uniform int u_lut3dOn;
uniform float u_lut3dStr;
uniform float u_lut3dInvStr;
uniform usampler3D u_lut3d;
uniform int u_satOn;
uniform float u_sat;
uniform float u_satDeep;
uniform usampler2D u_satRamp;
uniform int u_paperOn;
uniform usampler2D u_paperLut;
uniform int u_drcOn;
uniform sampler2D u_drcMap;
uniform sampler2D u_drcRange;
uniform ivec2 u_drcGrid;
uniform vec3 u_drcShares;
uniform vec4 u_drcLimits;
uniform float u_drcRangeScale;
uniform int u_drcRangeSize;
uniform float u_drcProtect;
${STEP3_DECLARATIONS}${display.declarations}
${HUE2RGB}
${STEP3_FUNCTIONS}${display.functions}
${TEXEL_OF_FRAGMENT}

ivec2 tableTexel(uint v) {
  return ivec2(int(v & ${TABLE_TEXTURE_SIZE - 1}u), int(v >> 8u));
}

ivec2 packedTexel(int i) {
  return ivec2(i & ${PACKED_ROW_TEXELS - 1}, i / ${PACKED_ROW_TEXELS});
}

uvec3 lookup3(usampler2D table, uvec3 v) {
  return uvec3(texelFetch(table, tableTexel(v.r), 0).r,
               texelFetch(table, tableTexel(v.g), 0).g,
               texelFetch(table, tableTexel(v.b), 0).b);
}

// adjustSaturation: luma blend, clamp, then the Uint16Array store truncates. On an
// exact grey the blend lands on an integer, where the truncation follows the sign of
// the luma's rounding error: those pixels read the CPU's own result from a ramp
// (the stage evaluated on the 65536 greys, Engine.saturationRamp).
uvec3 saturate16(uvec3 c, float factor, float deep, usampler2D ramp) {
  if (c.r == c.g && c.g == c.b) return uvec3(texelFetch(ramp, tableTexel(c.r), 0).r);
  vec3 v = vec3(c);
  float lum = ${f(LUMA_R)} * v.r + ${f(LUMA_G)} * v.g + ${f(LUMA_B)} * v.b;
  return uvec3(clamp(lum + factor * min(1.0, deep + lum / MAX16) * (v - lum), 0.0, MAX16));
}

// applyPositiveAnalysis on a pixel with alpha != 0.
uvec3 positiveStage(uvec3 c) {
  vec3 v = vec3(c) * u_posWb;
  float peak = max(max(v.r, v.g), v.b) / MAX16;
  float scale = u_gain / (1.0 + (u_gain - 1.0) * peak);
  return uvec3(clamp(floor(v * scale + 0.5), 0.0, MAX16));
}

// applyExposureStopsToImage16 for one channel value and a non-zero stop.
uint expose(uint value, float stops) {
  float gain = exp2(stops);
  float idx = (float(value) / MAX16) * ${f(LINEAR_STEPS)};
  float base = floor(idx);
  int i0 = int(base);
  float frac = idx - base;
  float lo = texelFetch(u_linearLut, packedTexel(i0), 0).r;
  float hi = texelFetch(u_linearLut, packedTexel(min(${LINEAR_STEPS}, i0 + 1)), 0).r;
  float linear = lo * (1.0 - frac) + hi * frac;
  float x = min(1.0, linear * gain);
  float o = x > 0.0 ? pow(x, 1.0 / 2.2) : 0.0;
  return uint(floor(o * MAX16 + 0.5));
}

// The LINEAR_LUT read of expose(), for dynamic range compression's guide.
float linearOf(uint value) {
  float idx = (float(value) / MAX16) * ${f(LINEAR_STEPS)};
  float base = floor(idx);
  int i0 = int(base);
  float lo = texelFetch(u_linearLut, packedTexel(i0), 0).r;
  float hi = texelFetch(u_linearLut, packedTexel(min(${LINEAR_STEPS}, i0 + 1)), 0).r;
  return lo * (1.0 - (idx - base)) + hi * (idx - base);
}

float drcRangeWeight(float d) {
  float pos = d * u_drcRangeScale;
  if (pos >= float(u_drcRangeSize)) return texelFetch(u_drcRange, packedTexel(u_drcRangeSize), 0).r;
  int i = int(pos);
  float lo = texelFetch(u_drcRange, packedTexel(i), 0).r;
  float hi = texelFetch(u_drcRange, packedTexel(i + 1), 0).r;
  return lo + (hi - lo) * (pos - float(i));
}

// drcLimitGain (pipeline/dynamicRange.js): the gain held inside the frame
// (u_drcLimits: low extreme, middle, high extreme, on).
float drcLimitGain(float g, float h) {
  if (u_drcLimits.w < 0.5) return g;
  if (g > 0.0) {
    float c = min(u_drcLimits.y, u_drcLimits.z - ${f(DRC_LIMIT_MARGIN)});
    float w = (u_drcLimits.z - c) * ${f(DRC_LIMIT_SOFT)};
    float t = h + g;
    if (t <= c) return g;
    if (w <= 1e-6) return h >= c ? 0.0 : c - h;
    float ft = c + w * (1.0 - exp(-(t - c) / w));
    float fh = h <= c ? h : c + w * (1.0 - exp(-(h - c) / w));
    return ft - fh;
  }
  if (g < 0.0) {
    float c = max(u_drcLimits.y, u_drcLimits.x + ${f(DRC_LIMIT_MARGIN)});
    float w = (c - u_drcLimits.x) * ${f(DRC_LIMIT_SOFT)};
    float t = h + g;
    if (t >= c) return g;
    if (w <= 1e-6) return h <= c ? 0.0 : c - h;
    float ft = c - w * (1.0 - exp(-(c - t) / w));
    float fh = h >= c ? h : c - w * (1.0 - exp(-(c - h) / w));
    return ft - fh;
  }
  return g;
}

// Dynamic range compression's stops at texel p of a frame of the given size
// (exposeDrcReference / render/dynamicRangeGpu.js): the map's four cells
// weighted by distance and by how close their luminance is to the pixel's.
float drcStops(float L, ivec2 p, ivec2 size) {
  float h = log(clamp(L, 0.0, 1.0) + ${f(DRC_EPSILON)});
  float fx = clamp((float(p.x) + 0.5) / float(size.x) * float(u_drcGrid.x) - 0.5, 0.0, float(u_drcGrid.x - 1));
  float fy = clamp((float(p.y) + 0.5) / float(size.y) * float(u_drcGrid.y) - 0.5, 0.0, float(u_drcGrid.y - 1));
  int x0 = int(fx), y0 = int(fy);
  int x1 = min(x0 + 1, u_drcGrid.x - 1), y1 = min(y0 + 1, u_drcGrid.y - 1);
  float wx = fx - float(x0), wy = fy - float(y0);
  vec2 m00 = texelFetch(u_drcMap, ivec2(x0, y0), 0).rg;
  vec2 m01 = texelFetch(u_drcMap, ivec2(x1, y0), 0).rg;
  vec2 m10 = texelFetch(u_drcMap, ivec2(x0, y1), 0).rg;
  vec2 m11 = texelFetch(u_drcMap, ivec2(x1, y1), 0).rg;
  float w00 = (1.0 - wx) * (1.0 - wy) * drcRangeWeight(abs(h - m00.g));
  float w01 = wx * (1.0 - wy) * drcRangeWeight(abs(h - m01.g));
  float w10 = (1.0 - wx) * wy * drcRangeWeight(abs(h - m10.g));
  float w11 = wx * wy * drcRangeWeight(abs(h - m11.g));
  float sum = w00 + w01 + w10 + w11;
  float g = sum > 1e-9
    ? (w00 * m00.r + w01 * m01.r + w10 * m10.r + w11 * m11.r) / sum
    : (1.0 - wy) * ((1.0 - wx) * m00.r + wx * m01.r) + wy * ((1.0 - wx) * m10.r + wx * m11.r);
  bool brightens = u_drcShares.z > 0.5 ? g < 0.0 : g > 0.0;
  g *= brightens ? u_drcShares.x : u_drcShares.y;
  g = clamp(g, ${f(-DRC_MAX_LOG_GAIN)}, ${f(DRC_MAX_LOG_GAIN)});
  return drcLimitGain(g, h) * ${f(Math.LOG2E)};
}

// applyHSLAdjustments, including its exact strict-maximum skip.
uvec3 hslStage(uvec3 c) {
  if (u_hueSkip != 0) {
    bool moved = c.r > c.g && c.r > c.b ? u_bandActive.x != 0
      : c.g > c.r && c.g > c.b ? u_bandActive.y != 0
      : c.b > c.r && c.b > c.g ? u_bandActive.z != 0
      : false;
    if (!moved) return c;
  }
  float invMax = 1.0 / MAX16;
  float r = float(c.r) * invMax;
  float g = float(c.g) * invMax;
  float b = float(c.b) * invMax;
  float mx, mn;
  if (r > g) {
    mx = r > b ? r : b;
    mn = g < b ? g : b;
  } else {
    mx = g > b ? g : b;
    mn = r < b ? r : b;
  }
  float d = mx - mn;
  float l = (mx + mn) * 0.5;
  if (d < 1e-6) return c;
  float h;
  if (mx == r) h = ((g - b) / d + (g < b ? 6.0 : 0.0)) / 6.0;
  else if (mx == g) h = ((b - r) / d + 2.0) / 6.0;
  else h = ((r - g) / d + 4.0) / 6.0;
  float invD = 1.0 / (l > 0.5 ? 2.0 - mx - mn : mx + mn);
  float s = d * invD;
  int hIdx = clamp(int(h * ${f(HUE_TABLE_SIZE)}), 0, ${HUE_TABLE_SIZE - 1});
  vec4 w = texelFetch(u_hueWeights, packedTexel(hIdx), 0);
  h += w.r * u_hueShift.r + w.g * u_hueShift.g + w.b * u_hueShift.b;
  h = h - floor(h);
  float satAdj = w.r * u_satFactor.r + w.g * u_satFactor.g + w.b * u_satFactor.b;
  s = clamp(s * (1.0 + satAdj), 0.0, 1.0);
  vec3 o;
  if (s < 1e-6) {
    o = vec3(l);
  } else {
    float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
    float p = 2.0 * l - q;
    o = vec3(hue2rgb(p, q, h + 1.0 / 3.0), hue2rgb(p, q, h), hue2rgb(p, q, h - 1.0 / 3.0));
  }
  return uvec3(clamp(o * MAX16 + 0.5, 0.0, MAX16));
}

vec3 profileTexel(ivec3 r) {
  // The baked table is r-major (b fastest), a 3D texture's fastest axis is x.
  return vec3(texelFetch(u_lut3d, ivec3(r.z, r.y, r.x), 0).rgb);
}

// applyLut3D: trilinear over the baked ${PROFILE_LUT_SIZE}^3 table, strength blend.
uvec3 lut3dStage(uvec3 c) {
  vec3 v = vec3(c);
  vec3 grid = v * (${f(PROFILE_LUT_SIZE - 1)} / MAX16);
  ivec3 i0 = min(ivec3(grid), ivec3(${PROFILE_LUT_SIZE - 2}));
  vec3 fr = grid - vec3(i0);
  vec3 fr1 = 1.0 - fr;
  vec3 x00 = profileTexel(i0) * fr1.z + profileTexel(i0 + ivec3(0, 0, 1)) * fr.z;
  vec3 x01 = profileTexel(i0 + ivec3(0, 1, 0)) * fr1.z + profileTexel(i0 + ivec3(0, 1, 1)) * fr.z;
  vec3 x10 = profileTexel(i0 + ivec3(1, 0, 0)) * fr1.z + profileTexel(i0 + ivec3(1, 0, 1)) * fr.z;
  vec3 x11 = profileTexel(i0 + ivec3(1, 1, 0)) * fr1.z + profileTexel(i0 + ivec3(1, 1, 1)) * fr.z;
  vec3 lut = (x00 * fr1.y + x01 * fr.y) * fr1.x + (x10 * fr1.y + x11 * fr.y) * fr.x;
  vec3 o = v * u_lut3dInvStr + lut * u_lut3dStr;
  return uvec3(clamp(floor(o + 0.5), 0.0, MAX16));
}

void main() {
  ivec2 p = texelOfFragment(textureSize(u_prepared, 0));
  uvec4 src = texelFetch(u_prepared, p, 0);
  if (u_prepared8 != 0) src *= 257u;
  uvec3 c = src.rgb;
  float stops = u_stopsOn != 0 ? texelFetch(u_stops, p, 0).r : 0.0;
  ivec2 frameSize = textureSize(u_prepared, 0);
  if (u_mode == 1) {
    float y = float(c.r) * u_mix.r + float(c.g) * u_mix.g + float(c.b) * u_mix.b;
    uint grey = uint(int(floor(y + 0.5)) & 0xFFFF);
    if (u_preSatOn != 0) grey = texelFetch(u_preSatRamp, tableTexel(grey), 0).r;
    if (u_drcOn != 0) stops += drcStops(linearOf(grey) * ${f(DRC_LUMA[0] + DRC_LUMA[1] + DRC_LUMA[2])}, p, frameSize);
    if (stops != 0.0) grey = expose(grey, stops);
    c = texelFetch(u_toneLut, tableTexel(grey), 0).rgb;
  } else {
    if (u_preSatOn != 0) c = saturate16(c, u_preSat, 1.0, u_preSatRamp);
    if (u_positiveOn != 0 && src.a != 0u) c = positiveStage(c);
    float protectWeight = 0.0;
    if (u_drcOn != 0) {
      float s = drcStops(${f(DRC_LUMA[0])} * linearOf(c.r) + ${f(DRC_LUMA[1])} * linearOf(c.g) + ${f(DRC_LUMA[2])} * linearOf(c.b), p, frameSize);
      float darkening = u_drcShares.z > 0.5 ? s : -s;
      if (u_drcProtect > 0.0 && darkening > 0.0) protectWeight = floor(min(darkening / ${f(DRC_PROTECT_STOPS)}, 1.0) * 255.0 + 0.5);
      stops += s;
    }
    if (stops != 0.0) c = uvec3(expose(c.r, stops), expose(c.g, stops), expose(c.b, stops));
    c = lookup3(u_toneLut, c);
    if (u_hslOn != 0) c = hslStage(c);
    if (u_lut3dOn != 0) c = lut3dStage(c);
    if (u_satOn != 0) c = saturate16(c, u_sat, u_satDeep, u_satRamp);
    if (protectWeight > 0.0) {
      // applyDrcProtection: chroma towards the Rec. 709 luminance.
      vec3 v = vec3(c);
      float Y = ${f(DRC_LUMA[0])} * v.r + ${f(DRC_LUMA[1])} * v.g + ${f(DRC_LUMA[2])} * v.b;
      float keep = 1.0 - protectWeight * (u_drcProtect / 255.0);
      c = uvec3(clamp(floor(Y + (v - Y) * keep + 0.5), 0.0, MAX16));
    }
    if (u_paperOn != 0) c = lookup3(u_paperLut, c);
  }
  outColor = vec4(displayStep3(vec3(c >> 8u) / 255.0, p), 1.0);
}
`;
}

export const APPLY_FRAGMENT_SHADER = applyFragmentShader(false);
export const APPLY_MODES_FRAGMENT_SHADER = applyFragmentShader(true);

// ---- WebGL1 fallback (GLSL ES 1.00): Step 3 on the exact 8-bit frame ----

export const VERTEX_SHADER_100 = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  // Rows are uploaded top-down as stored. Flipping here instead of with
  // UNPACK_FLIP_Y_WEBGL spares the browser a flipped copy per upload;
  // the framebuffer keeps its bottom-up orientation.
  v_uv = vec2((a_pos.x + 1.0) * 0.5, (1.0 - a_pos.y) * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

export const STEP3_FRAGMENT_SHADER_100 = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v_uv;
uniform sampler2D u_image;
uniform sampler2D u_curve;
uniform vec3 u_wb;
uniform float u_vib;
uniform vec3 u_cmy;
${HUE2RGB}
vec3 rgbToHsl(vec3 c) {
  float r = c.r, g = c.g, b = c.b;
  float maxc = max(r, max(g, b));
  float minc = min(r, min(g, b));
  float h = 0.0;
  float s = 0.0;
  float l = (maxc + minc) * 0.5;
  if (maxc != minc) {
    float d = maxc - minc;
    s = l > 0.5 ? d / (2.0 - maxc - minc) : d / (maxc + minc);
    if (maxc == r) {
      h = (g - b) / d + (g < b ? 6.0 : 0.0);
    } else if (maxc == g) {
      h = (b - r) / d + 2.0;
    } else {
      h = (r - g) / d + 4.0;
    }
    h /= 6.0;
  }
  return vec3(h, s, l);
}

vec3 hslToRgb(float h, float s, float l) {
  float r, g, b;
  if (s == 0.0) {
    r = g = b = l;
  } else {
    float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
    float p = 2.0 * l - q;
    r = hue2rgb(p, q, h + 1.0 / 3.0);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1.0 / 3.0);
  }
  return vec3(r, g, b);
}

vec3 applyCurves(vec3 c) {
  float rIdx = floor(c.r * 255.0 + 0.5);
  float gIdx = floor(c.g * 255.0 + 0.5);
  float bIdx = floor(c.b * 255.0 + 0.5);
  vec4 cr = texture2D(u_curve, vec2((rIdx + 0.5) / 256.0, 0.5));
  vec4 cg = texture2D(u_curve, vec2((gIdx + 0.5) / 256.0, 0.5));
  vec4 cb = texture2D(u_curve, vec2((bIdx + 0.5) / 256.0, 0.5));
  return vec3(cr.r, cg.g, cb.b);
}

void main() {
  vec3 c = texture2D(u_image, v_uv).rgb;
  c *= u_wb;
  c = clamp(c, 0.0, 1.0);
  if (u_vib != 0.0) {
    vec3 hsl = rgbToHsl(c);
    float s = hsl.y;
    if (u_vib >= 0.0) {
      s *= 1.0 + u_vib * (1.0 - s);
    } else {
      s *= (1.0 + u_vib);
    }
    hsl.y = clamp(s, 0.0, 1.0);
    c = hslToRgb(hsl.x, hsl.y, hsl.z);
  }
  vec3 cmy = vec3(1.0) - c;
  cmy = clamp(cmy + u_cmy, 0.0, 1.0);
  c = vec3(1.0) - cmy;
  gl_FragColor = vec4(applyCurves(c), 1.0);
}
`;
