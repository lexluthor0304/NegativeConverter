import { computeSpline } from './curveMath.js';
import { sanitizeFilmBaseForSettings } from '../analysis/filmBaseDetection.js';

// Must stay in step with PROFILES in silvercore/engine/EnhancedProfiles.js.
// 'noritsu' was missing here, so the shipped noritsu.bin and the profile the
// "Noritsu Lab" film preset asks for were sanitised away to 'none'.
const CORE_ENHANCED_PROFILE_OPTIONS = new Set(['none', 'frontier', 'crystal', 'natural', 'pakon', 'noritsu']);

// ===========================================
// Film Type
// ===========================================
const PRESET_TYPES = ['color', 'bw', 'positive'];

function sanitizePresetType(type) {
  return PRESET_TYPES.includes(type) ? type : 'color';
}

function inferFilmTypeFromLegacyPreset(presetId, fallback = 'color') {
  const fallbackType = sanitizePresetType(fallback);
  const normalized = String(presetId || '').trim().toLowerCase();
  if (!normalized) return fallbackType;

  if (
    normalized.endsWith('_positive')
    || normalized.includes('positive')
    || normalized.includes('provia')
    || normalized.includes('velvia')
    || normalized.includes('ektachrome')
    || normalized.includes('slide')
  ) {
    return 'positive';
  }

  if (
    normalized.endsWith('_bw')
    || normalized.includes('bw')
    || normalized.includes('ilford')
    || normalized.includes('trix')
    || normalized.includes('tri-x')
    || normalized.includes('tmax')
    || normalized.includes('acros')
    || normalized.includes('hp5')
    || normalized.includes('fp4')
    || normalized.includes('panf')
    || normalized.includes('delta')
    || normalized.includes('sfx')
    || normalized.includes('xp2')
    || normalized.includes('neopan')
  ) {
    return 'bw';
  }

  return 'color';
}

function sanitizeCoreEnhancedProfile(value, fallback = 'none') {
  const normalizedFallback = CORE_ENHANCED_PROFILE_OPTIONS.has(fallback) ? fallback : 'none';
  const normalized = String(value || normalizedFallback);
  return CORE_ENHANCED_PROFILE_OPTIONS.has(normalized) ? normalized : normalizedFallback;
}

function createDefaultLensCorrectionSettings() {
  return {
    enabled: false,
    selectedLens: null,
    params: {
      focal: 50,
      crop: 1,
      aperture: 8,
      distance: 1000,
      stepMode: 'auto',
      step: 2
    },
    modes: {
      includeTca: true,
      includeVignetting: true
    },
    lastError: ''
  };
}

function guessFocalFromLensProfile(lens) {
  if (!lens || typeof lens !== 'object') return 50;
  const minFocal = sanitizeNumeric(lens.minFocal, NaN, 0, 10_000);
  const maxFocal = sanitizeNumeric(lens.maxFocal, NaN, 0, 10_000);
  if (Number.isFinite(minFocal) && Number.isFinite(maxFocal) && maxFocal >= minFocal && maxFocal > 0) {
    if (minFocal > 0 && maxFocal > 0) return (minFocal + maxFocal) / 2;
  }
  if (Number.isFinite(minFocal) && minFocal > 0) return minFocal;
  if (Number.isFinite(maxFocal) && maxFocal > 0) return maxFocal;
  return 50;
}

function createInitialLensCorrectionState() {
  const base = createDefaultLensCorrectionSettings();
  return {
    enabled: base.enabled,
    selectedLens: base.selectedLens,
    params: { ...base.params },
    modes: { ...base.modes },
    lastError: base.lastError,
    search: {
      lensModel: '',
      lensMaker: '',
      cameraModel: '',
      cameraMaker: ''
    },
    searchResults: [],
    // The camera the search of `searchResults` was narrowed to, which a
    // profile chosen from them keeps (sanitizeLensSelection).
    searchCamera: null,
    statusKey: 'lensStatusNeedProfile',
    statusVars: {},
    source: null,
    // Session-wide: a crop factor, distance or grid step the user typed
    // is kept when a profile is chosen. A typed focal length or aperture
    // is the photo's own (params.focalSource / apertureSource 'user').
    paramTouched: {
      crop: false,
      distance: false,
      stepMode: false,
      step: false
    }
  };
}

