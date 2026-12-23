/**
 * CurveEngine.js - Tone curve generation engine
 * Tone curve generation engine
 *
 * Core algorithm: tanh/atanh-based S-curve interpolation applied through
 * a multi-layer processing pipeline to generate per-channel LUT curves.
 *
 * 16-bit pipeline: LUTs are Uint16Array(65536) so applyLUT can index 16-bit
 * pixels directly without precision loss. Inner math stays in [0, 1] floats.
 */

import { checkedResponse, responseAt } from '../analysis/densityResponse.js';
import { toneProfiles } from './Presets.js';
import { printKnots, tonedZones } from '../print/printCurve.js';

const PIXEL_MAX = 65535;
const LUT_SIZE = 65536;

// --- Math primitives ---

function clamp01(x) {
  return x > 1 ? 1 : x < 0 ? 0 : x;
}

function atanh(x) {
  // Numerically stable atanh
  x = Math.max(-0.9999999, Math.min(0.9999999, x));
  return 0.5 * Math.log((1 + x) / (1 - x));
}

function logb(base, val) {
  return Math.log(val) / Math.log(base);
}

function tanhBasis(steepness, midpoint, x) {
  return Math.tanh(0.5 * steepness * (x - midpoint));
}

function tanhInterpolate(steepness, midpoint, x, scale) {
  scale = scale || 1;
  const t = x / scale;
  const num = tanhBasis(steepness, midpoint, t) - tanhBasis(steepness, midpoint, 0);
  const den = tanhBasis(steepness, midpoint, 1) - tanhBasis(steepness, midpoint, 0);
  return (num / den) * scale;
}

function atanhInterpolate(steepness, midpoint, x, scale) {
  scale = scale || 1;
  const range = tanhBasis(steepness, midpoint, 1) - tanhBasis(steepness, midpoint, 0);
  let t = range * (x / scale) + tanhBasis(steepness, midpoint, 0);
  t = Math.max(-0.9999999, Math.min(0.9999999, t));
  const result = (2 / steepness) * atanh(t) + midpoint;
  return result * scale;
}

// --- Channel mapping helpers ---

function mapChannels(channels, fn) {
  const result = [];
  for (let ch = 0; ch < channels.length; ch++) {
    result[ch] = [];
    for (let pt = 0; pt < channels[ch].length; pt++) {
      result[ch][pt] = fn(channels[ch][pt], ch + 1, pt + 1);
    }
  }
  return result;
}

function applyDifferenceLayer(base, transformed, reference) {
  return mapChannels(base, (val, ch, pt) =>
    clamp01(val + transformed[ch - 1][pt - 1] - reference[ch - 1][pt - 1])
  );
}

// --- Settings preparation ---

function autoToneGamma(channelData) {
  const avgMean = (channelData[0].meanPoint + channelData[1].meanPoint + channelData[2].meanPoint) / 3;
  if (avgMean <= 0 || avgMean >= 1) return 1;
  let gamma = 1 / logb(0.5, avgMean);
  return Math.max(0.8, Math.min(1.1, gamma));
}

