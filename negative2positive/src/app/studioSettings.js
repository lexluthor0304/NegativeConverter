import { EXPIRED_RESCUE_KEYS } from '../pipeline/expiredRescue.js';
import { DRC_KEYS } from '../pipeline/dynamicRange.js';
// 調色だけを同期する。片基・レンズ・切り抜き・修復は各写真に残す。
// 期限切れフィルムの救済は強度のみ同期し、解析結果は写真ごとに測り直す。
import { applyInterpretationPatch } from './filmTypeOverride.js';

export const STUDIO_COLOR_KEYS = [
  'coreFilmPreset', 'coreColorModel', 'coreEnhancedProfile', 'coreProfileStrength',
  'corePreSaturation', 'coreBrightness', 'coreExposure', 'coreContrast',
  'coreHighlights', 'coreShadows', 'coreWhites', 'coreBlacks', 'coreWbMode',
  'coreTemperature', 'coreTint', 'coreCyan', 'coreSaturation', 'coreGlow', 'coreFade',
  'corePaper', 'corePaperToning', 'corePaperToningStrength', 'look',
  'exposure', 'contrast', 'highlights', 'shadows', 'temperature', 'tint',
  'vibrance', 'saturation', 'cyan', 'magenta', 'yellow', 'curvePoints', 'curves',
  ...EXPIRED_RESCUE_KEYS,
  'expiredBrightnessUserOverride', 'expiredContrastUserOverride',
  ...DRC_KEYS
];

export function pickStudioColors(settings) {
  return Object.fromEntries(STUDIO_COLOR_KEYS
    .filter(key => settings[key] !== undefined)
    .map(key => [key, structuredClone(settings[key])]));
}

export function mergeStudioColors(target, source) {
  // Unopened-photo recipes also carry film mode and explicit WB. Colour sync
  // still picks only STUDIO_COLOR_KEYS, so it never copies those fields.
  const keys = ['filmType', 'positiveMode', 'positiveMonochrome',
    'wbR', 'wbG', 'wbB', 'wbUserOverride', 'grayPointSampled', 'wbAutoConfidence', 'wbSemanticApplied'];
  const patch = pickStudioColors(source);
  const recipe = source.recipe && typeof source.recipe === 'object' ? source.recipe : null;
  if (recipe) for (const key of keys) if (recipe[key] !== undefined) patch[key] = structuredClone(recipe[key]);
  return applyInterpretationPatch(structuredClone(target), patch);
}