// A lens profile as recipes and projects store it (#278): lensfun's maker
// and model for the lens, the crop factor its calibration was measured
// at, its focal and aperture ranges, and the camera the search that found
// it was narrowed to (lensProfileIdentity in lensMaps.js). The running
// lensfun build's handle for it is looked up when maps are built
// (lensHandleFor): a handle is an address in one build's memory. Recipes
// saved before kept the handle besides the name: the name is read, the
// handle and the search score dropped. A record without a maker or model
// (a handle alone) names no lens: enabled lens correction then asks for a
// profile.
function sanitizeLensSelection(input, fallback = null) {
  const source = (input && typeof input === 'object') ? input : fallback;
  if (!source || typeof source !== 'object') return null;
  const maker = String(source.maker || '').trim();
  const model = String(source.model || '').trim();
  if (!maker && !model) return null;
  const cameraModel = String(source.camera?.model || '').trim();
  return {
    maker,
    model,
    minFocal: sanitizeNumeric(source.minFocal, 0, 0, 10_000),
    maxFocal: sanitizeNumeric(source.maxFocal, 0, 0, 10_000),
    minAperture: sanitizeNumeric(source.minAperture, 0, 0, 512),
    maxAperture: sanitizeNumeric(source.maxAperture, 0, 0, 512),
    cropFactor: sanitizeNumeric(source.cropFactor, 1, 0.1, 10),
    camera: cameraModel ? { maker: String(source.camera.maker || '').trim(), model: cameraModel } : null
  };
}

// Where a lens block's focal length or aperture came from (#278): the
// photo's file metadata ('metadata') or the user ('user'); null for a
// default, a guess or a value of unknown origin. Kept with its value: a
// value taken from the fallback brings the fallback's source.
function sanitizeLensShotSource(key, sourceParams, fallbackParams) {
  const value = Number(sourceParams[key]);
  const from = Number.isFinite(value) ? sourceParams : fallbackParams;
  const source = from?.[`${key}Source`];
  return source === 'metadata' || source === 'user' ? source : null;
}

function sanitizeLensCorrection(input, fallback = null) {
  const fallbackValue = (fallback && typeof fallback === 'object')
    ? fallback
    : createDefaultLensCorrectionSettings();
  const source = (input && typeof input === 'object') ? input : {};
  // A photo that says it has no lens has none: never the open photo's.
  const selectedLens = sanitizeLensSelection(source.selectedLens, source.selectedLens === undefined ? fallbackValue.selectedLens : null);

  const fallbackParams = (fallbackValue.params && typeof fallbackValue.params === 'object')
    ? fallbackValue.params
    : createDefaultLensCorrectionSettings().params;
  const sourceParams = (source.params && typeof source.params === 'object') ? source.params : {};
  const stepMode = (sourceParams.stepMode ?? fallbackParams.stepMode) === 'manual' ? 'manual' : 'auto';

  const fallbackModes = (fallbackValue.modes && typeof fallbackValue.modes === 'object')
    ? fallbackValue.modes
    : createDefaultLensCorrectionSettings().modes;
  const sourceModes = (source.modes && typeof source.modes === 'object') ? source.modes : {};

  const focalSource = sanitizeLensShotSource('focal', sourceParams, fallbackParams);
  const apertureSource = sanitizeLensShotSource('aperture', sourceParams, fallbackParams);

  return {
    enabled: Boolean(source.enabled ?? fallbackValue.enabled),
    selectedLens,
    params: {
      focal: sanitizeNumeric(sourceParams.focal, fallbackParams.focal ?? 50, 1, 10_000),
      crop: sanitizeNumeric(sourceParams.crop, fallbackParams.crop ?? 1, 0.1, 10),
      aperture: sanitizeNumeric(sourceParams.aperture, fallbackParams.aperture ?? 8, 0.5, 512),
      distance: sanitizeNumeric(sourceParams.distance, fallbackParams.distance ?? 1000, 0.1, 100_000),
      stepMode,
      step: Math.round(sanitizeNumeric(sourceParams.step, fallbackParams.step ?? 2, 1, 16)),
      ...(focalSource ? { focalSource } : {}),
      ...(apertureSource ? { apertureSource } : {})
    },
    modes: {
      includeTca: (sourceModes.includeTca ?? fallbackModes.includeTca) !== false,
      includeVignetting: (sourceModes.includeVignetting ?? fallbackModes.includeVignetting) !== false
    },
    lastError: String(source.lastError || fallbackValue.lastError || '').slice(0, 300)
  };
}

function makeLinearCurveLut() {
  const curve = new Uint8Array(256);
  for (let i = 0; i < 256; i++) curve[i] = i;
  return curve;
}