function prepareSettings(channelData, settings) {
  const profileKey = settings.toneProfile || 'standard';
  const profile = toneProfiles[profileKey] || toneProfiles.standard;

  let autoGamma = 1;
  if (profile.autoTone) {
    const rawGamma = autoToneGamma(channelData);
    const autoToneLevel = settings.autoToneLevel ?? 1;
    autoGamma = 1 + (rawGamma - 1) * autoToneLevel;
  }

  return {
    // Channel slots follow the engine-wide convention cyan->R, tint->G, temp->B,
    // the same order colorLinearLayer, shadowColorLayer and computeAutoColor use.
    // These three were previously wired as cyan:=temp, temp:=temperature, which
    // pushed the white-balance temperature (plus the automatic gray-point and
    // film-WB corrections) onto the red channel and left settings.cyan unread.
    cyan: 1 - (settings.cyan || 0) * 0.01,
    tint: 1 - (settings.tint || 0) * 0.01,
    temp: 1 - (settings.temp || 0) * 0.01,
    wbCyan: -(settings.wbCyan || 0) / 255,
    wbTint: -(settings.wbTint || 0) / 255,
    wbTemp: -(settings.wbTemp || 0) / 255,
    // The brightness gamma is 1/(1 + b*0.02): it divides by zero at b = -50 and
    // goes negative below that, which turns Math.pow(x, gamma) into an inverting
    // curve and pushed mid-tones to white. Floor the divisor so the darkest
    // setting saturates at gamma 10 (reached at b = -45, unchanged below that).
    brightness: (1 / Math.max(1 + (settings.brightness || 0) * 0.02, 0.1)) *
                (1 / (profile.defaultGamma || 1)) *
                (1 / autoGamma),
    exposure: Number.isFinite(settings.exposure) ? settings.exposure : 0,
    contrast: (settings.contrast || 0) + (profile.defaultContrast || 0),
    highlights: (settings.highlights || 0) + (profile.defaultHighlights || 0) + ((settings.glow || 0) / 1.5),
    shadows: (settings.shadows || 0) + (profile.defaultShadows || 0) - ((settings.fade || 0) / 1.5),
    blacks: (settings.blacks || 0) + (profile.defaultBlacks || 0) + (settings.fade || 0),
    whites: (settings.whites || 0) + (profile.defaultWhites || 0) - (settings.glow || 0),
    shadowRange: settings.shadowRange ?? 5,
    highlightRange: settings.highlightRange ?? 5,
    shadowCyan: settings.shadowCyan ?? 0,
    shadowTint: settings.shadowTint ?? 0,
    shadowTemp: settings.shadowTemp ?? 0,
    highlightCyan: settings.highlightCyan ?? 0,
    highlightTint: settings.highlightTint ?? 0,
    highlightTemp: settings.highlightTemp ?? 0,
  };
}

// --- Curve resolution ---

function getCurveResolution(curveWidth, settings) {
  const type = settings.curvePrecision || 'auto';
  if (type === 'auto') {
    if (curveWidth <= 30) return 3;
    if (curveWidth <= 70) return 5;
    if (curveWidth < 128) return 7;
    return 9;
  }
  if (type === 'smooth') return 4;
  if (type === 'precise') return 14;
  return 8;
}

// --- Base grid ---

function createBaseGrid(resolution) {
  const grid = [[], [], []];
  for (let ch = 0; ch < 3; ch++) {
    for (let i = 0; i < resolution; i++) {
      grid[ch][i] = i / (resolution - 1);
    }
  }
  return grid;
}

// --- Tone adjustment layers ---

// Darkening scale for a negative exposure value, expressed in slider units
// (u = -exposure). The original curve, 1 - 0.008u/(1 - 0.02u), crosses zero at
// u ~= 35.7 and turns negative beyond it (NaN at u = 50), so every exposure
// below about -36 rendered a black frame even though the slider reaches -300.
// Keep that curve verbatim up to u = 20 and continue with the exponential that
// matches its value and slope there: monotone, strictly positive, and identical
// to the old response across the range people actually used.
const EXPOSURE_TAIL_START = 20;
const EXPOSURE_TAIL_SCALE = 1 - (0.008 * EXPOSURE_TAIL_START) / (1 - 0.02 * EXPOSURE_TAIL_START);
const EXPOSURE_TAIL_DECAY =
  (0.008 / Math.pow(1 - 0.02 * EXPOSURE_TAIL_START, 2)) / EXPOSURE_TAIL_SCALE;

function exposureDarkenScale(u) {
  if (u <= EXPOSURE_TAIL_START) {
    return 1 - (0.008 * u) / (1 - 0.02 * u);
  }
  return EXPOSURE_TAIL_SCALE * Math.exp(-EXPOSURE_TAIL_DECAY * (u - EXPOSURE_TAIL_START));
}

function exposureLayer(channels, exposureValue) {
  if (!exposureValue) return channels;
  if (exposureValue > 0) {
    const power = 1 + exposureValue * 0.02;
    return mapChannels(channels, (x) => 1 - Math.pow(1 - x, power));
  }
  const scale = exposureDarkenScale(-exposureValue);
  return mapChannels(channels, (x) => x * scale);
}

function gammaLayer(channels, gamma) {
  if (gamma === 1) return channels;
  return mapChannels(channels, (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    return Math.pow(x, gamma);
  });
}

function contrastLayer(channels, contrast) {
  if (Math.abs(contrast) < 1) return channels;
  const midpoint = 0.5;
  if (contrast >= 1) {
    const steepness = 1 + contrast * 0.2;
    return mapChannels(channels, (x) => tanhInterpolate(steepness, midpoint, x));
  }
  const steepness = 1 + Math.abs(contrast) * 0.1;
  return mapChannels(channels, (x) => atanhInterpolate(steepness, midpoint, x));
}

