import {
  sanitizeNumeric, sanitizeLensCorrection, createDefaultLensCorrectionSettings, sanitizeDustRemoval,
  makeLinearCurveLut, guessFocalFromLensProfile
} from './recipeValues.js';
import { DEFAULT_ADJUSTMENTS } from './defaultAdjustments.js';
import { isMonochromePositive, sanitizeFilmTypeOverride } from './filmTypeOverride.js';
import { detectedImportSettings } from '../analysis/filmTypeDetection.js';
import { EXPIRED_RESCUE_DEFAULTS } from '../pipeline/expiredRescue.js';
import { rawColourOf, RAW_COLOUR_CAMERA } from '../codecs/rawColour.js';
import { sanitizeFrameMetadata } from './analogMetadata.js';
import { cachedDetectFilmType } from '../analysis/filmStatsCache.js';

export function createImportDefaults({
  state, createPerfTrace, getImageDataPixelCount, autoDetectFilmBase, applyShotMetadata, shotMetadataFor,
  startsColorCorrected
}) {
  // The border buffer new-photo defaults detect the film base with. A RAW
  // decode that will need defaults asks its worker for the statistics at
  // this buffer, so createDefaultSettings finds them cached.
  function defaultFilmBaseBuffer() {
    return sanitizeNumeric(state.coreBorderBuffer, 10, 0, 30);
  }

  // What createDefaultSettings reads from the state besides the pixels. A
  // two-stage import (#255) captures them when the stand-in's pass begins
  // and measures the full decode with the same inputs.
  function defaultSettingsInputs(item = null) {
    const choice = sanitizeFilmTypeOverride(item?.filmTypeOverride);
    return {
      automatic: !choice && state.importFilmTypeAuto,
      filmType: choice?.filmType || state.filmType,
      positiveMode: choice?.positiveMode || state.positiveMode,
      positiveMonochrome: choice ? isMonochromePositive(choice) : isMonochromePositive(state),
      borderBuffer: defaultFilmBaseBuffer()
    };
  }

  const CAMERA_COLOUR_SATURATION = 140;
  function startingSaturationOf(item) {
    return item?.file && rawColourOf(item.file) === RAW_COLOUR_CAMERA ? CAMERA_COLOUR_SATURATION : 100;
  }

  function scanCellDefaults(cell) {
    return {
      autoFrameMeta: {
        confidence: 1, confidenceLevel: 'high', detectedFormat: 'unknown', method: 'scan-cell', appliedMode: 'none',
        rotateOnly: false, frameIncomplete: false, imageArea: null
      }
    };
  }

  function createDefaultSettings(imageData, item = null, inputs = defaultSettingsInputs(item)) {
    const trace = createPerfTrace('createDefaultSettings', { pixels: getImageDataPixelCount(imageData) });
    const importSettings = detectedImportSettings(imageData, { automatic: inputs.automatic, filmType: inputs.filmType, positiveMode: inputs.positiveMode, positiveMonochrome: inputs.positiveMonochrome, detect: cachedDetectFilmType });
    const borderBuffer = inputs.borderBuffer;
    const borderBufferBorderValue = sanitizeNumeric(state.coreBorderBufferBorderValue, 10, 0, 30);
    const filmBase = autoDetectFilmBase(imageData, borderBuffer);
    // Profile choices and unsourced or typed defaults can carry over.
    // Measured shot values only apply to their own file, even if the next
    // RAW has no EXIF or the previous file was still a provisional preview.
    const defaults = createDefaultLensCorrectionSettings();
    const lensCorrection = sanitizeLensCorrection(state.lensCorrection, defaults);
    const { params, selectedLens } = lensCorrection;
    if (params.focalSource === 'metadata') {
      params.focal = selectedLens ? Math.max(1, guessFocalFromLensProfile(selectedLens)) : defaults.params.focal;
      delete params.focalSource;
    }
    if (params.apertureSource === 'metadata') {
      params.aperture = defaults.params.aperture;
      delete params.apertureSource;
    }
    if (item?.file) applyShotMetadata(params, shotMetadataFor(item.file), { replaceUser: true });
    trace.end();
    return {
      cropRegion: null,
      rotationAngle: 0,
      mirrored: false,
      autoFrameMeta: null,
      // Off until it is switched on for the photo; the sensitivity carries over.
      dustRemoval: { ...sanitizeDustRemoval(state.dustRemoval), enabled: false },
      focusRecovery: 0,
      ...importSettings,
      filmBase: filmBase,
      // A picture cut from a scan (splitSelectedScans) is the picture and
      // nothing else: there is no frame to look for.
      ...(item?.scanCell ? scanCellDefaults(item.scanCell) : {}),
      filmEdge: null,
      rollFrame: null,
      lensCorrection,
      ...DEFAULT_ADJUSTMENTS,
      coreBorderBuffer: borderBuffer,
      coreBorderBufferBorderValue: borderBufferBorderValue,
      localExposure: null,
      repairStrokes: [],
      look: null,
      ...EXPIRED_RESCUE_DEFAULTS,
      // The automatic colour correction is the user's choice: off until
      // they press "One-click color correction" for the photo, or for the
      // whole roll, whose photos then start corrected, like the photos of
      // the expired-roll session (startsColorCorrected). A photo that
      // starts corrected is measured once per conversion source by
      // maybeAnalyzeExpiredRescue, with no undo step.
      expiredEnabled: startsColorCorrected() && !item?.scanCell?.develop,
      expiredAnalysis: null,
      expiredBrightnessUserOverride: false,
      expiredContrastUserOverride: false,
      // Off for a new photo; the hint may offer it once the photo is converted.
      drcHintDismissed: false,
      frameMetadata: sanitizeFrameMetadata({}),
      // A picture cut from a scan had the scan's light taken out at the cut.
      flatFieldId: item?.scanCell ? null : state.flatFieldId || null,
      // A decode in the camera's own colour (rawColour.js) has no matrix
      // to spread its primaries: its colours start fuller.
      coreSaturation: startingSaturationOf(item),
      curvePoints: {
        r: [{ x: 0, y: 0 }, { x: 255, y: 255 }],
        g: [{ x: 0, y: 0 }, { x: 255, y: 255 }],
        b: [{ x: 0, y: 0 }, { x: 255, y: 255 }]
      },
      curves: {
        r: makeLinearCurveLut(),
        g: makeLinearCurveLut(),
        b: makeLinearCurveLut()
      }
    };
  }

  return {
    defaultFilmBaseBuffer, createDefaultSettings, defaultSettingsInputs
  };
}
