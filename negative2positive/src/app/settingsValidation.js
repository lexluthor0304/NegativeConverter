import {
  sanitizeDustRemoval, sanitizePresetType, inferFilmTypeFromLegacyPreset, sanitizeNumeric,
  sanitizeFilmBase, sanitizeLensCorrection, sanitizeCoreEnhancedProfile, sanitizeCurvePointChannel,
  sanitizeCurveLut, buildCurveLutFromPoints
} from './recipeValues.js';
import { sanitizeCoreColorModel } from './colorModel.js';
import { sanitizeSemanticMap } from '../silvercore/analysis/semanticAnchors.js';
import { normalizeAngleDegrees } from '../pipeline/imageGeometry.js';
import { sanitizeExpiredRescueParams, sanitizeExpiredAnalysis } from '../pipeline/expiredRescue.js';
import { sanitizeFilmEdgeForSettings } from '../analysis/filmEdgeReader.js';
import { sanitizeRollFrameForSettings, rollFrameExposureUnits, rollFrameLayers } from './rollAnalysis.js';
import { sanitizeLocalExposureForSettings } from '../pipeline/localExposure.js';
import { sanitizeRepairStrokes } from './repairBrush.js';
import { normalizePaperId, normalizeToningId } from '../silvercore/engine/PaperProfiles.js';
import { declinedFlatFieldId } from '../pipeline/flatField.js';
import { sanitizeLookForSettings } from './labMatch.js';
import { sanitizeFrameMetadata } from './analogMetadata.js';