function highlightsLayer(channels, highlights) {
  if (Math.abs(highlights) < 1) return channels;
  const midpoint = 0.75;
  const threshold = 0.9;
  const steepness = 0.5 + Math.abs(highlights) * 0.1;
  if (highlights >= 1) {
    return mapChannels(channels, (x) => {
      if (x <= 1 - threshold) return x;
      return 1 - tanhInterpolate(steepness, midpoint, 1 - x, threshold);
    });
  }
  return mapChannels(channels, (x) => {
    if (x <= 1 - threshold) return x;
    return 1 - atanhInterpolate(steepness, midpoint, 1 - x, threshold);
  });
}

function shadowsLayer(channels, shadows) {
  if (Math.abs(shadows) < 1) return channels;
  const midpoint = 0.75;
  const threshold = 0.9;
  const steepness = 0.5 + Math.abs(shadows) * 0.1;
  if (shadows >= 1) {
    return mapChannels(channels, (x) => {
      if (x >= threshold) return x;
      return atanhInterpolate(steepness, midpoint, x, threshold);
    });
  }
  return mapChannels(channels, (x) => {
    if (x >= threshold) return x;
    return tanhInterpolate(steepness, midpoint, x, threshold);
  });
}

function blacksLayer(channels, prepared) {
  const blacks = prepared.blacks;
  if (Math.abs(blacks) < 1) return channels;
  const decay = (-(prepared.shadowRange) + 1) * 0.33 + 5;

  if (blacks >= 1) {
    const lift = blacks / 255;
    return mapChannels(channels, (x) => {
      if (x >= 0.9) return x;
      return lift * Math.exp(-x * decay) + x;
    });
  }
  // Negative blacks: crush shadows
  const steepness = 0.5 + Math.abs(blacks) * 0.1;
  return mapChannels(channels, (x) => {
    if (x > 0.5) return x;
    return tanhInterpolate(steepness, 0.75, x, 0.5);
  });
}

function whitesLayer(channels, settings, prepared) {
  let whites = prepared.whites;
  const highlightRange = settings.highlightRange ?? 5;
  const decay = (-highlightRange + 1) * 0.33 + 5;

  // Combine whites with strong negative highlights
  if ((settings.highlights || 0) < -5) {
    whites += (settings.highlights || 0) / 5;
  }

  if (Math.abs(whites) < 1) return channels;

  if (whites <= -1) {
    const clip = -whites / 255;
    return mapChannels(channels, (x) => {
      if (x < 0.1) return x;
      return 1 - (clip * Math.exp(-(1 - x) * decay) + (1 - x));
    });
  }
  const steepness = 0.5 + Math.abs(whites) * 0.1;
  return mapChannels(channels, (x) => {
    if (x < 0.5) return x;
    return 1 - tanhInterpolate(steepness, 0.75, 1 - x, 0.5);
  });
}

// --- White balance layers ---

const WB_LOW = 0.1;
const WB_HIGH = 0.8;

function applyLinearFixed(channels, colorOffset) {
  const highCompl = 1 - WB_HIGH;
  return mapChannels(channels, (x, ch) => {
    const offset = colorOffset[ch - 1];
    if (offset === 0) return x;
    if (x <= 0 || x >= 1) return clamp01(x);
    if (x > WB_HIGH) {
      const blend = (1 - x) / highCompl;
      return clamp01(x + offset * blend);
    }
    if (x < WB_LOW) {
      return clamp01(x + offset * (x / WB_LOW));
    }
    return clamp01(x + offset);
  });
}

function applyLinearDynamic(channels, colorOffset) {
  const highCompl = 1 - WB_HIGH;
  return mapChannels(channels, (x, ch) => {
    const offset = colorOffset[ch - 1];
    if (offset === 0) return x;
    if (x <= 0 || x >= 1) return clamp01(x);
    const scaled = offset * (0.2 + 0.8 * x);
    if (x > WB_HIGH) {
      const blend = (1 - x) / highCompl;
      return clamp01(x + scaled * blend);
    }
    if (x < WB_LOW) {
      return clamp01(x + scaled * (x / WB_LOW));
    }
    return clamp01(x + scaled);
  });
}

