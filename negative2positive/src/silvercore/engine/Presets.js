/**
 * Presets.js - Tone profiles, color models, film white balance, B&W mixes
 */

export const toneProfiles = {
  // The print model: the paper's curve is the tone, so nothing is added to it.
  print: {
    defaultBrightness: 0, defaultBlacks: 0, defaultWhites: 0,
    defaultShadows: 0, defaultHighlights: 0,
    defaultGamma: 1, defaultContrast: 0,
    defaultSoftHigh: 0, defaultSoftLow: 0,
    autoTone: false,
  },
  positive: {
    defaultBrightness: 0, defaultBlacks: 0, defaultWhites: 0,
    defaultShadows: 0, defaultHighlights: 0,
    defaultGamma: 1, defaultContrast: 0,
    defaultSoftHigh: 0, defaultSoftLow: 0,
    autoTone: false,
  },
  autotone: {
    defaultBrightness: 0, defaultBlacks: 5, defaultWhites: -1,
    defaultShadows: 0, defaultHighlights: 0,
    defaultGamma: 1, defaultContrast: 10,
    defaultSoftHigh: 0, defaultSoftLow: 0,
    autoTone: true,
  },
  standard: {
    defaultBrightness: 0, defaultBlacks: 2, defaultWhites: -2,
    defaultShadows: 0, defaultHighlights: 0,
    defaultGamma: 1, defaultContrast: 10,
    defaultSoftHigh: 0, defaultSoftLow: 0,
    autoTone: true,
  },
  base: {
    defaultBrightness: 0, defaultBlacks: 0, defaultWhites: 0,
    defaultShadows: 0, defaultHighlights: 0,
    defaultGamma: 1, defaultContrast: 0,
    defaultSoftHigh: -3, defaultSoftLow: -3,
    autoTone: false,
  },
  base_gamma: {
    defaultBrightness: 0, defaultBlacks: 0, defaultWhites: 0,
    defaultShadows: 0, defaultHighlights: 0,
    defaultGamma: 0.66, defaultContrast: 0,
    defaultSoftHigh: -3, defaultSoftLow: -3,
    autoTone: false,
  },
  base_flat: {
    defaultBrightness: 0, defaultBlacks: 0, defaultWhites: 0,
    defaultShadows: 0, defaultHighlights: 0,
    defaultGamma: 1, defaultContrast: 0,
    defaultSoftHigh: -15, defaultSoftLow: -10,
    autoTone: false,
  },
  base_deep: {
    defaultBrightness: 0, defaultBlacks: 0, defaultWhites: 0,
    defaultShadows: -12, defaultHighlights: 0,
    defaultGamma: 1, defaultContrast: 0,
    defaultSoftHigh: -3, defaultSoftLow: -3,
    autoTone: false,
  },
  filmic: {
    defaultBrightness: 0, defaultBlacks: -10, defaultWhites: 0,
    defaultShadows: -10, defaultHighlights: -25,
    defaultGamma: 1, defaultContrast: 0,
    defaultSoftHigh: -3, defaultSoftLow: -3,
    autoTone: false,
  },
  filmic_rich: {
    defaultBrightness: 0, defaultBlacks: -20, defaultWhites: 0,
    defaultShadows: -10, defaultHighlights: -25,
    defaultGamma: 1, defaultContrast: 5,
    defaultSoftHigh: -3, defaultSoftLow: -3,
    autoTone: false,
  },
  filmic_flat: {
    defaultBrightness: 0, defaultBlacks: -10, defaultWhites: 0,
    defaultShadows: -10, defaultHighlights: -25,
    defaultGamma: 1, defaultContrast: 0,
    defaultSoftHigh: -9, defaultSoftLow: -6,
    autoTone: false,
  },
  all_hard: {
    defaultBrightness: 0, defaultBlacks: 2, defaultWhites: -2,
    defaultShadows: 0, defaultHighlights: 0,
    defaultGamma: 1, defaultContrast: 25,
    defaultSoftHigh: 0, defaultSoftLow: 0,
    autoTone: true,
  },
  all_soft: {
    defaultBrightness: 0, defaultBlacks: 10, defaultWhites: -10,
    defaultShadows: 0, defaultHighlights: 0,
    defaultGamma: 1, defaultContrast: 0,
    defaultSoftHigh: 0, defaultSoftLow: 0,
    autoTone: true,
  },
  highlight_hard: {
    defaultBrightness: 0, defaultBlacks: 2, defaultWhites: -2,
    defaultShadows: 0, defaultHighlights: 10,
    defaultGamma: 1, defaultContrast: 10,
    defaultSoftHigh: 0, defaultSoftLow: 0,
    autoTone: true,
  },
  highlight_soft: {
    defaultBrightness: 0, defaultBlacks: 2, defaultWhites: -10,
    defaultShadows: -10, defaultHighlights: 0,
    defaultGamma: 1, defaultContrast: 0,
    defaultSoftHigh: 0, defaultSoftLow: 0,
    autoTone: true,
    softHighlights: true,
  },
  shadow_hard: {
    defaultBrightness: 0, defaultBlacks: 2, defaultWhites: 0,
    defaultShadows: -10, defaultHighlights: 0,
    defaultGamma: 1, defaultContrast: 10,
    defaultSoftHigh: 0, defaultSoftLow: 0,
    autoTone: true,
  },
  shadow_soft: {
    defaultBrightness: 0, defaultBlacks: 9, defaultWhites: -2,
    defaultShadows: 0, defaultHighlights: 10,
    defaultGamma: 1, defaultContrast: 0,
    defaultSoftHigh: 0, defaultSoftLow: 0,
    autoTone: true,
    softShadows: true,
  },
};

