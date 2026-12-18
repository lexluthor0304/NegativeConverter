import { DRC_DEFAULTS } from '../pipeline/dynamicRange.js';
import { DEFAULT_COLOR_MODEL } from './colorModel.js';

// One baseline for Studio startup, a new photo and Reset Color. Keep
// only primitives here. Curves, masks, roll choices and measurement
// provenance belong to each photo and have their own lifetime.
export const DEFAULT_ADJUSTMENTS = Object.freeze({
  coreFilmPreset: 'none',
  coreColorModel: DEFAULT_COLOR_MODEL,
  coreEnhancedProfile: 'none',
  coreProfileStrength: 100,
  corePreSaturation: 100,
  coreBorderBuffer: 10,
  coreBorderBufferBorderValue: 10,
  coreBrightness: 0,
  coreExposure: 0,
  coreContrast: 0,
  coreHighlights: 0,
  coreShadows: 0,
  coreWhites: 0,
  coreBlacks: 0,
  coreWbMode: 'auto',
  coreTemperature: 0,
  coreTint: 0,
  // Cyan/red balance: the enlarger's C filtration.
  coreCyan: 0,
  // Paper emulation (print character after every colour decision).
  corePaper: 'none',
  corePaperToning: 'none',
  corePaperToningStrength: 100,
  coreSaturation: 100,
  coreGlow: 0,
  coreFade: 0,
  coreCurvePrecision: 'auto',
  coreUseWebGL: true,

  ...DRC_DEFAULTS,

  // Tone adjustments
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,

  // Color adjustments
  temperature: 0,
  tint: 0,
  vibrance: 0,
  saturation: 0,

  // CMY
  cyan: 0,
  magenta: 0,
  yellow: 0,

  wbR: 1, wbG: 1, wbB: 1, grayPointSampled: false
});