function applyShadowWeighted(channels, colorOffset) {
  return mapChannels(channels, (x, ch) => {
    const offset = colorOffset[ch - 1];
    if (offset === 0 || x <= 0 || x >= 1) return x;
    const gamma = 1 + offset * 4;
    if (gamma <= 0.01) return x;
    return clamp01(Math.pow(x, 1 / gamma));
  });
}

function applyHighlightWeighted(channels, colorOffset) {
  return mapChannels(channels, (x, ch) => {
    const offset = colorOffset[ch - 1];
    if (offset === 0 || x <= 0 || x >= 1) return x;
    const gamma = 1 + offset * 4;
    if (gamma <= 0.01) return x;
    return clamp01(1 - Math.pow(1 - x, gamma));
  });
}

function applyMidtoneWeighted(channels, colorOffset) {
  return mapChannels(channels, (x, ch) => {
    const offset = colorOffset[ch - 1];
    if (offset === 0 || x <= 0 || x >= 1) return x;
    const gamma = 1 + offset * 4;
    if (gamma <= 0.01) return x;
    const shadow = clamp01(Math.pow(x, 1 / gamma));
    const highlight = clamp01(1 - Math.pow(1 - x, gamma));
    return (shadow + highlight) / 2;
  });
}

function colorLinearLayer(channels, settings) {
  const wbTint = -(settings.wbTint || 0) / 255;
  const wbTemp = -(settings.wbTemp || 0) / 255;
  const wbCyan = -(settings.wbCyan || 0) / 255;
  const wbTonality = settings.wbTonality || 'addDensity';
  const wbMethod = settings.wbMethod || 'linearFixed';

  let colorOffset;
  let brightnessMultiplier = 1;

  switch (wbTonality) {
    case 'neutralDensity':
      colorOffset = [
        -(wbTemp / 2 + wbTint / 2),
        -(wbTemp / 2 - wbTint / 2),
        wbTemp / 2 - wbTint / 2,
      ];
      break;
    case 'subtractDensity': {
      const denom = (1 - wbTemp * 0.5) * (1 - wbTint * 0.5);
      brightnessMultiplier = Math.abs(denom) > 0.001 ? 1 / denom : 1;
      colorOffset = [
        -(wbTemp + wbTint),
        0,
        0,
      ];
      break;
    }
    case 'tempTintDensity':
      colorOffset = [
        -wbTint / 2,
        0,
        wbTemp - wbTint / 2,
      ];
      break;
    case 'addDensity':
    default:
      colorOffset = [wbCyan, wbTint, wbTemp];
      break;
  }

  if (colorOffset[0] === 0 && colorOffset[1] === 0 && colorOffset[2] === 0 && brightnessMultiplier === 1) {
    return channels;
  }

  if (brightnessMultiplier !== 1) {
    channels = mapChannels(channels, (x) => clamp01(x * brightnessMultiplier));
  }

  switch (wbMethod) {
    case 'linearDynamic':
      return applyLinearDynamic(channels, colorOffset);
    case 'shadowWeighted':
      return applyShadowWeighted(channels, colorOffset);
    case 'highlightWeighted':
      return applyHighlightWeighted(channels, colorOffset);
    case 'midtoneWeighted':
      return applyMidtoneWeighted(channels, colorOffset);
    case 'linearFixed':
    default:
      return applyLinearFixed(channels, colorOffset);
  }
}

function colorGammaLayer(channels, colorMultipliers) {
  return mapChannels(channels, (x, ch) => {
    const mult = colorMultipliers[ch - 1];
    if (mult === 1) return x;
    const shift = (1 - mult) / 4;
    const adjusted = x - shift;
    if (x <= 0 || x >= 1) return x;
    if (adjusted >= 1) return 1;
    if (x > 0.8) {
      const blend = (1 - x) / 0.2;
      return x - shift * blend;
    }
    if (adjusted <= 0) return 0;
    return adjusted;
  });
}

// --- Shadow/Highlight color toning ---