// Map UI color model names to tone profile keys
export const colorModelToToneProfile = {
  print: 'print',
  frontier: 'standard',
  standard: 'standard',
  'neutral-axis': 'standard',
  warm: 'standard',
  mono: 'standard',
  noritsu: 'standard',
  'cine-log': 'filmic',
  'cine-rich': 'filmic_rich',
  'cine-flat': 'filmic_flat',
  neutral: 'base',
};

// Color model settings (negativeLabSettings)
export const colorModels = {
  print: { blackThreshold: 0.002, whiteThreshold: 0.001, hslAdjustments: null },
  'neutral-axis': {
    blackThreshold: 0.002, whiteThreshold: 0.001, hslAdjustments: null,
  },
  none: {
    defaultTemp: 0, defaultTint: 0, defaultCyan: 0,
    defaultShadowsTemp: 0, defaultShadowsTint: 0, defaultShadowsCyan: 0,
    defaultHighlightsTemp: 0, defaultHighlightsTint: 0, defaultHighlightsCyan: 0,
    blackThreshold: 0.001, whiteThreshold: 0.001,
    hslAdjustments: null,
  },
  basic: {
    defaultTemp: 0, defaultTint: 0, defaultCyan: 0,
    defaultShadowsTemp: 0, defaultShadowsTint: 0, defaultShadowsCyan: 0,
    defaultHighlightsTemp: 0, defaultHighlightsTint: 0, defaultHighlightsCyan: 0,
    blackThreshold: 0.002, whiteThreshold: 0.001,
    hslAdjustments: {
      redHue: 0, redSaturation: 0,
      greenHue: 0, greenSaturation: 0,
      blueHue: -10, blueSaturation: 0,
    },
  },
  frontier: {
    defaultTemp: 1, defaultTint: 0, defaultCyan: -1,
    defaultShadowsTemp: 3, defaultShadowsTint: 0, defaultShadowsCyan: 0,
    defaultHighlightsTemp: 0, defaultHighlightsTint: 0, defaultHighlightsCyan: 0,
    blackThreshold: 0.002, whiteThreshold: 0.002,
    hslAdjustments: {
      redHue: 15, redSaturation: -10,
      greenHue: 0, greenSaturation: 0,
      blueHue: -15, blueSaturation: 0,
    },
  },
  mono: {
    defaultTemp: 0, defaultTint: 0, defaultCyan: 0,
    defaultShadowsTemp: 0, defaultShadowsTint: 0, defaultShadowsCyan: 0,
    defaultHighlightsTemp: 0, defaultHighlightsTint: 0, defaultHighlightsCyan: 0,
    blackThreshold: 0.002, whiteThreshold: 0.002,
    hslAdjustments: null,
  },
  noritsu: {
    defaultTemp: 0, defaultTint: 0, defaultCyan: 0,
    defaultShadowsTemp: 0, defaultShadowsTint: 0, defaultShadowsCyan: 0,
    defaultHighlightsTemp: 0, defaultHighlightsTint: 0, defaultHighlightsCyan: 0,
    blackThreshold: 0.002, whiteThreshold: 0.002,
    hslAdjustments: {
      redHue: 15, redSaturation: -4,
      greenHue: 0, greenSaturation: 0,
      blueHue: -10, blueSaturation: 0,
    },
  },
};

// Film-specific white balance presets (temp/tint/cyan base offsets)
export const filmWBPresets = {
  none:              { temp: 0,  tint: 0,  cyan: 0 },
  'kodak-gold':      { temp: -3, tint: 2,  cyan: -1 },
  'kodak-portra':    { temp: -2, tint: 1,  cyan: 0 },
  'kodak-ektar':     { temp: -1, tint: 0,  cyan: 1 },
  'kodak-colorplus': { temp: -2, tint: 2,  cyan: -1 },
  'fuji-c200':       { temp: 2,  tint: -1, cyan: 1 },
  'fuji-pro400h':    { temp: 1,  tint: 0,  cyan: 1 },
  'fuji-superia':    { temp: 1,  tint: -1, cyan: 0 },
  'cinestill-50d':   { temp: -4, tint: 1,  cyan: -1 },
  'cinestill-800t':  { temp: -8, tint: 3,  cyan: -2 },
};

// B&W channel mixing weights
export const bwMixWeights = {
  standard: { r: 0.299, g: 0.587, b: 0.114 },
  red:      { r: 0.6,   g: 0.3,   b: 0.1 },
  green:    { r: 0.2,   g: 0.7,   b: 0.1 },
  blue:     { r: 0.1,   g: 0.3,   b: 0.6 },
  orange:   { r: 0.5,   g: 0.4,   b: 0.1 },
};
