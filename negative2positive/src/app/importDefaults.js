import {
  sanitizeNumeric, sanitizeLensCorrection, createDefaultLensCorrectionSettings, sanitizeDustRemoval,
  makeLinearCurveLut, guessFocalFromLensProfile
} from './recipeValues.js';
import { DEFAULT_ADJUSTMENTS } from './defaultAdjustments.js';
import { isMonochromePositive, sanitizeFilmTypeOverride } from './filmTypeOverride.js';
import { detectedImportSettings } from '../analysis/filmTypeDetection.js';
import { EXPIRED_RESCUE_DEFAULTS } from '../pipeline/expiredRescue.js';
import { scanFilmBase } from './scanFilmBase.js';
import { onClearFilm } from './clearFilmBase.js';
import { frameOfPicture } from '../analysis/pictureCuts.js';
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

  // A picture cut from a scan has nothing to look for: it is the picture and nothing else, or,
  // cut from a strip with the film around it, it knows where it lies (`cell.picture`).
  function scanCellDefaults({ picture }, image) {
    const crop = picture && state.autoFrame.onImport && frameOfPicture(picture.corners, image, { upsideDown: state.autoFrame.rotate180Default });
    return {
      ...(crop ? { rotationAngle: crop.angle, cropRegion: crop.cropRegion } : {}),
      autoFrameMeta: {
        confidence: 1, confidenceLevel: 'high', detectedFormat: 'unknown', method: 'scan-cell', appliedMode: crop ? 'crop' : 'none',
        rotateOnly: false, frameIncomplete: false, imageArea: picture?.corners || null
      }
    };
  }

  function createDefaultSettings(imageData, item = null, inputs = defaultSettingsInputs(item)) {
    const trace = createPerfTrace('createDefaultSettings', { pixels: getImageDataPixelCount(imageData) });
    const importSettings = detectedImportSettings(imageData, { automatic: inputs.automatic, filmType: inputs.filmType, positiveMode: inputs.positiveMode, positiveMonochrome: inputs.positiveMonochrome, detect: cachedDetectFilmType });
    const borderBuffer = inputs.borderBuffer;
    const filmBase = scanFilmBase(autoDetectFilmBase(imageData, borderBuffer), item?.file);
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
    return onClearFilm({
      cropRegion: null,
      rotationAngle: 0,
      mirrored: false,
      autoFrameMeta: null,
      // Off until it is switched on for the photo; the sensitivity carries over.
      dustRemoval: { ...sanitizeDustRemoval(state.dustRemoval), enabled: false },
      focusRecovery: 0,
      ...importSettings,
      filmBase: filmBase,
      ...(item?.scanCell ? scanCellDefaults(item.scanCell, imageData) : {}),
      filmEdge: null,
      rollFrame: null,
      lensCorrection,
      ...DEFAULT_ADJUSTMENTS,
      coreBorderBuffer: borderBuffer,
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
      frameMetadata: sanitizeFrameMetadata({}),
      // A picture cut from a scan had the scan's light taken out at the cut.
      flatFieldId: item?.scanCell ? null : state.flatFieldId || null,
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
    }, item?.scanCell?.picture?.clear);
  }

  return {
    defaultFilmBaseBuffer, createDefaultSettings, defaultSettingsInputs
  };
}