function shadowColorLayer(channels, settings) {
  const midpoint = 0.75;
  const colorScale = 0.125;
  const shadowBound = 0.9 - (10 - (settings.shadowRange ?? 5)) * 0.0444;
  const colorSettings = [-(settings.shadowCyan ?? 0), -(settings.shadowTint ?? 0), -(settings.shadowTemp ?? 0)];

  return mapChannels(channels, (x, ch) => {
    const colorVal = colorSettings[ch - 1];
    if (colorVal === 0) return x;
    if (x >= shadowBound) return x;

    const rangeFactor = 1 + (10 - (settings.shadowRange ?? 5)) / 18;
    const steepness = 0.75 + Math.abs(colorVal) * rangeFactor * colorScale;

    if (colorVal > 0) {
      return atanhInterpolate(steepness, midpoint, x, shadowBound);
    }
    return tanhInterpolate(steepness, midpoint, x, shadowBound);
  });
}

function midtoneColorLayer(channels, settings) {
  const colorScale = 0.1;
  const midCenter = 0.5;
  const midWidth = 0.35;
  const colorSettings = [-(settings.midCyan ?? 0), -(settings.midTint ?? 0), -(settings.midTemp ?? 0)];

  return mapChannels(channels, (x, ch) => {
    const colorVal = colorSettings[ch - 1];
    if (colorVal === 0) return x;

    // Bell-curve weight centered at midCenter
    const dist = (x - midCenter) / midWidth;
    const weight = Math.exp(-0.5 * dist * dist);
    if (weight < 0.01) return x;

    const shift = colorVal * colorScale * weight / 255;
    return clamp01(x + shift);
  });
}

function highlightColorLayer(channels, settings) {
  const midpoint = 0.75;
  const colorScale = 0.125;
  const highlightBound = 0.9 - (10 - (settings.highlightRange ?? 5)) * 0.0444;
  const colorSettings = [-(settings.highlightCyan ?? 0), -(settings.highlightTint ?? 0), -(settings.highlightTemp ?? 0)];

  return mapChannels(channels, (x, ch) => {
    const colorVal = colorSettings[ch - 1];
    if (colorVal === 0) return x;
    if (x <= 1 - highlightBound) return x;

    const rangeFactor = 1 + (10 - (settings.highlightRange ?? 5)) / 18;
    const steepness = 0.75 + Math.abs(colorVal) * rangeFactor * colorScale;

    if (colorVal > 0) {
      return 1 - tanhInterpolate(steepness, midpoint, 1 - x, highlightBound);
    }
    return 1 - atanhInterpolate(steepness, midpoint, 1 - x, highlightBound);
  });
}

// --- Invert (negative -> positive flip) ---

function invertCurve(channels) {
  const len = channels[0].length;
  return mapChannels(channels, (_x, ch, pt) => channels[ch - 1][len - pt]);
}

// --- Soft clip layer ---

function softClipLayer(channels, whiteClips, blackClips) {
  return mapChannels(channels, (x, ch) => {
    const wc = whiteClips[ch - 1] || 0;
    const bc = blackClips[ch - 1] || 0;
    if (wc === 0 && bc === 0) return x;
    const whiteScale = (255 - wc) / 255;
    const blackScale = bc / 255;
    return x * (whiteScale - blackScale) + blackScale;
  });
}

// --- Color protected clamp ---

function colorProtectedClamp(channels) {
  const numPts = channels[0].length;
  for (let pt = 0; pt < numPts; pt++) {
    let r = channels[0][pt];
    let g = channels[1][pt];
    let b = channels[2][pt];

    const maxVal = Math.max(r, g, b);
    const minVal = Math.min(r, g, b);
    if (maxVal <= 1 && minVal >= 0) continue;

    const avg = (r + g + b) / 3;

    if (maxVal > 1 && avg < maxVal) {
      const ratio = (1 - avg) / (maxVal - avg);
      r = avg + (r - avg) * ratio;
      g = avg + (g - avg) * ratio;
      b = avg + (b - avg) * ratio;
    }

    if (minVal < 0 && avg > minVal) {
      const newMin = Math.min(r, g, b);
      if (newMin < 0) {
        const ratio = avg / (avg - newMin);
        r = avg + (r - avg) * ratio;
        g = avg + (g - avg) * ratio;
        b = avg + (b - avg) * ratio;
      }
    }

    channels[0][pt] = clamp01(r);
    channels[1][pt] = clamp01(g);
    channels[2][pt] = clamp01(b);
  }
  return channels;
}

// --- Clip point computation ---