function makeLinearCurvePoints() {
  return [{ x: 0, y: 0 }, { x: 255, y: 255 }];
}

function sanitizeNumeric(value, fallback, min = -Infinity, max = Infinity) {
  const n = Number(value);
  const base = Number.isFinite(n) ? n : fallback;
  if (!Number.isFinite(base)) return Number.isFinite(fallback) ? fallback : 0;
  return clampBetween(base, min, max);
}

function sanitizeFilmBase(input, fallback = null) {
  return sanitizeFilmBaseForSettings(input, fallback);
}

function sanitizeCurvePointChannel(points, fallbackPoints = null) {
  const source = Array.isArray(points) ? points : (Array.isArray(fallbackPoints) ? fallbackPoints : null);
  if (!source || source.length < 2) return makeLinearCurvePoints();

  const normalized = [];
  source.forEach((point) => {
    if (!Number.isFinite(parseFloat(point?.x)) || !Number.isFinite(parseFloat(point?.y))) return;
    normalized.push({ x: Math.round(sanitizeNumeric(point.x, 0, 0, 255)), y: Math.round(sanitizeNumeric(point.y, 0, 0, 255)) });
  });
  if (normalized.length < 2) return makeLinearCurvePoints();

  normalized.sort((a, b) => a.x - b.x);
  const deduped = [];
  normalized.forEach((point) => {
    if (!deduped.length) {
      deduped.push(point);
      return;
    }
    const last = deduped[deduped.length - 1];
    if (point.x === last.x) {
      last.y = point.y;
    } else {
      deduped.push(point);
    }
  });
  if (deduped.length < 2) return makeLinearCurvePoints();

  if (deduped[0].x !== 0) {
    deduped.unshift({ x: 0, y: deduped[0].y });
  } else {
    deduped[0].y = Math.round(sanitizeNumeric(deduped[0].y, 0, 0, 255));
  }

  const tail = deduped[deduped.length - 1];
  if (tail.x !== 255) {
    deduped.push({ x: 255, y: tail.y });
  } else {
    tail.y = Math.round(sanitizeNumeric(tail.y, 255, 0, 255));
  }

  if (deduped.length < 2 || deduped[0].x !== 0 || deduped[deduped.length - 1].x !== 255) {
    return makeLinearCurvePoints();
  }
  return deduped;
}

function buildCurveLutFromPoints(points) {
  const safePoints = sanitizeCurvePointChannel(points, null);
  const curve = new Uint8Array(256);
  let spline = null;
  try {
    spline = computeSpline(safePoints);
  } catch (err) {
    spline = null;
  }
  if (!spline) return makeLinearCurveLut();

  for (let i = 0; i < 256; i++) {
    const value = Math.round(spline(i));
    curve[i] = clampBetween(value, 0, 255);
  }
  return curve;
}

function sanitizeCurveLut(channelCurve, fallbackCurve = null) {
  if (channelCurve instanceof Uint8Array && channelCurve.length >= 256) {
    return channelCurve;
  }
  const source = (channelCurve && typeof channelCurve.length === 'number' && channelCurve.length >= 256)
    ? channelCurve
    : ((fallbackCurve && typeof fallbackCurve.length === 'number' && fallbackCurve.length >= 256)
      ? fallbackCurve
      : null);
  if (!source) return null;

  const next = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const value = Number(source[i]);
    if (!Number.isFinite(value)) return null;
    next[i] = clampBetween(Math.round(value), 0, 255);
  }
  return next;
}

// A photo's dust removal: whether it is on, and what counts as dust.
function sanitizeDustRemoval(dust) {
  const number = (value, low, high, fallback) => (value !== null && value !== undefined && Number.isFinite(Number(value))
    ? Math.min(high, Math.max(low, Math.round(Number(value)))) : fallback);
  return { enabled: Boolean(dust?.enabled), strength: number(dust?.strength, 1, 10, 3), maxParticleSize: number(dust?.maxParticleSize, 6, 80, 40) };
}

function clampBetween(v, min, max) {
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

export {
  clampBetween, createInitialLensCorrectionState, sanitizeDustRemoval, sanitizePresetType,
  inferFilmTypeFromLegacyPreset, sanitizeNumeric, sanitizeFilmBase, sanitizeLensCorrection,
  sanitizeCoreEnhancedProfile, sanitizeCurvePointChannel, sanitizeCurveLut, buildCurveLutFromPoints,
  sanitizeLensSelection, createDefaultLensCorrectionSettings, makeLinearCurveLut, guessFocalFromLensProfile
};