export function createSettingsValidation({
  state
}) {
  // The dust removal of a photo in the queue: the editor's for the open
  // photo, else its recipe's, or what is waiting for a photo without one.
  function dustRemovalOfItem(item) {
    if (item && item.file === state.loadedFile && state.originalImageData) return sanitizeDustRemoval(state.dustRemoval);
    return sanitizeDustRemoval(item?.settings ? item.settings.dustRemoval : item?.pendingEdits?.dustRemoval);
  }

  function sanitizeSettings(rawSettings, options = {}) {
    const fallbackSettings = (options.fallbackSettings && typeof options.fallbackSettings === 'object')
      ? options.fallbackSettings
      : state;
    const source = (rawSettings && typeof rawSettings === 'object') ? rawSettings : {};
    const includeCurvePoints = options.includeCurvePoints !== false;
    const includeCurves = options.includeCurves !== false;

    const fallbackType = sanitizePresetType(fallbackSettings.filmType || 'color');
    const inferredType = inferFilmTypeFromLegacyPreset(source.filmPreset, fallbackType);
    const filmType = sanitizePresetType(source.filmType || inferredType || fallbackType);
    const sourceMeta = source === state ? state.autoFrame.lastDiagnostics : source.autoFrameMeta;
    const fallbackMeta = fallbackSettings === state ? state.autoFrame.lastDiagnostics : fallbackSettings.autoFrameMeta;

    const safe = {
      cropRegion: source.cropRegion ? { ...source.cropRegion } : (fallbackSettings.cropRegion ? { ...fallbackSettings.cropRegion } : null),
      rotationAngle: normalizeAngleDegrees(sanitizeNumeric(source.rotationAngle, fallbackSettings.rotationAngle || 0, -3600, 3600)),
      mirrored: Boolean('mirrored' in source ? source.mirrored : fallbackSettings.mirrored),
      autoFrameMeta: sourceMeta ? structuredClone(sourceMeta) : ((source === state || Object.hasOwn(source, 'autoFrameMeta')) ? null : (fallbackMeta ? structuredClone(fallbackMeta) : null)),
      semanticMap: sanitizeSemanticMap(source.semanticMap),
      learnedDefaults: source.learnedDefaults && typeof source.learnedDefaults.key === 'string' ? { key: source.learnedDefaults.key.slice(0, 500), n: Math.max(0, Math.min(32, Number(source.learnedDefaults.n) || 0)) } : null,
      reviewed: Boolean(source.reviewed),
      wbUserOverride: Boolean(source.wbUserOverride),
      wbSemanticApplied: Boolean(source.wbSemanticApplied),
      filmType,
      positiveMode: source.positiveMode === 'edit' ? 'edit' : 'correct',
      ...(filmType === 'positive' ? { positiveMonochrome: source.positiveMonochrome === true } : {}),
      filmTypeSource: source.filmTypeSource === 'auto' ? 'auto' : 'manual',
      filmTypeConfidence: ['high', 'medium', 'low'].includes(source.filmTypeConfidence) ? source.filmTypeConfidence : null,
      filmTypeReason: typeof source.filmTypeReason === 'string' ? source.filmTypeReason : null,
      filmBase: sanitizeFilmBase(source.filmBase, fallbackSettings.filmBase),
      // Per-file like the crop: never inherited from the fallback frame.
      filmEdge: sanitizeFilmEdgeForSettings(source === state ? state.filmEdge : source.filmEdge),
      rollFrame: sanitizeRollFrameForSettings(source === state ? state.rollFrame : source.rollFrame),
      lensCorrection: sanitizeLensCorrection(source.lensCorrection, fallbackSettings.lensCorrection),
      coreFilmPreset: String(source.coreFilmPreset || fallbackSettings.coreFilmPreset || 'none'),
      coreColorModel: sanitizeCoreColorModel(
        source.coreColorModel,
        sanitizeCoreColorModel(fallbackSettings.coreColorModel, 'standard')
      ),
      coreEnhancedProfile: sanitizeCoreEnhancedProfile(source.coreEnhancedProfile, sanitizeCoreEnhancedProfile(fallbackSettings.coreEnhancedProfile, 'none')),
      coreProfileStrength: sanitizeNumeric(source.coreProfileStrength, fallbackSettings.coreProfileStrength ?? 100, 0, 200),
      corePreSaturation: sanitizeNumeric(source.corePreSaturation, fallbackSettings.corePreSaturation ?? 100, 0, 200),
      coreBorderBuffer: sanitizeNumeric(source.coreBorderBuffer, fallbackSettings.coreBorderBuffer ?? 10, 0, 30),
      coreBorderBufferBorderValue: sanitizeNumeric(
        source.coreBorderBufferBorderValue,
        source.coreBorderBuffer ?? fallbackSettings.coreBorderBufferBorderValue ?? fallbackSettings.coreBorderBuffer ?? 10,
        0,
        30
      ),
      coreBrightness: sanitizeNumeric(source.coreBrightness, fallbackSettings.coreBrightness ?? 0, -100, 100),
      coreExposure: sanitizeNumeric(source.coreExposure, fallbackSettings.coreExposure ?? 0, -300, 300),
      coreContrast: sanitizeNumeric(source.coreContrast, fallbackSettings.coreContrast ?? 0, -100, 100),
      coreHighlights: sanitizeNumeric(source.coreHighlights, fallbackSettings.coreHighlights ?? 0, -100, 100),
      coreShadows: sanitizeNumeric(source.coreShadows, fallbackSettings.coreShadows ?? 0, -100, 100),
      coreWhites: sanitizeNumeric(source.coreWhites, fallbackSettings.coreWhites ?? 0, -100, 100),
      coreBlacks: sanitizeNumeric(source.coreBlacks, fallbackSettings.coreBlacks ?? 0, -100, 100),
      coreWbMode: String(source.coreWbMode || fallbackSettings.coreWbMode || 'auto'),
      coreTemperature: sanitizeNumeric(source.coreTemperature, fallbackSettings.coreTemperature ?? 0, -100, 100),
      coreTint: sanitizeNumeric(source.coreTint, fallbackSettings.coreTint ?? 0, -100, 100),
      coreCyan: sanitizeNumeric(source.coreCyan, fallbackSettings.coreCyan ?? 0, -100, 100),
      corePaper: normalizePaperId(source.corePaper ?? fallbackSettings.corePaper),
      corePaperToning: normalizeToningId(source.corePaperToning ?? fallbackSettings.corePaperToning),
      corePaperToningStrength: sanitizeNumeric(source.corePaperToningStrength, fallbackSettings.corePaperToningStrength ?? 100, 0, 100),
      // Per-file like the crop: strokes are never inherited from the fallback frame.
      localExposure: sanitizeLocalExposureForSettings(source === state ? state.localExposure : source.localExposure),
      repairStrokes: sanitizeRepairStrokes(source.repairStrokes),
      // Dust removal is the photo's own switch. A recipe that does not name
      // it (a partial patch, a project saved before the switch was per
      // photo) takes the fallback's: the editor's when that is the live
      // state, off for another photo (perPhotoSettingsFallback).
      dustRemoval: (({ enabled, strength, maxParticleSize } = {}) => ({
        enabled: Boolean(enabled),
        strength: Number.isFinite(Number(strength)) && strength !== null ? Math.min(10, Math.max(1, Math.round(Number(strength)))) : 3,
        maxParticleSize: Number.isFinite(Number(maxParticleSize)) && maxParticleSize !== null ? Math.min(80, Math.max(6, Math.round(Number(maxParticleSize)))) : 40
      }))((source === state || !Object.hasOwn(source, 'dustRemoval') ? (source === state ? state : fallbackSettings).dustRemoval : source.dustRemoval) || undefined),
      // A colour setting like the curves: copied with the look, inherited from the fallback frame.
      look: sanitizeLookForSettings(source === state ? state.look : (Object.hasOwn(source, 'look') ? source.look : fallbackSettings.look)),
      // Expired-film rescue: the strengths are colour settings and inherit like
      // the look; the analysis is this frame's own measurement, never inherited.
      ...sanitizeExpiredRescueParams(source, fallbackSettings),
      expiredBrightnessUserOverride: Boolean(source.expiredBrightnessUserOverride),
      expiredContrastUserOverride: Boolean(source.expiredContrastUserOverride),
      expiredAnalysis: sanitizeExpiredAnalysis(source === state ? state.expiredAnalysis : source.expiredAnalysis),
      // Dynamic range compression (pipeline/dynamicRange.js): tone settings,
      // inherited like the core controls; 0-100, Amount 0 is off.
      drcAmount: Math.round(sanitizeNumeric(source.drcAmount, fallbackSettings.drcAmount ?? 0, 0, 100)),
      drcDetail: Math.round(sanitizeNumeric(source.drcDetail, fallbackSettings.drcDetail ?? 50, 0, 100)),
      drcShadows: Math.round(sanitizeNumeric(source.drcShadows, fallbackSettings.drcShadows ?? 50, 0, 100)),
      drcHighlights: Math.round(sanitizeNumeric(source.drcHighlights, fallbackSettings.drcHighlights ?? 50, 0, 100)),
      drcLocalContrast: Math.round(sanitizeNumeric(source.drcLocalContrast, fallbackSettings.drcLocalContrast ?? 50, 0, 100)),
      drcSaturation: Math.round(sanitizeNumeric(source.drcSaturation, fallbackSettings.drcSaturation ?? 75, 0, 100)),
      // The hint's dismissal is the photo's own (never the fallback frame's).
      drcHintDismissed: Boolean(source === state ? state.drcHintDismissed : source.drcHintDismissed),
      frameMetadata: sanitizeFrameMetadata(source === state ? state.frameMetadata : (Object.hasOwn(source, 'frameMetadata') ? source.frameMetadata : fallbackSettings.frameMetadata)),
      // Roll-level like the film base: a new file inherits the roll's flat
      // field when that is a blank frame's. One measured from the roll
      // (rollFlatField.js) belongs to the frames of its sitting, and its
      // being switched off to one photo: neither is inherited.
      flatFieldId: typeof source.flatFieldId === 'string' ? source.flatFieldId.slice(0, 64)
        : typeof fallbackSettings.flatFieldId === 'string' && !declinedFlatFieldId(fallbackSettings.flatFieldId)
          && !state.flatFields[fallbackSettings.flatFieldId]?.stats?.roll ? fallbackSettings.flatFieldId.slice(0, 64) : null,
      coreSaturation: sanitizeNumeric(source.coreSaturation, fallbackSettings.coreSaturation ?? 100, 0, 200),
      coreGlow: sanitizeNumeric(source.coreGlow, fallbackSettings.coreGlow ?? 0, 0, 100),
      // Focus recovery is the photo's own, like its dust removal: the blur it undoes is that frame's.
      focusRecovery: sanitizeNumeric(source.focusRecovery, fallbackSettings.focusRecovery ?? 0, 0, 100),
      coreFade: sanitizeNumeric(source.coreFade, fallbackSettings.coreFade ?? 0, 0, 100),
      coreCurvePrecision: String(source.coreCurvePrecision || fallbackSettings.coreCurvePrecision || 'auto'),
      coreUseWebGL: typeof source.coreUseWebGL === 'boolean'
        ? source.coreUseWebGL
        : (typeof fallbackSettings.coreUseWebGL === 'boolean' ? fallbackSettings.coreUseWebGL : true),
      exposure: sanitizeNumeric(source.exposure, fallbackSettings.exposure ?? 0, -3, 3),
      contrast: sanitizeNumeric(source.contrast, fallbackSettings.contrast ?? 0, -100, 100),
      highlights: sanitizeNumeric(source.highlights, fallbackSettings.highlights ?? 0, -100, 100),
      shadows: sanitizeNumeric(source.shadows, fallbackSettings.shadows ?? 0, -100, 100),
      temperature: sanitizeNumeric(source.temperature, fallbackSettings.temperature ?? 0, -100, 100),
      tint: sanitizeNumeric(source.tint, fallbackSettings.tint ?? 0, -100, 100),
      vibrance: sanitizeNumeric(source.vibrance, fallbackSettings.vibrance ?? 0, -100, 100),
      saturation: sanitizeNumeric(source.saturation, fallbackSettings.saturation ?? 0, -100, 100),
      cyan: sanitizeNumeric(source.cyan, fallbackSettings.cyan ?? 0, -100, 100),
      magenta: sanitizeNumeric(source.magenta, fallbackSettings.magenta ?? 0, -100, 100),
      yellow: sanitizeNumeric(source.yellow, fallbackSettings.yellow ?? 0, -100, 100),
      wbR: sanitizeNumeric(source.wbR, fallbackSettings.wbR ?? 1, 0.5, 2),
      wbG: sanitizeNumeric(source.wbG, fallbackSettings.wbG ?? 1, 0.5, 2),
      wbB: sanitizeNumeric(source.wbB, fallbackSettings.wbB ?? 1, 0.5, 2),
      wbAutoConfidence: (['high', 'medium', 'low'].includes(source.wbAutoConfidence))
        ? source.wbAutoConfidence
        : null,
      grayPointSampled: typeof source.grayPointSampled === 'boolean'
        ? source.grayPointSampled
        : Boolean(fallbackSettings.grayPointSampled)
    };

    // Recipes copied across a roll can carry the previous model's gains.
    // Keep manual and sampled values, including older unmarked gains.
    if (safe.coreColorModel === 'neutral-axis' && filmType === 'color'
      && !safe.wbUserOverride && !safe.grayPointSampled && safe.wbAutoConfidence) {
      if (safe.wbAutoConfidence !== 'low') safe.wbR = safe.wbG = safe.wbB = 1;
      safe.wbAutoConfidence = null;
      safe.wbSemanticApplied = false;
    }

    if (includeCurvePoints) {
      const fallbackPoints = fallbackSettings.curvePoints || {};
      const sourcePoints = source.curvePoints || {};
      safe.curvePoints = {
        r: sanitizeCurvePointChannel(sourcePoints.r, fallbackPoints.r),
        g: sanitizeCurvePointChannel(sourcePoints.g, fallbackPoints.g),
        b: sanitizeCurvePointChannel(sourcePoints.b, fallbackPoints.b)
      };
    }

    if (includeCurves) {
      const sourceCurves = source.curves || {};
      const fallbackCurves = fallbackSettings.curves || {};
      let rCurve = sanitizeCurveLut(sourceCurves.r, fallbackCurves.r);
      let gCurve = sanitizeCurveLut(sourceCurves.g, fallbackCurves.g);
      let bCurve = sanitizeCurveLut(sourceCurves.b, fallbackCurves.b);

      if (!rCurve || !gCurve || !bCurve) {
        const curvePoints = safe.curvePoints || {
          r: sanitizeCurvePointChannel((source.curvePoints || {}).r, (fallbackSettings.curvePoints || {}).r),
          g: sanitizeCurvePointChannel((source.curvePoints || {}).g, (fallbackSettings.curvePoints || {}).g),
          b: sanitizeCurvePointChannel((source.curvePoints || {}).b, (fallbackSettings.curvePoints || {}).b)
        };
        if (!rCurve) rCurve = buildCurveLutFromPoints(curvePoints.r);
        if (!gCurve) gCurve = buildCurveLutFromPoints(curvePoints.g);
        if (!bCurve) bCurve = buildCurveLutFromPoints(curvePoints.b);
      }

      safe.curves = { r: rCurve, g: gCurve, b: bCurve };
    }

    return safe;
  }

  function getEffectiveFilmType(settings = state) {
    return sanitizePresetType(settings.filmType || 'color');
  }

  function usesSilverCoreConversion(settings = state) {
    const type = getEffectiveFilmType(settings);
    return type === 'color' || type === 'bw' || type === 'positive';
  }

  function buildCoreConversionSettings(settings = state) {
    const safe = sanitizeSettings(settings, {
      fallbackSettings: state,
      includeCurvePoints: false,
      includeCurves: false
    });

    return {
      ...safe,
      filmPreset: safe.coreFilmPreset || 'none',
      colorModel: safe.coreColorModel,
      enhancedProfile: safe.coreEnhancedProfile,
      profileStrength: safe.coreProfileStrength,
      preSaturation: safe.corePreSaturation,
      borderBuffer: safe.coreBorderBuffer,
      // Roll analysis: shared histogram levels for every locked frame and the
      // per-frame density offset folded into the exposure the engine sees.
      // With the colour correction on, an aged roll's layer curves and the
      // levels measured under them (layerCurves.js).
      analysisOverride: safe.rollFrame?.locked ? (rollFrameLayers(safe.rollFrame, safe.expiredEnabled)?.channelData || safe.rollFrame.channelData) : null,
      layerCurves: rollFrameLayers(safe.rollFrame, safe.expiredEnabled)?.curves || null,
      brightness: safe.coreBrightness,
      exposure: Math.max(-300, Math.min(300, safe.coreExposure + rollFrameExposureUnits(safe.rollFrame))),
      contrast: safe.coreContrast,
      highlights: safe.coreHighlights,
      shadows: safe.coreShadows,
      whites: safe.coreWhites,
      blacks: safe.coreBlacks,
      wbMode: safe.coreWbMode,
      temperature: safe.coreTemperature,
      tint: safe.coreTint,
      colorCyan: safe.coreCyan,
      paper: safe.corePaper,
      paperToning: safe.corePaperToning,
      paperToningStrength: safe.corePaperToningStrength,
      localExposure: safe.localExposure,
      saturation: safe.coreSaturation,
      glow: safe.coreGlow,
      fade: safe.coreFade,
      curvePrecision: safe.coreCurvePrecision,
      useWebGL: safe.coreUseWebGL
    };
  }

  return {
    usesSilverCoreConversion, sanitizeSettings, buildCoreConversionSettings, dustRemovalOfItem,
    getEffectiveFilmType
  };
}