function computeClipPoints(channelData, settings) {
  const profileKey = settings.toneProfile || 'standard';
  const profile = toneProfiles[profileKey] || toneProfiles.standard;
  const softHigh = (settings.softHigh ?? 0) + (profile.defaultSoftHigh || 0);
  const softLow = (settings.softLow ?? 0) + (profile.defaultSoftLow || 0);

  const whites = []; // per-channel white point (bright end of negative = shadow of positive)
  const blacks = []; // per-channel black point (dark end of negative = highlight of positive)
  const whiteOverflow = [0, 0, 0];
  const blackUnderflow = [0, 0, 0];

  for (let ch = 0; ch < 3; ch++) {
    let wp = channelData[ch].whitePointOrigin + softHigh;
    let bp = channelData[ch].blackPointOrigin - softLow;

    if (wp < 0) {
      whiteOverflow[ch] = -wp;
      wp = 0;
    }
    if (bp > PIXEL_MAX) {
      blackUnderflow[ch] = bp - PIXEL_MAX;
      bp = PIXEL_MAX;
    }
    whites[ch] = wp;
    blacks[ch] = bp;
  }

  const widths = [
    blacks[0] - whites[0],
    blacks[1] - whites[1],
    blacks[2] - whites[2],
  ];

  return { whites, blacks, widths, whiteOverflow, blackUnderflow };
}

// --- Build raw curve (scale normalized to pixel coordinates) ---

function buildRawCurve(channelData, settings, normalizedGrid) {
  // 6-pixel soft clip in 8-bit space → scaled to 16-bit pixel domain.
  const SOFT_CLIP = 6 * 257;
  const clip = computeClipPoints(channelData, settings);
  const numPoints = normalizedGrid[0].length;
  const raw = [[], [], []];

  // For negative mode, swap softHighlights/softShadows semantics
  const isNeg = (settings.imageType || 'negative') === 'negative';
  const useSoftHigh = isNeg ? settings.softHighlights : settings.softShadows;
  const useSoftLow = isNeg ? settings.softShadows : settings.softHighlights;

  for (let i = 0; i < numPoints; i++) {
    for (let ch = 0; ch < 3; ch++) {
      raw[ch][i] = clip.whites[ch] + normalizedGrid[ch][i] * clip.widths[ch];
    }

    // Soft highlight clipping (first point)
    if (i === 0 && useSoftHigh) {
      if (raw[0][0] > SOFT_CLIP && raw[1][0] > SOFT_CLIP && raw[2][0] > SOFT_CLIP) {
        raw[0][0] -= SOFT_CLIP;
        raw[1][0] -= SOFT_CLIP;
        raw[2][0] -= SOFT_CLIP;
      }
    }

    // Soft shadow clipping (last point)
    if (i === numPoints - 1 && useSoftLow) {
      const threshold = PIXEL_MAX - SOFT_CLIP;
      if (raw[0][i] < threshold && raw[1][i] < threshold && raw[2][i] < threshold) {
        raw[0][i] += SOFT_CLIP;
        raw[1][i] += SOFT_CLIP;
        raw[2][i] += SOFT_CLIP;
      }
    }
  }

  return { raw, clip };
}

// --- Main entry point ---

/**
 * Generate tone curve LUTs from channel analysis data and user settings.
 * @param {Object[]} channelData - [{whitePointOrigin, blackPointOrigin, meanPoint}, ...] for R,G,B
 * @param {Object} settings - All user parameters
 * @returns {Object} { r: Uint8Array(256), g: Uint8Array(256), b: Uint8Array(256) } - LUT per channel
 */
