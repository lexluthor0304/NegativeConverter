import { createInitialLensCorrectionState } from './recipeValues.js';
import { DEFAULT_ADJUSTMENTS } from './defaultAdjustments.js';
import { AUTO_FRAME_DEFAULT_120_FORMATS } from '../analysis/autoFrameFormats.js';
import { EXPIRED_RESCUE_DEFAULTS } from '../pipeline/expiredRescue.js';
import { sanitizeRollMetadata, sanitizeFrameMetadata } from './analogMetadata.js';
import { EDGE_STYLE_AUTO } from '../analysis/edgeMarkingStyles.js';
import { normalizeFileListSort } from './fileListOrder.js';

export function createStudioState({
  mobileRecovery, safeStorageGet, createSprocketEdgeSettings
}) {
  // Neutral orange-mask estimate used until a real film base is detected or
  // sampled. Shared so the initial state and the per-file reset cannot drift.
  const DEFAULT_FILM_BASE = { r: 210, g: 140, b: 90 };

  // ===========================================
  // Application State
  // ===========================================

  const state = {
    // Workflow state
    currentStep: 1,  // 1=crop, 2=film base, 3=adjust

    // Image data
    loadedBaseImageData: null,    // File-loaded baseline (never transformed)
    originalImageData: null,      // Working frame (rotation, mirror); a size-only descriptor beside a crop (#244)
    croppedImageData: null,       // After cropping (still negative)
    processedImageData: null,     // After negative conversion
    displayImageData: null,       // After all adjustments
    conversionSourceImageData: null, // Lens-corrected source used for core conversion rerender
    conversionPreviewImageData: null, // Display target of preview-resolution SilverCore: its size and level (#248), or the source itself
    // The retained display level of conversionSourceImageData (#248): a k x k
    // box average never smaller than the 4 MP cap (the source itself when k is
    // 1). The preview worker keeps it and resamples each display target from it.
    displayLevelImageData: null,
    // The auto-WB sample of the conversion source (#248), a converted positive
    // independent of the viewport: { source, image }.
    autoWbSample: null,
    previewSourceImageData: null, // Downscaled source for preview renders
    histogramSourceImageData: null, // Further downscaled source for histogram updates
    webglSourceImageData: null,   // Downscaled source for WebGL preview renders
    // A geometry build is running in the pool (#244): the planes above still
    // hold the previous geometry until geometryReady resolves.
    geometryPending: false,
    geometryReady: Promise.resolve(true),
    // A two-stage RAW import (#255): `provisional` while the loaded base is
    // the half-size stand-in (and until the full decode's settings are
    // installed), `fullDecode` the exact decode behind it (see "Two-stage
    // RAW imports"). `rawDecodePending` is true from the stand-in until the
    // full base is installed or the photo is left; only the fullDecode
    // helpers write it.
    provisional: null,
    fullDecode: null,
    rawDecodePending: false,
    // A photo session restored without its decoded base (#249): the base's
    // size and geometry id, until ensureBase() decodes it again. Planes the
    // session dropped are size-only stand-ins ({ width, height, released }).
    baseDescriptor: null,
    // A display-resolution session (Tier B, #249): the conversion source's
    // size and the key of the display proxy it restored, until
    // ensureSource() rebuilds the source. Previews convert from the proxy.
    sourcePending: null,

    // 16-bit pipeline (Stage 2+) — full-precision counterparts to the 8-bit fields above.
    // Shape: { width, height, data: Uint16Array }, RGBA, range [0, 65535].
    // SilverCore Engine consumes Image16 starting in Stage 3; until then these are dormant.

    // Film settings
    filmType: 'color',
    importFilmTypeAuto: true,
    positiveMode: 'correct',
    positiveMonochrome: false,
    filmTypeSource: 'manual',
    filmTypeConfidence: null,
    filmTypeReason: null,
    mirrored: false,
    filmBase: { ...DEFAULT_FILM_BASE },
    filmBaseSet: false,
    step2Mode: 'border', // 'border' | 'noBorder'
    frontierGuideAutoAppliedForImage: false,
    frontierGuideStep2ChoiceTouched: false,
    lensCorrection: createInitialLensCorrectionState(),
    rawMetadata: null,
    // Perforation / DX edge barcode reading for the current file (per-file setting).
    filmEdge: null,
    // Whole-roll analysis: the current file's share (per-file setting) ...
    rollFrame: null,

    // SilverCore conversion controls (for color/bw negatives)
    ...DEFAULT_ADJUSTMENTS,
    // Dodge and burn strokes (per-file setting), see localExposure.js.
    localExposure: null,
    repairStrokes: [],
    // Lab-match look (colour setting, see labMatch.js).
    look: null,
    // Expired-film rescue (pipeline/expiredRescue.js). The strengths are
    // colour settings; the analysis is this frame's own measurement.
    // `expiredSession` is the separate entry: photos added while it is on
    // start rescued. `colorCorrectRoll` is the roll's choice of the
    // automatic colour correction (the rescue under its everyday name):
    // set by "whole roll", it is what photos new to the roll start with.
    expiredSession: false,
    colorCorrectRoll: false,
    ...EXPIRED_RESCUE_DEFAULTS,
    expiredBrightnessUserOverride: false,
    expiredContrastUserOverride: false,
    expiredAnalysis: null,
    // Dynamic range compression (pipeline/dynamicRange.js): six tone
    // settings, Amount 0 is off. They travel with Sync color like the core
    // controls. `drcHintDismissed` is the photo's own: the hint that offers
    // the compression stays away once dismissed or used.
    drcHintDismissed: false,
    // Analog metadata: the roll (session-wide) and this frame (per file).
    rollMetadata: sanitizeRollMetadata({}),
    frameMetadata: sanitizeFrameMetadata({}),
    // A recovery copy of the last roll exists in IndexedDB (see rollProject.js).
    projectRecoveryAvailable: false,
    mobileRecoveryRestoring: false,
    mobileRecoveryEnabled: Boolean(mobileRecovery),
    // Flat field: session registry of gain maps and the current file's choice.
    flatFields: {},
    flatFieldActiveId: null,
    flatFieldId: null,
    // Control paradigm (UI preference): 'digital' sliders or 'enlarger' head.
    controlParadigm: 'digital',
    // Dodge and burn brush UI state (session only).
    dodgeBurn: { active: false, mode: 'burn', stops: 0.5, size: 12, feather: 50, showOverlay: true },
    focusRecovery: 0,     // 0-100, share of the blur to undo (focusRecovery.js)

    // Provenance of the current gains: null = defaults / user-owned,
    // 'high' | 'medium' = set by the automatic gray-point estimator.
    wbAutoConfidence: null,
    wbSemanticApplied: false,
    // True once the user touches the RGB gain sliders directly; the
    // estimator then keeps its hands off this image.
    wbUserOverride: false,

    // Curves (256-value lookup tables)
    curves: { r: null, g: null, b: null },
    // Control points for each channel [{x, y}, ...] sorted by x
    curvePoints: {
      r: [{ x: 0, y: 0 }, { x: 255, y: 255 }],
      g: [{ x: 0, y: 0 }, { x: 255, y: 255 }],
      b: [{ x: 0, y: 0 }, { x: 255, y: 255 }]
    },

    // Zoom/Pan state
    zoomLevel: 1,
    panX: 0,
    panY: 0,
    isPanning: false,
    panStartX: 0,
    panStartY: 0,
    panStartPanX: 0,
    panStartPanY: 0,

    // UI state
    cropping: false,
    cropStart: null,
    cropDraft: null,
    croppingActive: false,
    samplingMode: null,  // null, 'filmBase', 'whiteBalance'
    rotationAngle: 0,
    beforeAfterActive: false,
    beforeAfterSource: null, // null | 'button' | 'shortcut'

    autoFrame: {
      enabled: true,
      onImport: true,
      marginRatio: 0.02,
      minConfidence: 0.55,
      highConfidence: 0.72,
      autoApplyHighConfidence: true,
      formatPreference: 'auto', // 'auto' | '135' | '120'
      allowed120Formats: Object.fromEntries(AUTO_FRAME_DEFAULT_120_FORMATS.map(format => [format, true])),
      lowConfidenceBehavior: 'suggest', // 'suggest' | 'rotateOnly' | 'ignore'
      rotate180Default: false,
      // #251 part 4b (a flagged detector change): the line search reads only
      // the grey plane of a frame whose own film type is B&W or whose
      // preview is neutral. Internal kill switch, no UI:
      // localStorage nc_autoframe_neutral_lines_v1 = 'off'.
      neutralLineSearch: safeStorageGet('nc_autoframe_neutral_lines_v1') !== 'off',
      // #251 part 2 (flagged, off until signed off on real rolls and the
      // macOS build): the detector's preview and its fallback rotations in
      // integer JS, the same bytes in every engine, instead of a 2D canvas.
      // localStorage nc_autoframe_js_preview_v1 = 'on'.
      deterministicPreview: safeStorageGet('nc_autoframe_js_preview_v1') === 'on',
      lastDiagnostics: null
    },

    // Batch mode state
    batchMode: false,
    batchSessionActive: false,
    // fileQueue item: {id, file, selected, status, error, settings: null | {...}, isDirty: boolean}
    // settings = null means use auto-detect for film base
    fileQueue: [],
    fileListSort: normalizeFileListSort(safeStorageGet('nc_photo_sort_v1')),
    currentFileIndex: 0,
    // Saved crop region for current image (used when saving settings)
    cropRegion: null,

    // Roll-level reference profile (session scoped)
    rollReference: {
      enabled: false,
      sourceFileId: null,
      settingsSnapshot: null,
      applyLock: false,
      applyCrop: false
    },
    // ... and the roll-wide result (session scoped, like the roll reference).
    rollAnalysis: {
      id: null,
      filmBase: null,
      channelData: null,
      count: 0,
      usable: 0,
      outlierCount: 0,
      outliers: [],
      equalize: true
    },

    // Dust removal
    dustRemoval: {
      enabled: false,
      strength: 3,
      maxParticleSize: 40,   // px at full resolution; scaled down for preview detection
      mask: null,          // Uint8Array (h*w)
      showMask: false,
      processing: false,
      particleCount: 0,
      _state: null,        // Internal state for updateDustStrength
      inpaintedImageData: null, // ImageData after inpainting
      // Bumped whenever the mask or the repaired image changes, including
      // in-place brush patches; staleness checks compare it, not identity.
      revision: 0,
      maskTag: null,       // names the mask's content for the dust worker's copy
      brushSize: 5,
      ai: true,            // MI-GAN by default; loaded on intent (ensureAiRepairPreload)
    },

    // Export settings
    exportFormat: 'png',  // 'png' | 'jpeg' | 'tiff'
    exportBitDepth: 8,    // 8 | 16
    exportColorSpace: 'srgb',
    jpegQuality: 92,      // 1-100
    sprocketPreviewEnabled: false,
    exportSprocketHolesEnabled: false,
    // A new session follows the film it recognises; until it recognises
    // one the border looks as it always did.
    sprocketEdge: createSprocketEdgeSettings({ style: EDGE_STYLE_AUTO, natural: 1, neighbourFrames: true }),

    // Render state
    processedImageDataIsPreview: false,
    fullResolutionPending: false,
    fullResolutionPromise: null
  };

  return {
    state, DEFAULT_FILM_BASE
  };
}