export function generateCurves(channelData, settings) {
  const imageType = settings.imageType || 'negative';

  // 1. Prepare settings
  const prepared = prepareSettings(channelData, settings);
  if (imageType !== 'positive' && channelData[0].print) return generatePrintCurves(channelData, settings, prepared);

  // 2. Compute clip points
  const clip = computeClipPoints(channelData, settings);
  const minWidth = Math.min(...clip.widths);

  // 3. Set curve resolution
  const resolution = getCurveResolution(minWidth, settings);

  // 4. Create base grid
  let curve = createBaseGrid(resolution);

  // 5. Build raw curve
  const { raw } = buildRawCurve(channelData, settings, curve);

  // 6. Color multipliers
  const colorMults = [prepared.cyan, prepared.tint, prepared.temp];

  // 7. Apply layers in order
  const hasWbColor = prepared.wbTint !== 0 || prepared.wbTemp !== 0 || prepared.wbCyan !== 0;

  // Color first (default)
  const layerOrder = settings.layerOrder || 'colorFirst';
  if (layerOrder === 'colorFirst') {
    if (hasWbColor) {
      curve = colorLinearLayer(curve, settings);
    }
    curve = colorGammaLayer(curve, colorMults);
  }

  // Tone layers
  curve = exposureLayer(curve, prepared.exposure);
  curve = gammaLayer(curve, prepared.brightness);
  curve = contrastLayer(curve, prepared.contrast);
  curve = highlightsLayer(curve, prepared.highlights);
  curve = shadowsLayer(curve, prepared.shadows);
  curve = blacksLayer(curve, prepared);
  curve = whitesLayer(curve, settings, prepared);

  // Soft clip
  curve = softClipLayer(curve, clip.whiteOverflow, clip.blackUnderflow);

  // Tones first alternative order
  if (layerOrder === 'tonesFirst') {
    const refGrid = createBaseGrid(resolution);
    if (hasWbColor) {
      const colorCurve = colorLinearLayer(refGrid, settings);
      curve = applyDifferenceLayer(curve, colorCurve, refGrid);
    }
    const gammaCurve = colorGammaLayer(refGrid, colorMults);
    curve = applyDifferenceLayer(curve, gammaCurve, refGrid);
  }

  // Highlight & shadow color toning
  if ((settings.highlightCyan ?? 0) !== 0 || (settings.highlightTint ?? 0) !== 0 || (settings.highlightTemp ?? 0) !== 0) {
    curve = highlightColorLayer(curve, settings);
  }
  if ((settings.shadowCyan ?? 0) !== 0 || (settings.shadowTint ?? 0) !== 0 || (settings.shadowTemp ?? 0) !== 0) {
    curve = shadowColorLayer(curve, settings);
  }
  if ((settings.midCyan ?? 0) !== 0 || (settings.midTint ?? 0) !== 0 || (settings.midTemp ?? 0) !== 0) {
    curve = midtoneColorLayer(curve, settings);
  }

  // Color protected clamp (preserves channel ratios on overflow)
  curve = colorProtectedClamp(curve);

  // 8. Invert for negative mode; skip for positive
  const finalCurve = imageType === 'positive' ? curve : invertCurve(curve);

  // 9. Build interleaved curve points (X=raw input in [0,65535], Y=output*65535)
  const curvePoints = [[], [], []];
  for (let ch = 0; ch < 3; ch++) {
    const response = imageType !== 'positive' && settings.colorModel === 'neutral-axis'
      ? checkedResponse(channelData[ch].densityResponse) : null;
    for (let pt = 0; pt < curve[0].length; pt++) {
      curvePoints[ch].push({
        x: Math.round(response ? responseAt(response, raw[ch][pt]) : raw[ch][pt]),
        y: Math.round(finalCurve[ch][pt] * PIXEL_MAX),
      });
    }
  }

  // 10. Interpolate to full 65536-entry LUT
  return {
    r: interpolateToLUT(curvePoints[0]),
    g: interpolateToLUT(curvePoints[1]),
    b: interpolateToLUT(curvePoints[2]),
  };
}

/**
 * The print model's curves (silvercore/print): exposure, filtration and grade act
 * in stops before the paper's own curve; the local tone and split-colour sliders
 * then shape the finished print, as they do in every other model. A black and white
 * print has tones for colours.
 */
function generatePrintCurves(channelData, chosen, prepared) {
  const settings = channelData[0].print.grey ? tonedZones(chosen) : chosen;
  const { x, y } = printKnots(channelData, { ...settings, contrast: prepared.contrast });
  let curve = y;
  curve = gammaLayer(curve, prepared.brightness);
  curve = highlightsLayer(curve, prepared.highlights);
  curve = shadowsLayer(curve, prepared.shadows);
  curve = blacksLayer(curve, prepared);
  curve = whitesLayer(curve, settings, prepared);
  if (settings.highlightCyan || settings.highlightTint || settings.highlightTemp) curve = highlightColorLayer(curve, settings);
  if (settings.shadowCyan || settings.shadowTint || settings.shadowTemp) curve = shadowColorLayer(curve, settings);
  if (settings.midCyan || settings.midTint || settings.midTemp) curve = midtoneColorLayer(curve, settings);
  const luts = curve.map((values, ch) => interpolateToLUT(values.map((value, pt) => ({
    x: x[ch][pt], y: Math.round(clamp01(value) * PIXEL_MAX),
  }))));
  return { r: luts[0], g: luts[1], b: luts[2] };
}

/**
 * Interpolate sparse curve points to a full 65536-entry LUT: entries at or
 * before the first knot take its value, entries at or past the last knot take
 * the last one, and every entry between two knots is their linear
 * interpolation, rounded and clamped to [0, 65535]. Sorts `points` by x.
 *
 * Every slider tick of the GPU preview builds three of these on the main
 * thread (#272), so the integer knots generateCurves makes are walked segment
 * by segment: each entry gets the same float64 expression, in the same order,
 * as the entry-by-entry loop it replaced, with the knots read once per segment
 * instead of searched for per entry. Knots that are not integers take that
 * loop (interpolateEntries), so every input gives the same table as before.
 */
export function interpolateToLUT(points) {
  // Sort by x
  points.sort((a, b) => a.x - b.x);
  const n = points.length;
  for (let k = 0; k < n; k++) {
    if (!Number.isInteger(points[k].x)) return interpolateEntries(points);
  }

  const lut = new Uint16Array(LUT_SIZE);
  const x0 = points[0].x;
  const lastX = points[n - 1].x;
  const firstY = points[0].y < 0 ? 0 : points[0].y > PIXEL_MAX ? PIXEL_MAX : points[0].y;
  const lastY = points[n - 1].y < 0 ? 0 : points[n - 1].y > PIXEL_MAX ? PIXEL_MAX : points[n - 1].y;

  // i <= x0: the first knot's value.
  const headEnd = Math.min(x0, LUT_SIZE - 1);
  if (headEnd >= 0) lut.fill(firstY, 0, headEnd + 1);

  // x0 < i < lastX: segment l serves x_l < i <= x_(l+1), the first knot at or
  // past i (the entry loop's progressive index). A zero-width segment serves
  // no entry.
  const from = Math.max(x0 + 1, 0);
  const to = Math.min(lastX - 1, LUT_SIZE - 1);
  if (from <= to) {
    for (let l = 0; l < n - 1; l++) {
      const p0 = points[l];
      const p1 = points[l + 1];
      const start = Math.max(p0.x + 1, from);
      const end = Math.min(p1.x, to);
      if (start > end) continue;
      const px = p0.x;
      const py = p0.y;
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      for (let i = start; i <= end; i++) {
        const t = (i - px) / dx;
        const v = py + t * dy;
        lut[i] = v < 0 ? 0 : v > PIXEL_MAX ? PIXEL_MAX : (v + 0.5) | 0;
      }
    }
  }

  // i >= lastX (and past the first knot): the last knot's value.
  const tailStart = Math.max(lastX, x0 + 1, 0);
  if (tailStart <= LUT_SIZE - 1) lut.fill(lastY, tailStart);
  return lut;
}

// The entry-by-entry interpolation, for knots sorted by x. Uses linear
// interpolation with progressive index (O(n+m) instead of O(n*m)).
function interpolateEntries(points) {
  const lut = new Uint16Array(LUT_SIZE);

  const firstY = points[0].y < 0 ? 0 : points[0].y > PIXEL_MAX ? PIXEL_MAX : points[0].y;
  const lastY = points[points.length - 1].y < 0 ? 0 : points[points.length - 1].y > PIXEL_MAX ? PIXEL_MAX : points[points.length - 1].y;
  const lastX = points[points.length - 1].x;

  // Progressive index - lo only moves forward
  let lo = 0;

  for (let i = 0; i < LUT_SIZE; i++) {
    if (i <= points[0].x) {
      lut[i] = firstY;
    } else if (i >= lastX) {
      lut[i] = lastY;
    } else {
      // Advance lo pointer progressively (O(n+m) total)
      while (lo < points.length - 2 && points[lo + 1].x < i) {
        lo++;
      }
      const p0 = points[lo];
      const p1 = points[lo + 1];
      const t = (p1.x === p0.x) ? 0 : (i - p0.x) / (p1.x - p0.x);
      const v = p0.y + t * (p1.y - p0.y);
      lut[i] = v < 0 ? 0 : v > PIXEL_MAX ? PIXEL_MAX : (v + 0.5) | 0;
    }
  }

  return lut;
}
