import { checkedResponse } from '../silvercore/analysis/densityResponse.js';
import { Engine } from '../silvercore/engine/Engine.js';
import { loadFilmPresets, getLoadedFilmPresets } from '../silvercore/engine/filmPresetsLoader.js';
import { bwMixWeights, toneProfiles } from '../silvercore/engine/Presets.js';
import { PROFILES as ENHANCED_PROFILE_NAMES } from '../silvercore/engine/EnhancedProfiles.js';
import {
  fromImageData8,
  toImageData8,
  cloneImage16,
} from '../silvercore/util/image16.js';
import { applyFilmBaseCompensationToBuffer } from './filmBaseCompensation.js';
import { axisAccelerator } from './axisAccelerator.js';
import { analyzeImage, finishAnalysis, analyzeGreyImage, readGreySource, greyChannelLevels, adjustSaturation, analysisBoundsFor } from '../silvercore/engine/ImageProcessor.js';
import { createLayerHistograms, accumulateLayerHistograms, LAYER_BASE_MARGIN } from './layerCurves.js';
import { normalizePaperId, normalizeToningId } from '../silvercore/engine/PaperProfiles.js';
import { applyExposureStopsToGrey, applyExposureStopsToGreyRect, applyExposureStopsToImage16Rect, hasExposureStops, exposureStopsCover, exposeRgbaRun, exposeGreyValue } from '../silvercore/util/localExposure.js';
import {
  mixToGrey,
  allOpaque,
  packGreyTable,
  writeGreyOutput,
  convertGreyFromSource,
} from '../silvercore/util/greyPlane.js';
import { rasterizeExposureStopsTiled, updateExposureStopsMap, exposureMapKey, exposureStopsBytes, liveStrokeCoverageRect } from './localExposure.js';
import { applyFlatFieldToImage16 } from './flatField.js';
import { analysisPixelBounds } from '../silvercore/analysis/analysisRegion.js';
import { LARGE_IMAGE_PIXELS } from '../runtime/imageMemoryBudget.js';
import { drcEnabled, sampleDrcInput, solveDrcMap, buildDrcStage, exposeDrcReference, drcMapKey, drcMethodParams, drcPrepKey, estimateDrcEffect, drcPictureOf, drcPictureKey } from './dynamicRange.js';
import { computeFilmBaseGains, compensatedFilmBaseLevels, filmBaseCodes } from './filmBaseCompensation.js';
import { checkedPrint, usesPrintModel } from '../silvercore/print/printAnalysis.js';
import { PRINT_MODEL, isPrintModel, presetOnPrint, withPrintLook } from '../silvercore/print/printLooks.js';
import { neutralFilters } from '../silvercore/print/printCurve.js';

// EnhancedProfiles.js owns the list of shipped 3D-LUT profiles and their .bin URLs;
// deriving the whitelist from it keeps the two in step. A hand-copied list here is
// what silently dropped 'noritsu' — the 196 KB noritsu.bin shipped in every build
// but the 'Noritsu Lab' preset's profile was rewritten to 'none' before it loaded.
const ENHANCED_PROFILE_SET = new Set(ENHANCED_PROFILE_NAMES);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function sanitizeNumber(value, fallback, min, max) {
  const n = Number(value);
  const base = Number.isFinite(n) ? n : fallback;
  return clamp(base, min, max);
}

// Resolve any input shape into Image16. Accepts:
//   - Image16 directly ({ width, height, data: Uint16Array })
//   - ImageData carrying an attached __image16 (loader output)
//   - Plain ImageData (upcast via ×257)
function toImage16(input) {
  if (input && input.data instanceof Uint16Array) return input;
  if (input && input.__image16 && input.__image16.data instanceof Uint16Array) {
    return input.__image16;
  }
  return fromImageData8(input);
}

// Plain JPEG/PNG previews have no attached plane. Keep their promotion with the
// engine slot so unchanged inputs retain both the analysis and film-base cache.
// forceFullProcess also supports callers that explicitly refresh pixels in place:
// such requests (and large images) promote for this request only, and the fresh
// plane is ours, so it serves as the work plane instead of being copied again.
function toImage16ForSlot(slot, input, transient = false) {
  if (input.data instanceof Uint16Array || input.__image16?.data instanceof Uint16Array) {
    slot.promotedSource = null;
    return { image: toImage16(input), owned: false };
  }
  if (transient) {
    slot.promotedSource = null;
    return { image: fromImageData8(input), owned: true };
  }
  const cached = slot.promotedSource;
  if (cached && cached.source === input.data
      && cached.image.width === input.width && cached.image.height === input.height) {
    return { image: cached.image, owned: false };
  }
  const image = fromImageData8(input);
  slot.promotedSource = { source: input.data, image };
  return { image, owned: false };
}

// Identity of a pixel buffer for the cache keys, without holding the buffer: a key
// that kept the array itself would pin a received 60 MP source in a retained worker.
const _bufferIds = new WeakMap();
let _nextBufferId = 1;
function _bufferId(buffer) {
  if (!buffer) return 0;
  let id = _bufferIds.get(buffer);
  if (!id) {
    id = _nextBufferId++;
    _bufferIds.set(buffer, id);
  }
  return id;
}

// `region` (#248's detail layer): the buffer is the region of a frame of
// frameWidth x frameHeight at originX/originY, and gets that region's stops.
//
// Interactive slots keep a dense map that follows the stroke list (#254 D1): a
// new stroke is added into it and an undone last stroke written back, only
// inside that stroke's box, and `slot.exposureChange` names the box so the
// post-exposure level is updated there only. `transient` requests (full
// resolution, exports) get a tiled map (#254 D5): 256 x 256 tiles only where
// strokes reach. Both hold exactly the values of a full dense raster.
function localExposureStopsForSlot(slot, settings, width, height, region = null, transient = false) {
  const exposure = settings?.localExposure;
  const geometry = settings?.localExposureGeometry;
  if (!geometry || !exposure?.strokes?.length) {
    slot.exposureMap = null;
    slot.exposureChange = null;
    return null;
  }
  const workingGeometry = region
    ? { ...geometry, width: region.frameWidth, height: region.frameHeight, window: { x: region.originX, y: region.originY, width, height } }
    : { ...geometry, width, height };
  // Settings snapshots are copied on each render: object identity alone cannot
  // identify an unchanged stroke. The exact content also catches undo and edits.
  if (transient) {
    const key = exposureMapKey(exposure, workingGeometry);
    if (!slot.exposureMap || slot.exposureMap.key !== key) {
      slot.exposureMap = { key, tiled: true, stops: rasterizeExposureStopsTiled(exposure, workingGeometry) };
      slot.exposureChange = null;
      _stats.exposureMaps.tiled++;
    }
    return slot.exposureMap.stops;
  }
  const previous = slot.exposureMap && !slot.exposureMap.tiled ? slot.exposureMap : null;
  const { map, change } = updateExposureStopsMap(previous, exposure, workingGeometry, _stats.exposureMaps);
  // An unchanged map keeps the last change: the level may not have followed it
  // yet (the GPU preview's prepare updates the map before the next frame).
  if (map !== previous || change) slot.exposureChange = change;
  slot.exposureMap = map;
  return map.stops;
}

// Dynamic range compression (dynamicRange.js, docs/dynamic-range-compression.md):
// an exposure of the negative after the analysis and before the curves, at
// the engine's exposure stage (Engine._applyLocalExposure calls
// params.drc.expose), fused with the dodge-and-burn strokes: the stage reads
// the plane as it enters that stage and writes the exposed pixels back into
// it, on the GPU (setDrcExposerFactory; render/dynamicRangeGpu.js) or in
// JavaScript (exposeDrcReference, the same arithmetic). No stops plane: what
// stays is one byte per pixel of saturation protection's weight, read after
// the curves.
//
// The map comes from `settings.drcSample`, the photo's sample the editor made
// from its full-resolution frame, or else from this conversion's input (a
// full-resolution conversion makes the same sample from the same pixels),
// prepared per cell with the engine's preprocessing once the analysis is
// known. A detail region needs the frame's sample: alone it would solve
// another map.
let _drcSeq = 0;
let _drcExposerFactory = null;
let _drcExposer = null;
const _drcMaps = new Map(); // key -> map, the last few
const _drcStats = { gpu: 0, reference: 0, gpuFailures: 0, lastError: '' };

/**
 * The GPU stage for this realm: `factory()` returns { supported, expose(image16, map, method, options), dispose, lost }.
 * Without one (Node, a browser without WebGL2 float targets) the JavaScript reference runs.
 */
export function setDrcExposerFactory(factory) {
  try { _drcExposer?.dispose?.(); } catch { /* a lost context has nothing to free */ }
  _drcExposer = null;
  _drcExposerFactory = typeof factory === 'function' ? factory : null;
}

export function getDrcStats() {
  return { ..._drcStats, exposer: _drcExposer ? (_drcExposer.supported ? 'gpu' : 'unsupported') : _drcExposerFactory ? 'pending' : 'none' };
}

function _gpuExposer() {
  if (!_drcExposerFactory) return null;
  if (!_drcExposer || _drcExposer.lost?.()) {
    try { _drcExposer?.dispose?.(); } catch { /* lost */ }
    try { _drcExposer = _drcExposerFactory(); } catch (error) { _drcExposer = { supported: false, error }; }
  }
  return _drcExposer.supported ? _drcExposer : null;
}

/**
 * The engine's preprocessing before its exposure stage, for the map's sample
 * (dynamicRange.js drcSampleLuminance): film-base gains (colour), the B&W mix,
 * the pre-tone saturation, the positive's gain and white balance. The GPU
 * preview (main.js) solves its maps with the same, so they are this
 * conversion's maps.
 */
export function drcPrepFor(settings, mode, params, positiveAnalysis = null) {
  const compensation = filmBaseCompensationFor(settings, mode);
  const gains = compensation?.base ? computeFilmBaseGains(compensation.base, compensation.options) : null;
  const w = monochromeConversion(mode, params) ? (bwMixWeights[params.bwMix] || bwMixWeights.standard) : null;
  return {
    gains: gains ? { r: gains.r, g: gains.g, b: gains.b } : null,
    mix: w ? [w.r, w.g, w.b] : null,
    preSaturation: params.preSaturation ?? 100,
    positive: mode === 'positive' && positiveAnalysis ? { gain: positiveAnalysis.gain, wb: [...positiveAnalysis.wb] } : null
  };
}

/**
 * The compression's exposure stage on a plane (in place), on this realm's GPU
 * when it has one, else in JavaScript. Returns which ran.
 */
export function exposeDrcFrame(image16, map, method, options) {
  const gpu = _gpuExposer();
  if (gpu) {
    try {
      // Bands the GPU could not do are finished by the reference inside.
      const outcome = gpu.expose(image16, map, method, options);
      _drcStats.gpu++;
      if (outcome?.referenceTiles) { _drcStats.gpuFailures++; _drcStats.lastError = gpu.lastError || ''; return 'gpu+reference'; }
      return 'gpu';
    } catch (error) {
      // Thrown before any band was written (the map, the framebuffer).
      _drcStats.gpuFailures++;
      _drcStats.lastError = String(error?.message || error);
    }
  }
  exposeDrcReference(image16, buildDrcStage(map), method, options);
  _drcStats.reference++;
  return 'reference';
}

function _validDrcSample(sample) {
  return sample && typeof sample.key === 'string' && sample.rgb instanceof Float32Array
    && sample.rgb.length === sample.width * sample.height * 3 && sample.width > 0 ? sample : null;
}

function _drcMap(sample, sampleKey, prep, settings, inverted, picture) {
  const key = `${sampleKey}|${drcPrepKey(prep)}|${drcMapKey(settings)}|${inverted ? 'neg' : 'pos'}|${drcPictureKey(picture)}`;
  let map = _drcMaps.get(key);
  if (!map) {
    map = solveDrcMap(sample, settings, { prep, inverted, picture });
    if (!map) return null;
    map.key = key;
    _drcMaps.set(key, map);
    while (_drcMaps.size > 4) _drcMaps.delete(_drcMaps.keys().next().value);
  }
  return map;
}

function _planDrc(slot, settings, mode, input16, params, region) {
  params.drc = null;
  params.drcProtection = null;
  slot.drcExposure = null;
  if (!drcEnabled(settings)) {
    slot.drc = null;
    return false;
  }
  const supplied = _validDrcSample(settings.drcSample);
  if (region && !supplied) return false;
  const width = input16.width;
  const height = input16.height;
  const bufferId = _bufferId(input16.data);
  const sampleKey = supplied ? `s:${supplied.key}` : `own:${bufferId}:${width}x${height}`;
  const cached = slot.drc && slot.drc.sampleKey === sampleKey ? slot.drc.sample : null;
  // The input as the conversion received it, before anything writes the work buffer.
  const sample = supplied || cached || sampleDrcInput(input16.data, width, height);
  slot.drc = { sampleKey, sample };
  const inverted = mode !== 'positive';
  const method = drcMethodParams(settings);
  const frame = region ? { x: region.originX, y: region.originY, frameWidth: region.frameWidth, frameHeight: region.frameHeight } : null;
  const protect = !monochromeConversion(mode, params) ? method.protect : 0;
  const seq = ++_drcSeq;
  params.drc = {
    // The exposed level's key: the sample, the solve settings and shares.
    key: `${sampleKey}|${drcMapKey(settings)}|${method.shadowShare}|${method.highlightShare}|${protect}|${mode}`,
    seq,
    expose(image16, engine) {
      const prep = drcPrepFor(settings, mode, params, engine.positiveAnalysis);
      const map = _drcMap(sample, sampleKey, prep, settings, inverted, drcPictureOf(params));
      if (!map) return;
      const n = image16.width * image16.height;
      const weights = protect > 0 ? new Uint8Array(n) : null;
      const strokes = params.localExposureStops && params.localExposureStops !== true ? params.localExposureStops : null;
      const options = { inverted, strokes, frame, weights };
      params.drcPath = exposeDrcFrame(image16, map, method, options);
      params.drcProtection = weights ? { weights, width: image16.width, height: image16.height, protect } : null;
    }
  };
  // The stops changed as a whole: no stroke box to follow in place.
  slot.exposureChange = null;
  slot.drcExposure = { key: params.drc.key };
  return true;
}

// The post-exposure level's key: the strokes' map and the compression's.
function _exposureKeyOf(slot) {
  return `${slot.exposureMap ? slot.exposureMap.key : ''}${slot.drcExposure ? `|${slot.drcExposure.key}` : ''}`;
}

function normalizeAnalysisOverride(value) {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const channels = value.map((channel) => {
    if (!channel || typeof channel !== 'object') return null;
    const response = checkedResponse(channel.densityResponse);
    const print = checkedPrint(channel.print);
    const white = Number(channel.whitePointOrigin);
    const black = Number(channel.blackPointOrigin);
    const mean = Number(channel.meanPoint);
    if (![white, black, mean].every(Number.isFinite)) return null;
    return {
      whitePointOrigin: Math.round(Math.max(0, Math.min(65535, white))),
      blackPointOrigin: Math.round(Math.max(0, Math.min(65535, black))),
      meanPoint: Math.max(0, Math.min(1, mean)),
      settingName: String(channel.settingName || ''),
      ...(response ? { densityResponse: response } : {}),
      ...(print ? { print } : {}),
    };
  });
  return channels.every(Boolean) ? channels : null;
}

function normalizeSaturation(value) {
  return Math.round(sanitizeNumber(value, 100, 0, 200));
}

function normalizeCurvePrecision(value) {
  if (value === 'smooth' || value === 'precise') return value;
  return 'auto';
}

function normalizeEnhancedProfile(value) {
  const normalized = String(value || 'none');
  return ENHANCED_PROFILE_SET.has(normalized) ? normalized : 'none';
}

// Film presets name a tone profile ('base', 'base_gamma', 'filmic', ...). Anything the
// engine does not know about resolves to null, which leaves Engine.buildSettings free to
// derive the profile from the colour model exactly as it did before.
function normalizeToneProfile(value) {
  if (!value) return null;
  const name = String(value);
  return Object.prototype.hasOwnProperty.call(toneProfiles, name) ? name : null;
}

// Merge a film preset into the caller's settings.
//
// Precedence: the PRESET supplies defaults, the CALLER wins. A preset carries 23 keys.
// The app mirrors 8 of them (enhancedProfile, saturation, glow, fade, shadows,
// highlights, blacks, whites) into its own state the moment the preset is picked and
// sends them back on every conversion, so merging the preset on top — the old
// `{ ...baseSettings, ...preset.settings }` — silently re-applied the preset's values
// over the live sliders: the knob moved, the image did not. The other 15 keys
// (toneProfile, shadow/highlight/mid toning, ranges, layerOrder, wbTonality, ...) have
// no UI control and are never sent by the caller, so they still reach the engine from
// the preset. Keys the caller leaves `undefined` never mask a preset value.
function mergeFilmPresetSettings(baseSettings, presetSettings) {
  const merged = { ...presetSettings };
  for (const key of Object.keys(baseSettings)) {
    const value = baseSettings[key];
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

function namesFilmPreset(settings) {
  return Boolean(settings.filmPreset && settings.filmPreset !== 'none');
}

function applyFilmPresetFrom(filmPresets, baseSettings, presetId) {
  if (!presetId || presetId === 'none') return baseSettings;
  const preset = filmPresets[presetId];
  if (!preset || !preset.settings) return baseSettings;
  return mergeFilmPresetSettings(baseSettings, isPrintModel(baseSettings.colorModel) ? presetOnPrint(preset.settings) : preset.settings);
}

// Exported for tests and introspection: resolves caller settings + film preset into the
// flat, range-checked parameter object the engine consumes.
export async function buildSilverCoreParams(mode, settings = {}) {
  return resolveSilverCoreParams(mode, settings, namesFilmPreset(settings) ? await loadFilmPresets() : null);
}

// buildSilverCoreParams() for callers that must not wait (the GPU preview draws in the
// animation frame, #239): null while a named film preset's table has not loaded yet,
// whose load it then starts.
export function trySilverCoreParams(mode, settings = {}) {
  if (!namesFilmPreset(settings)) return resolveSilverCoreParams(mode, settings, null);
  const filmPresets = getLoadedFilmPresets();
  if (!filmPresets) {
    void loadFilmPresets().catch(() => {});
    return null;
  }
  return resolveSilverCoreParams(mode, settings, filmPresets);
}

// The measured holder aperture is symmetric, so rotating or mirroring the
// original does not move its centre. A crop or explicit analysis takes priority.
function meteringRegion(settings, model) {
  if (settings.analysisRegion) return { ...settings.analysisRegion };
  const inset = settings.filmBase?.windowInset;
  if ((model !== 'neutral-axis' && model !== PRINT_MODEL) || settings.filmBase?.method !== 'auto' || settings.cropRegion ||
      settings.borderBuffer === 0 ||
      !Number.isInteger(inset) || inset <= 0 || inset > 24) return null;
  const margin = inset / 100;
  return { left: margin, top: margin, width: 1 - 2 * margin, height: 1 - 2 * margin };
}

// The synchronous body of buildSilverCoreParams, with the film-preset table given.
export function resolveSilverCoreParams(mode, settings = {}, filmPresets = null) {
  if (namesFilmPreset(settings) && !filmPresets) throw new Error('Film presets are not loaded');
  const preset = applyFilmPresetFrom(filmPresets, settings, settings.filmPreset);
  const prints = mode !== 'positive' && isPrintModel(preset.colorModel);
  const merged = prints ? withPrintLook(preset, mode) : preset;
  const colorModel = String(merged.colorModel || 'standard');
  // Standard negatives carry a blue hue correction; positive scans already
  // have positive colour, so their neutral starting model must be identity.
  // A B&W positive (reversal film, a monochrome print) is a positive whose
  // channels are mixed to one grey before anything reads them, as a B&W
  // negative's are: every later stage then sees R = G = B.
  const monochrome = mode === 'positive' && settings.positiveMonochrome === true;
  const resolvedColorModel = prints ? PRINT_MODEL : mode === 'bw' || monochrome ? 'mono' : mode === 'positive' && (colorModel === 'standard' || colorModel === 'neutral-axis' || isPrintModel(colorModel)) ? 'none' : colorModel;

  // Determine imageType from mode
  const imageType = mode === 'positive' ? 'positive' : 'negative';

  return {
    colorModel: resolvedColorModel,
    imageType,
    ...(prints ? printParamsOf(merged, mode) : {}),
    // Optional override; null means "derive from the colour model" (Engine.buildSettings).
    toneProfile: normalizeToneProfile(merged.toneProfile) || (mode === 'positive' ? 'positive' : null),
    positiveMode: merged.positiveMode === 'edit' ? 'edit' : 'correct',
    slide: mode === 'positive' && isPrintModel(settings.colorModel), // how a positive is read (PositiveProcessing.js)
    monochrome,
    preSaturation: Math.round(sanitizeNumber(merged.preSaturation, 100, 0, 200)),
    borderBuffer: Math.round(sanitizeNumber(merged.borderBuffer, 10, 0, 30)),
    analysisRegion: meteringRegion(merged, resolvedColorModel),
    // Roll analysis: shared channelData that replaces this frame's histogram.
    analysisOverride: normalizeAnalysisOverride(merged.analysisOverride),
    brightness: sanitizeNumber(merged.brightness, 0, -100, 100),
    exposure: sanitizeNumber(merged.exposure, 0, -300, 300),
    contrast: sanitizeNumber(merged.contrast, 0, -100, 100),
    highlights: sanitizeNumber(merged.highlights, 0, -100, 100),
    shadows: sanitizeNumber(merged.shadows, 0, -100, 100),
    whites: sanitizeNumber(merged.whites, 0, -100, 100),
    blacks: sanitizeNumber(merged.blacks, 0, -100, 100),
    wbMode: String(merged.wbMode || 'auto'),
    temperature: sanitizeNumber(merged.temperature, 0, -100, 100),
    tint: sanitizeNumber(merged.tint, 0, -100, 100),
    // Cyan/red balance (the enlarger's C filtration); distinct from the legacy
    // step-3 `cyan` adjustment that the app's settings object also carries.
    colorCyan: sanitizeNumber(merged.colorCyan, 0, -100, 100),
    // Paper emulation, gated by the mode so RA-4 papers never reach a B&W print.
    paper: normalizePaperId(merged.paper, mode === 'positive' ? 'positive' : mode),
    paperToning: normalizeToningId(merged.paperToning),
    paperToningStrength: Math.round(sanitizeNumber(merged.paperToningStrength, 100, 0, 100)),
    saturation: normalizeSaturation(merged.saturation),
    glow: sanitizeNumber(merged.glow, 0, 0, 100),
    fade: sanitizeNumber(merged.fade, 0, 0, 100),
    curvePrecision: normalizeCurvePrecision(merged.curvePrecision),
    source: String(merged.source || 'cameraScan'),
    // Inert: the 16-bit pipeline has no GPU path (Engine._applyLuts is CPU-only and
    // Engine.initWebGL is never called from here). Kept so the plumbing stays visible.
    useWebGL: merged.useWebGL !== false,
    enhancedProfile: normalizeEnhancedProfile(merged.enhancedProfile),
    profileStrength: Math.round(sanitizeNumber(merged.profileStrength, 100, 0, 200)),
    midCyan: sanitizeNumber(merged.midCyan, 0, -100, 100),
    midTint: sanitizeNumber(merged.midTint, 0, -100, 100),
    midTemp: sanitizeNumber(merged.midTemp, 0, -100, 100),
    shadowRange: sanitizeNumber(merged.shadowRange, 5, 0, 10),
    highlightRange: sanitizeNumber(merged.highlightRange, 5, 0, 10),
    wbTonality: String(merged.wbTonality || 'addDensity'),
    shadowCyan: sanitizeNumber(merged.shadowCyan, 0, -100, 100),
    shadowTint: sanitizeNumber(merged.shadowTint, 0, -100, 100),
    shadowTemp: sanitizeNumber(merged.shadowTemp, 0, -100, 100),
    highlightCyan: sanitizeNumber(merged.highlightCyan, 0, -100, 100),
    highlightTint: sanitizeNumber(merged.highlightTint, 0, -100, 100),
    highlightTemp: sanitizeNumber(merged.highlightTemp, 0, -100, 100),
    layerOrder: String(merged.layerOrder || 'colorFirst'),
    autoToneLevel: Math.round(sanitizeNumber(merged.autoToneLevel, 100, 0, 100)),
    autoColorLevel: Math.round(sanitizeNumber(merged.autoColorLevel, 100, 0, 100)),
    filmWB: String(merged.filmWB || 'none'),
    bwMix: String(merged.bwMix || 'standard'),
  };
}

// What the print model reads the film with (silvercore/print): a colour negative's base and
// the balance it carries, or a black and white one's base as the grey its scan is mixed to.
function printParamsOf(settings, mode) {
  const bare = bareFilmBase(settings);
  if (mode !== 'bw') return { printBase: filmBaseCodes(printFilmBase(settings)), printBaseBare: bare, scanPrimaries: scanPrimariesOf(settings) };
  const { r, g, b } = bwMixWeights[settings.bwMix] || bwMixWeights.standard;
  const base = bare ? filmBaseCodes(settings.filmBase) : null;
  return { printGrey: true, printBase: base && Math.round(base[0] * r + base[1] * g + base[2] * b) };
}

// Whether this conversion mixes its input to grey first: a B&W negative, or a
// positive marked monochrome (resolveSilverCoreParams `monochrome`).
export function monochromeConversion(mode, params) {
  return mode === 'bw' || (mode === 'positive' && params?.monochrome === true);
}

export function toGrayscaleInPlace(image16, mixPreset) {
  const weights = bwMixWeights[mixPreset] || bwMixWeights.standard;
  const data = image16.data;
  for (let i = 0; i < data.length; i += 4) {
    const y = Math.round(data[i] * weights.r + data[i + 1] * weights.g + data[i + 2] * weights.b);
    data[i] = y;
    data[i + 1] = y;
    data[i + 2] = y;
  }
  return image16;
}

// --- Layer 1: Engine cache ---
// Dual cache for preview (small) and full (large) resolution engines.
//
// The cache holds the engine, the loaded 3D profile, the film-base-compensated
// `pristineBuffer`, the prepared prefix planes (see _prepareRgba / _prepareGrey) and a
// description of the inputs the current histogram analysis was computed from. It
// deliberately does NOT hold the buffer handed back to the caller — see
// _takeWorkBuffer. Requests with forceFullProcess and images over LARGE_IMAGE_PIXELS
// keep no plane at all (_transientWorkBuffer).
// Every rebuild or drop of a slot's pristine or prepared planes takes a new
// epoch, so a live dodge-and-burn request (#254) can tell that the planes of the
// frame it paints over are still the ones in the slot.
let _planeEpoch = 0;
let _liveSeq = 0;

function _bumpPlanes(slot) {
  slot.planeEpoch = ++_planeEpoch;
}

function _createSlot() {
  return {
    planeEpoch: ++_planeEpoch,
    // What the last interactive conversion of this slot drew with, for live
    // dodge-and-burn rectangles (#254 C): see renderLiveExposureRect.
    live: null,
    engine: null,
    width: 0,
    height: 0,
    profile: null,
    pristineBuffer: null,
    lastSourceRef: null,
    lastFilmBaseGains: null,
    analysis: null,
    referencePixels: {},
    promotedSource: null,
    exposureMap: null,
    // Dynamic range compression: the sample, map and stops of the last
    // interactive conversion (_planDrc), and the key it adds to the exposed level.
    drc: null,
    drcExposure: null,
    // What the last map update changed in place: { fromKey, rect } or null (#254).
    exposureChange: null,
    // Pre-exposure level: { key, kind: 'rgba' | 'grey', plane, alpha }. `plane` is an
    // Image16 (rgba), a Uint16Array (grey) or null when the pristine plane or the
    // source itself is the prepared state.
    prepared: null,
    // Post-exposure level, only while dodge-and-burn stops exist: { key, plane }.
    exposed: null,
  };
}

// Counters for the tests: how often the expensive per-pixel prefix stages ran.
// exposedUpdates: post-exposure levels updated inside a stroke's box only (#254);
// exposureMaps: how the stops maps were made (full / extended / undone / tiled).
const _stats = { preprocess: 0, preparedBuilds: 0, exposedBuilds: 0, exposedUpdates: 0, liveRects: 0,
  exposureMaps: { full: 0, extended: 0, undone: 0, tiled: 0 } };

function _levelBytes(level) {
  const plane = level && level.plane;
  if (!plane) return 0;
  return (plane.data || plane).byteLength;
}

// What each slot holds and how often the prefix stages ran; for tests and debugging.
export function getSilverCoreCacheStats() {
  const slotInfo = (slot) => ({
    pristineBytes: slot.pristineBuffer ? slot.pristineBuffer.byteLength : 0,
    lastSourceRef: Boolean(slot.lastSourceRef),
    promotedSource: Boolean(slot.promotedSource),
    preparedKind: slot.prepared ? slot.prepared.kind : null,
    preparedBytes: _levelBytes(slot.prepared),
    exposedBytes: _levelBytes(slot.exposed),
    exposureMapBytes: slot.exposureMap ? exposureStopsBytes(slot.exposureMap.stops) : 0,
    exposureMapTiled: Boolean(slot.exposureMap?.tiled),
    levels: (_levelBytes(slot.prepared) ? 1 : 0) + (_levelBytes(slot.exposed) ? 1 : 0),
  });
  return { ..._stats, exposureMaps: { ..._stats.exposureMaps },
    preview: slotInfo(_cache.preview), full: slotInfo(_cache.full), scratch: slotInfo(_cache.scratch), roi: slotInfo(_cache.roi) };
}

// Tests exercise the large-image rule on small frames.
let _largeImagePixels = LARGE_IMAGE_PIXELS;
export function setLargeImagePixelsForTesting(pixels = LARGE_IMAGE_PIXELS) {
  _largeImagePixels = pixels;
}

const _cache = {
  preview: _createSlot(),
  full: _createSlot(),
  // Test strips and other side renders: never disturbs the preview or export cache.
  scratch: _createSlot(),
  // The detail layer's regions (#248): one fixed size, so panning never
  // rebuilds the engine; regions are transient and keep no plane.
  roi: _createSlot(),
};

function filmBaseCompensationEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  const aBase = a.base || {};
  const bBase = b.base || {};
  const aOptions = a.options || {};
  const bOptions = b.options || {};
  return aBase.r === bBase.r
    && aBase.g === bBase.g
    && aBase.b === bBase.b
    && aBase.r16 === bBase.r16
    && aBase.g16 === bBase.g16
    && aBase.b16 === bBase.b16
    && aOptions.method === bOptions.method
    && aOptions.strength === bOptions.strength
    && aOptions.primaries === bOptions.primaries
    && (aOptions.layerCurves?.id || '') === (bOptions.layerCurves?.id || '')
    && (a.flatFieldKey || '') === (b.flatFieldKey || '');
}

// Identity of a flat-field correction for the cache: which map, in which frame geometry.
function flatFieldKeyOf(settings) {
  const map = settings && settings.flatField;
  if (!map || !map.gains) return '';
  const g = settings.flatFieldGeometry || {};
  const crop = g.cropRegion ? `${g.cropRegion.left ?? g.cropRegion.x}|${g.cropRegion.top ?? g.cropRegion.y}|${g.cropRegion.width}|${g.cropRegion.height}` : '';
  return `${map.id || 'map'}|${g.baseWidth}x${g.baseHeight}|${g.rotationAngle || 0}|${g.mirrored ? 1 : 0}|${crop}`;
}

// The roll's layer curves a conversion of `settings` in `mode` applies, or null.
function layerCurvesOf(settings, mode) {
  const curves = mode === 'color' && settings && settings.filmBase ? settings.layerCurves : null;
  return curves && curves.id && curves.r && curves.b ? curves : null;
}

// The film-base / flat-field preprocessing a conversion of `settings` in `mode` bakes
// into its pristine plane, or null when there is none.
//
// Film-base compensation cancels the orange mask, which only colour negative film
// has. B&W film has no mask (and the Step-2 UI hides the control for it) and slide
// film has none either — but the app still sends a filmBase object, so B&W scans were
// multiplied by the default {210,140,90} base (r 0.70 / g 1.05 / b 1.63 in linear
// mode, clipping blue above ~61% of range) or by whatever colour negative happened to
// be sampled last, making the same file convert differently from run to run.
// The flat field (camera-scan light pad) applies to every mode; it is baked
// into the same cached buffer as the film base compensation.
function filmBaseCompensationFor(settings, mode) {
  const flatFieldKey = flatFieldKeyOf(settings);
  const print = printCompensationOf(settings, mode);
  if (print) {
    return { ...print, flatField: flatFieldKey ? settings.flatField : null, flatFieldGeometry: flatFieldKey ? settings.flatFieldGeometry : null, flatFieldKey };
  }
  return (mode === 'color' && settings && settings.filmBase) || flatFieldKey
    ? {
        base: mode === 'color' && settings && settings.filmBase ? settings.filmBase : null,
        options: {
          method: settings.filmBaseCompensation || settings.filmBaseMethod || 'density',
          strength: settings.filmBaseStrength ?? 1,
          // The roll's layer curves follow the gains (layerCurves.js): colour
          // negatives with a film base only.
          layerCurves: layerCurvesOf(settings, mode)
        },
        flatField: flatFieldKey ? settings.flatField : null,
        flatFieldGeometry: flatFieldKey ? settings.flatFieldGeometry : null,
        flatFieldKey
      }
    : null;
}

// The print model needs a film base whatever the recipe holds: without one, the
// average C-41 mask of a scan exposed for its base.
const AVERAGE_FILM_BASE = Object.freeze({ r: 210, g: 140, b: 90 });
// A base that was guessed from the picture is no reference for densities: the
// clearest film in view is (filmBaseDetection.js).
function printFilmBase(settings) {
  const base = settings.filmBase;
  if (!filmBaseCodes(base)) return AVERAGE_FILM_BASE;
  const clearest = bareFilmBase(settings) ? null : base.clearest;
  if (!Array.isArray(clearest) || clearest.length !== 3) return base;
  const [r16, g16, b16] = clearest;
  return { r: Math.round(r16 / 257), g: Math.round(g16 / 257), b: Math.round(b16 / 257), r16, g16, b16 };
}

// Whether the recipe's base was measured on film without a picture: what the
// detection says of its own (filmBaseDetection.js), and what a person picked.
function bareFilmBase(settings) {
  const base = settings.filmBase;
  return Boolean(filmBaseCodes(base)) && (base.bare === true || base.method === 'manual' || base.method === 'picked');
}

function scanPrimariesOf(settings) {
  return settings.filmBase?.primaries === 'camera' ? 'camera' : 'srgb';
}

function printCompensationOf(settings, mode) {
  return mode === 'color' && isPrintModel(settings?.colorModel)
    ? { base: printFilmBase(settings), options: { method: 'print', strength: 1, primaries: scanPrimariesOf(settings), layerCurves: null } }
    : null;
}

// The part of the analysis state that describes the preprocessing.
function filmBaseKeyOf(filmBaseCompensation) {
  const base = filmBaseCompensation ? filmBaseCompensation.base : null;
  const options = filmBaseCompensation ? filmBaseCompensation.options : null;
  return (base
    ? `${base.r}|${base.g}|${base.b}|${base.r16}|${base.g16}|${base.b16}|${options.method}${options.primaries || ''}${options.primaries && base.bare ? '|bare' : ''}|${options.strength}${options.layerCurves ? `|${options.layerCurves.id}` : ''}`
    : '') + (filmBaseCompensation && filmBaseCompensation.flatFieldKey ? `|ff:${filmBaseCompensation.flatFieldKey}` : '');
}

// Preprocessing that is baked into the cached pristine buffer: the flat field
// (light-pad falloff) first, then the film base compensation. A detail region
// (#248, `preprocess.region`) gets the flat field of its place in the frame.
function _preprocessBuffer(data, width, height, preprocess) {
  _stats.preprocess++;
  if (preprocess.flatField && preprocess.flatFieldGeometry) {
    const region = preprocess.region || null;
    applyFlatFieldToImage16({ width, height, data }, preprocess.flatField, region
      ? { ...preprocess.flatFieldGeometry, width: region.frameWidth, height: region.frameHeight, window: { x: region.originX, y: region.originY } }
      : { ...preprocess.flatFieldGeometry, width, height });
  }
  if (preprocess.base) {
    applyFilmBaseCompensationToBuffer(data, preprocess.base, preprocess.options);
  }
}

function _slotFor(options) {
  if (options && options.scratch) return _cache.scratch;
  if (options && options.region) return _cache.roi;
  return (options && options.preview) ? _cache.preview : _cache.full;
}

function _getOrCreateEngine(slot, w, h) {
  if (slot.engine && slot.width === w && slot.height === h) {
    return slot.engine;
  }
  Object.assign(slot, _createSlot());
  slot.engine = new Engine(w, h);
  slot.width = w;
  slot.height = h;
  return slot.engine;
}

async function _ensureProfile(slot, engine, profileName) {
  if (slot.profile === profileName) return;
  try {
    await engine.setEnhancedProfile(profileName);
    slot.profile = profileName;
  } catch (err) {
    console.error('Failed to load enhanced profile, fallback to none:', err);
    await engine.setEnhancedProfile('none');
    slot.profile = 'none';
  }
}

// Hand the engine a buffer that it may scribble on and that the CALLER then owns.
//
// Contract: the Image16 returned by a conversion — the `__image16` attached to the
// result — is never referenced by the cache again. An old version kept it as
// `slot.inputBuffer` and overwrote it on the next conversion, so every ImageData the
// adapter had ever returned for a slot aliased a single plane: undo snapshots, the
// dust-removal clean source, `state.processedImageData` and the gray-point sampler all
// silently mutated to whatever the newest render produced, and the conversion worker's
// transfer of `result.__image16.data.buffer` detached the cache out from under itself.
// Interactive conversions now write their output into a fresh buffer in the first
// curve pass (Engine.applyTail) and transient ones use their own work plane; this
// copy of the pristine plane serves the analysis sample.
//
// `pristineBuffer` caches the part that is actually expensive — the film-base
// per-pixel gain pass — and is rebuilt only when the source buffer or the gains
// change. With no film-base compensation there is nothing to precompute, so the cache
// is dropped and the copy comes straight from the source.
function _takeWorkBuffer(slot, image16, filmBaseCompensation) {
  return cloneImage16(_pristineFor(slot, image16, filmBaseCompensation));
}

// The film-base-compensated (and flat-fielded) source for interactive requests,
// cached per slot while the source and the gains stay the same. Read-only: every
// consumer copies from it or reads it into a fresh buffer. Without compensation the
// source itself is the pristine state.
function _pristineFor(slot, image16, filmBaseCompensation) {
  if (!filmBaseCompensation) {
    slot.pristineBuffer = null;
    slot.lastSourceRef = null;
    slot.lastFilmBaseGains = null;
    return image16;
  }

  const len = image16.data.length;
  const sourceRef = image16.data;
  const sizeChanged = !slot.pristineBuffer || slot.pristineBuffer.length !== len;
  const sourceChanged = sourceRef !== slot.lastSourceRef;
  const gainsChanged = !filmBaseCompensationEqual(slot.lastFilmBaseGains, filmBaseCompensation);

  if (sizeChanged || sourceChanged || gainsChanged) {
    if (sizeChanged) slot.pristineBuffer = new Uint16Array(len);
    slot.pristineBuffer.set(sourceRef);
    _bumpPlanes(slot);
    _preprocessBuffer(slot.pristineBuffer, image16.width, image16.height, filmBaseCompensation);
    slot.lastSourceRef = sourceRef;
    slot.lastFilmBaseGains = {
      base: filmBaseCompensation.base ? { ...filmBaseCompensation.base } : null,
      options: filmBaseCompensation.options ? { ...filmBaseCompensation.options } : {},
      flatFieldKey: filmBaseCompensation.flatFieldKey || '',
    };
  }

  return { width: image16.width, height: image16.height, data: slot.pristineBuffer };
}

function _dropSlotPlanes(slot) {
  _bumpPlanes(slot);
  slot.live = null;
  slot.pristineBuffer = null;
  slot.lastSourceRef = null;
  slot.lastFilmBaseGains = null;
  slot.prepared = null;
  slot.exposed = null;
}

// forceFullProcess requests (settle, export, frame repair and batch-lane renders) and
// images over LARGE_IMAGE_PIXELS. A worker receives a fresh copy of the source with
// every such request, so a cached pristine plane was rebuilt on every call and never
// read again, while a retained batch lane held it (480 MB at 60 MP) between frames.
// Instead the one work plane is preprocessed in place and the slot keeps nothing.
// The same buffer length takes the same film-base path, so the pixels are identical.
function _transientWorkBuffer(slot, image16, owned, filmBaseCompensation, reuse = null) {
  _dropSlotPlanes(slot);
  let work = image16;
  if (!owned && reuse) {
    reuse.set(image16.data);
    work = { width: image16.width, height: image16.height, data: reuse };
  } else if (!owned) {
    work = cloneImage16(image16);
  }
  if (filmBaseCompensation) _preprocessBuffer(work.data, work.width, work.height, filmBaseCompensation);
  return work;
}

// A plane for a prepared level: the previous level's memory when the size matches
// (it is never handed out, so reusing it is safe), else a new one.
function _recycledPlane(previous, length) {
  return previous && previous.length === length ? previous : new Uint16Array(length);
}

// `options.workBuffer16` is a plane the caller hands back for the output: the preview
// worker's own previous result, which nothing else references (#233). Every path
// writes it in full before returning it, so the output is identical to a fresh
// allocation. It is refused when its size differs or it shares memory with the source,
// the analysis sample or a plane the slot keeps.
function _reusableOutput(slot, reuse, length, input16, reference) {
  if (!(reuse instanceof Uint16Array) || reuse.length !== length) return null;
  const dataOf = (plane) => (plane instanceof Uint16Array ? plane : plane?.data) || null;
  const kept = [input16.data, reference?.data, slot.pristineBuffer, dataOf(slot.prepared?.plane), slot.prepared?.alpha,
    dataOf(slot.exposed?.plane), slot.referencePixels?.pristineBuffer];
  return kept.some((data) => data && data.buffer === reuse.buffer) ? null : reuse;
}

/**
 * The parameters the analysis of a conversion runs with. A sample (`reference`) is all picture:
 * one, or the `settings.analysisPictures` of a strip, one under another
 * (analysis/analysisRegion.js). The print measures each of those by itself; the other models
 * read them all as one, up to their edges.
 */
export function analysisParamsFor(params, reference, settings) {
  if (!reference) return params;
  const pictures = settings?.analysisPictures > 1 ? settings.analysisPictures : 1;
  return { ...params, analysisRegion: null, excludeTransparent: true, pictures, ...(pictures > 1 && !usesPrintModel(params) ? { borderBuffer: 0 } : {}) };
}

// Everything the histogram analysis depends on. analyzeImage() reads borderBuffer (the
// analysis crop), colorModel (the black/white clip thresholds) and imageType, plus the
// prepared pixels — which depend on the source buffer, the film-base gains, the
// pre-tone saturation and, in B&W, the channel mix; the print of a B&W negative reads its
// film base beside them. Every other parameter only reshapes
// the LUTs and can go through the cheap reprocess() path.
function _analysisStateFor(params, filmBaseCompensation, sourceRef, mode, reference = null) {
  return {
    sourceId: _bufferId(sourceRef),
    referenceSize: reference ? `${reference.width}x${reference.height}` : null,
    pictures: params.pictures || 1,
    borderBuffer: params.borderBuffer,
    analysisRegionKey: JSON.stringify(params.analysisRegion || null),
    colorModel: params.colorModel,
    imageType: params.imageType,
    positiveMode: params.positiveMode,
    slide: params.slide,
    preSaturation: params.preSaturation,
    bwMix: monochromeConversion(mode, params) ? params.bwMix : null,
    greyBase: params.printGrey ? params.printBase : null,
    analysisOverrideKey: params.analysisOverride ? JSON.stringify(params.analysisOverride) : '',
    positiveOverrideKey: params.positiveAnalysisOverride ? JSON.stringify(params.positiveAnalysisOverride) : '',
    filmBaseKey: filmBaseKeyOf(filmBaseCompensation),
  };
}

function _analysisChanged(previous, next) {
  if (!previous) return true;
  return previous.sourceId !== next.sourceId
    || previous.referenceSize !== next.referenceSize
    || previous.pictures !== next.pictures
    || previous.borderBuffer !== next.borderBuffer
    || previous.analysisRegionKey !== next.analysisRegionKey
    || previous.colorModel !== next.colorModel
    || previous.imageType !== next.imageType
    || previous.positiveMode !== next.positiveMode
    || previous.slide !== next.slide
    || previous.preSaturation !== next.preSaturation
    || previous.bwMix !== next.bwMix
    || previous.greyBase !== next.greyBase
    || previous.analysisOverrideKey !== next.analysisOverrideKey
    || previous.positiveOverrideKey !== next.positiveOverrideKey
    || previous.filmBaseKey !== next.filmBaseKey;
}

// Determine whether we need full process() (histogram re-analysis) or can use
// reprocess(). Re-analysing on every slider tick would throw away the whole point of
// the split, but skipping it whenever channelData merely exists meant Border Buffer,
// Colour Model and a freshly sampled film base changed the pixels while the LUTs stayed
// pinned to the previous frame's black/white points — the preview then disagreed with
// the full-resolution render that followed.
function _needsFullProcess(slot, options, analysisState) {
  if (!slot.engine || !slot.engine.channelData) return true;
  if (options && options.forceFullProcess) return true;
  return _analysisChanged(slot.analysis, analysisState);
}

// The pre-exposure key: every input of the prepared prefix. The analysis state covers
// the parameters, the film base / flat field and the analysed buffer (the reference
// sample when there is one), so the input's own identity, the mode, the derived
// positive analysis and the plane's representation are added.
function _preparedKey(analysisState, input16, mode, engine, kind) {
  return JSON.stringify([analysisState, _bufferId(input16.data), mode, engine.positiveAnalysis || null, kind]);
}

function _toResult(processed16) {
  const result = toImageData8(processed16);
  result.__image16 = processed16;
  return result;
}

// Interactive RGBA path (colour, positive, and B&W when the grey table is unavailable).
//
// The prefix — B&W mix → pre-saturation → positive gain/WB → dodge-and-burn stops —
// depends on nothing a Brightness, Contrast, Temperature, Saturation or Paper tick
// changes, so it is kept per slot as up to two levels over the pristine plane: the
// pre-exposure level (a plane of its own only when one of its stages is active) and
// the post-exposure level (only while stops exist). A tick that changes neither key
// reads the cached level straight into the fresh output buffer (Engine.applyTail).
// The post-exposure level after the stops map changed in place (#254 D1, the
// map's `change`): pixels inside the changed box are copied from the
// pre-exposure level and exposed again, the rest are already right. False when
// the level is not the one the change started from (it is then rebuilt).
function _followExposureChange(slot, preparedKey, kind, pre, stops, change) {
  const exposed = slot.exposed;
  if (!change || !exposed || exposed.key !== `${preparedKey}|${change.fromKey}`) return false;
  if (change.rect) {
    const { x, y, width, height } = change.rect;
    if (kind === 'grey') {
      if (exposed.plane.length !== pre.grey.length) return false;
      const frameWidth = exposed.plane.length / slot.height;
      for (let row = y; row < y + height; row++) {
        const from = row * frameWidth + x;
        exposed.plane.set(pre.grey.subarray(from, from + width), from);
      }
      applyExposureStopsToGreyRect(exposed.plane, frameWidth, stops, change.rect);
    } else {
      if (exposed.plane.data.length !== pre.data.length) return false;
      for (let row = y; row < y + height; row++) {
        const from = (row * pre.width + x) * 4;
        exposed.plane.data.set(pre.data.subarray(from, from + width * 4), from);
      }
      applyExposureStopsToImage16Rect(exposed.plane, stops, change.rect);
    }
  }
  exposed.key = `${preparedKey}|${slot.exposureMap.key}`;
  _stats.exposedUpdates++;
  return true;
}

// Device measurements are transient. Only the engine doing this analysis
// sees them. Recipe keys and the slot cache always describe the actual inputs.
// A non-identity pre-saturation runs inside Engine.analyze, so leave those
// pixels to its CPU path. The worker serializes requests around every await.
function requestAxis(backend, image, params, mode) {
  if (!backend || mode !== 'color' || params.preSaturation !== 100 || params.analysisOverride) return null;
  const job = backend.request(image, params);
  return job?.then(hist => hist ? { ...params, analysisOverride: finishAnalysis(hist, params) } : params);
}

function requestCachedAxis(ctx, backend) {
  if (!backend || !ctx.needsFullProcess || ctx.reference || ctx.mode !== 'color' ||
      ctx.params.colorModel !== 'neutral-axis' || ctx.params.preSaturation !== 100 || ctx.params.analysisOverride) return null;
  const base = _pristineFor(ctx.slot, ctx.input16, ctx.filmBaseCompensation);
  return requestAxis(backend, base, ctx.params, ctx.mode);
}

function _prepareRgba(ctx) {
  const { slot, engine, params, mode, input16, filmBaseCompensation, reference, needsFullProcess, analysisState } = ctx;
  const base = _pristineFor(slot, input16, filmBaseCompensation);
  const len = base.data.length;
  const copyOfBase = (recycled) => {
    const plane = { width: base.width, height: base.height, data: _recycledPlane(recycled, len) };
    plane.data.set(base.data);
    if (monochromeConversion(mode, params)) toGrayscaleInPlace(plane, params.bwMix);
    return plane;
  };
  const preSaturationActive = (params.preSaturation ?? 100) !== 100;

  let pre;
  let key;
  if (!reference && needsFullProcess) {
    // The analysis changed: build the level in process() order. analyze() applies the
    // pre-saturation in place and derives the statistics and the positive analysis.
    const recycled = slot.prepared?.plane?.data || null;
    slot.prepared = null;
    _bumpPlanes(slot);
    slot.exposed = null;
    pre = monochromeConversion(mode, params) || preSaturationActive ? copyOfBase(recycled) : base;
    engine.analyze(pre, ctx.measuredParams ?? params);
    if (!engine.positiveAnalysisIsIdentity()) {
      // The GPU preview's `analyze` (#239) stops at the analysis: the frame that
      // follows builds this level itself, as it does for a new source.
      if (ctx.analysisOnly) return null;
      if (pre === base) pre = copyOfBase(recycled);
      engine._applyPositiveAnalysis(pre);
    }
    key = _preparedKey(analysisState, input16, mode, engine, 'rgba');
    slot.prepared = { key, kind: 'rgba', plane: pre === base ? null : pre, alpha: null };
    _stats.preparedBuilds++;
    _bumpPlanes(slot);
  } else {
    key = _preparedKey(analysisState, input16, mode, engine, 'rgba');
    if (slot.prepared && slot.prepared.key === key) {
      pre = slot.prepared.plane || base;
    } else {
      // Analysed from the reference sample, or a new source / mode with the same
      // analysis: the stages as reprocess() runs them (pre-saturation is applied here
      // because no analyze() ran on this buffer).
      const recycled = slot.prepared?.plane?.data || null;
      slot.prepared = null;
      _bumpPlanes(slot);
      slot.exposed = null;
      pre = base;
      if (monochromeConversion(mode, params) || preSaturationActive || !engine.positiveAnalysisIsIdentity()) {
        pre = copyOfBase(recycled);
        engine._applyPreSaturation(pre, params);
        engine._applyPositiveAnalysis(pre);
      }
      slot.prepared = { key, kind: 'rgba', plane: pre === base ? null : pre, alpha: null };
      _stats.preparedBuilds++;
      _bumpPlanes(slot);
    }
  }

  ctx.preLevel = pre;
  ctx.preparedKey = key;
  const stops = params.localExposureStops;
  if (!params.drc && !(stops && stops.length === len / 4)) {
    slot.exposed = null;
    return pre;
  }
  const exposedKey = `${key}|${_exposureKeyOf(slot)}`;
  if (slot.exposed && slot.exposed.key === exposedKey) return slot.exposed.plane;
  // A stroke added or undone in place (#254 D1): the level changes inside its box only.
  if (_followExposureChange(slot, key, 'rgba', pre, stops, slot.exposureChange)) return slot.exposed.plane;
  // A stroke edit rebuilds only this level, from the pre-exposure level.
  const recycled = slot.exposed?.plane?.data || null;
  slot.exposed = null;
  const post = { width: pre.width, height: pre.height, data: _recycledPlane(recycled, len) };
  post.data.set(pre.data);
  engine._applyLocalExposure(post, params);
  slot.exposed = { key: exposedKey, plane: post };
  _stats.exposedBuilds++;
  return post;
}

// Interactive B&W path: the same two levels as single-channel grey planes (2 B/px),
// the mix and the pre-saturation ramp baked in, and the output written through one
// grey → RGB table.
function _prepareGrey(ctx) {
  const { slot, engine, params, mode, input16, filmBaseCompensation, reference, needsFullProcess, analysisState } = ctx;
  const base = _pristineFor(slot, input16, filmBaseCompensation);
  const n = base.width * base.height;
  const weights = bwMixWeights[params.bwMix] || bwMixWeights.standard;
  const build = () => {
    const recycled = slot.prepared?.kind === 'grey' ? slot.prepared.plane : null;
    slot.prepared = null;
    _bumpPlanes(slot);
    slot.exposed = null;
    const grey = mixToGrey(base.data, weights, engine.preSaturationRamp(params), _recycledPlane(recycled, n));
    // Alpha passes through every stage untouched: keep a flag, or the plane it lives in.
    return { grey, alpha: allOpaque(base.data) ? null : base.data };
  };

  let level;
  let key;
  if (!reference && needsFullProcess) {
    level = build();
    engine.analyzeGrey(() => analyzeGreyImage(level.grey, base.width, base.height, params, level.alpha), params);
    key = _preparedKey(analysisState, input16, mode, engine, 'grey');
    slot.prepared = { key, kind: 'grey', plane: level.grey, alpha: level.alpha };
    _stats.preparedBuilds++;
    _bumpPlanes(slot);
  } else {
    key = _preparedKey(analysisState, input16, mode, engine, 'grey');
    if (slot.prepared && slot.prepared.key === key) {
      level = { grey: slot.prepared.plane, alpha: slot.prepared.alpha };
    } else {
      level = build();
      slot.prepared = { key, kind: 'grey', plane: level.grey, alpha: level.alpha };
      _stats.preparedBuilds++;
      _bumpPlanes(slot);
    }
  }

  ctx.preLevel = level;
  ctx.preparedKey = key;
  const stops = params.localExposureStops;
  if (!(stops && stops.length === n)) {
    slot.exposed = null;
    return level;
  }
  const exposedKey = `${key}|${_exposureKeyOf(slot)}`;
  if (slot.exposed && slot.exposed.key === exposedKey) return { grey: slot.exposed.plane, alpha: level.alpha };
  if (_followExposureChange(slot, key, 'grey', level, stops, slot.exposureChange)) return { grey: slot.exposed.plane, alpha: level.alpha };
  const recycled = slot.exposed?.plane || null;
  slot.exposed = null;
  const post = _recycledPlane(recycled, n);
  post.set(level.grey);
  applyExposureStopsToGrey(post, stops);
  slot.exposed = { key: exposedKey, plane: post };
  _stats.exposedBuilds++;
  return { grey: post, alpha: level.alpha };
}

function _greyResult(width, height, write, reuse = null) {
  const out16 = reuse || new Uint16Array(width * height * 4);
  const out8 = new Uint8ClampedArray(width * height * 4);
  write(out16, out8);
  const result = new ImageData(out8, width, height);
  result.__image16 = { width, height, data: out16 };
  return result;
}

// forceFullProcess B&W: no plane is kept. The source is read by one fused pass (mix →
// pre-saturation → stops → table). Without a reference sample the analysis comes
// first, from the same mix computed on the fly over the analysis crop: at 12 MP that
// measured as fast as a transient grey plane (81–89 vs 76–104 ms) without its 2 B/px.
function _transientGrey(ctx) {
  const { slot, engine, params, input16, owned, filmBaseCompensation, reference, needsFullProcess, analysisPreview, reuse } = ctx;
  // A flat field needs its own plane; the promoted 8-bit plane is ours already. Both
  // then take the output in place, so the peak matches the in-place RGBA path.
  _dropSlotPlanes(slot);
  const base = filmBaseCompensation ? _transientWorkBuffer(slot, input16, owned, filmBaseCompensation, reuse) : input16;
  const writable = Boolean(filmBaseCompensation) || owned;
  const n = base.width * base.height;
  const weights = bwMixWeights[params.bwMix] || bwMixWeights.standard;
  const preSatRamp = engine.preSaturationRamp(params);
  const stops = exposureStopsCover(params.localExposureStops, base.width, base.height) ? params.localExposureStops : null;
  if (!reference && needsFullProcess) {
    engine.analyzeGrey(() => {
      const bounds = analysisPixelBounds(base.width, base.height, params.analysisRegion, (params.borderBuffer ?? 10) / 100);
      return greyChannelLevels(readGreySource(base.data, base.width, bounds, weights, preSatRamp, params), params);
    }, params);
  }
  const table = analysisPreview ? engine.buildCurrentGreyTable(params) : engine.buildGreyTable(params);
  // Without stops the pre-saturation ramp composes into the table.
  const packed = packGreyTable(table, stops ? null : preSatRamp);
  const out16 = writable ? base.data : reuse || new Uint16Array(base.data.length);
  const out8 = new Uint8ClampedArray(base.data.length);
  convertGreyFromSource(base.data, weights, stops ? preSatRamp : null, stops, packed, out16, out8, undefined, base.width);
  const result = new ImageData(out8, base.width, base.height);
  result.__image16 = { width: base.width, height: base.height, data: out16 };
  return result;
}

// The analysis sample a request carries, when it is a usable Image16.
function _validReference(candidate) {
  return candidate?.data instanceof Uint16Array
    && candidate.data.length === candidate.width * candidate.height * 4 ? candidate : null;
}

async function runSilverCore(imageData, settings, mode, options) {
  const slot = _slotFor(options);
  const params = await buildSilverCoreParams(mode, settings);
  // A detail region (#248) is converted with its base's analysis, taken as it
  // is (the override normalisation would round what the base computed).
  const shared = options?.sharedAnalysis;
  if (shared) {
    params.analysisOverride = shared.channelData.map((channel) => ({ ...channel }));
    params.positiveAnalysisOverride = shared.positiveAnalysis
      ? { gain: shared.positiveAnalysis.gain, wb: [...shared.positiveAnalysis.wb] } : null;
  }

  // Promote whatever the caller hands us into Image16. Loaders attach __image16
  // directly so the upcast is zero-copy in the common case.
  const sourceShape = imageData.__image16?.data instanceof Uint16Array ? imageData.__image16 : imageData;
  const engine = _getOrCreateEngine(slot, sourceShape.width, sourceShape.height);
  // Interactive requests keep the pristine and prepared planes in every slot; the
  // others keep none (see _transientWorkBuffer).
  const transient = Boolean(options?.forceFullProcess)
    || sourceShape.width * sourceShape.height > _largeImagePixels;
  const { image: input16, owned: promoted } = toImage16ForSlot(slot, imageData, transient);
  // `ownedSource` (#250): the caller gave the source up (a batch frame's geometry
  // output, transferred to the conversion worker and never read again), so the
  // transient path uses it as the work plane and writes the result into it: the
  // film base / flat field pass runs in place, the same values as a copy because
  // such requests always re-analyse (forceFullProcess). Only honoured for a
  // genuine 16-bit plane; a promoted 8-bit plane is ours already.
  const owned = promoted || (transient && Boolean(options?.ownedSource) && Boolean(options?.forceFullProcess));

  // Profile loading (skip if unchanged)
  const profileName = params.enhancedProfile;
  await _ensureProfile(slot, engine, profileName);
  if (slot.profile === 'none' && profileName !== 'none') {
    params.enhancedProfile = 'none';
    params.profileStrength = 0;
  }

  const region = options?.region || null;
  const baseCompensation = filmBaseCompensationFor(settings, mode);
  const filmBaseCompensation = region && baseCompensation ? { ...baseCompensation, region } : baseCompensation;

  const reference = _validReference(options?.analysisImageData);
  const analysisParams = analysisParamsFor(params, reference, settings);
  const analysisState = _analysisStateFor(analysisParams, filmBaseCompensation, reference ? reference.data : input16.data, mode, reference);
  const needsFullProcess = _needsFullProcess(slot, options, analysisState);

  // Dodge and burn: rasterise the strokes for this buffer's size. The engine
  // applies them after the analysis and before the curves; the analysis
  // sample (reference) is never dodged, like the base exposure in a darkroom.
  params.localExposureStops = localExposureStopsForSlot(slot, settings, input16.width, input16.height, region, transient);
  const drcActive = _planDrc(slot, settings, mode, input16, params, region);

  // B&W: every stage after the mix depends on the grey value alone, so unless a
  // spatial stage is active the output comes from one grey plane and a grey → RGB table.
  // With the compression a B&W frame takes the RGBA path: the exposure stage
  // is the compression's, on the mixed grey plane.
  const greyPath = mode === 'bw' && !drcActive && engine.greyTableAvailable(params);

  // 解析用の撮影窓は出力範囲とは独立。プレビュー・書き出しとも同じ標本で LUT を作る。
  // The sample keeps the RGBA path in every mode.
  let analysisPreview = null;
  const needsAnalysisPreview = options?.includeAnalysisPreview !== false;
  if (reference && (needsFullProcess || needsAnalysisPreview)) {
    const sample = transient
      ? _transientWorkBuffer({}, reference, false, filmBaseCompensation)
      : _takeWorkBuffer(slot.referencePixels, reference, filmBaseCompensation);
    if (monochromeConversion(mode, params)) toGrayscaleInPlace(sample, params.bwMix);
    const measurement = needsFullProcess && requestAxis(options?.axisAccelerator, sample, analysisParams, mode);
    const effective = measurement ? await measurement : analysisParams;
    if (needsAnalysisPreview) {
      analysisPreview = toImageData8(needsFullProcess
        ? engine.process(sample, effective)
        : engine.reprocess(sample, analysisParams));
    } else if (needsFullProcess) {
      engine.analyze(sample, effective);
    }
  }

  const ctx = { slot, engine, params, mode, input16, owned, filmBaseCompensation, reference, needsFullProcess, analysisState, analysisPreview };
  const planeLength = input16.width * input16.height * 4;
  let result;
  if (transient && greyPath) {
    // The transient paths drop the slot's planes first: only the source and the sample can alias.
    result = _transientGrey({ ...ctx, reuse: _reusableOutput({}, options?.workBuffer16, planeLength, input16, reference) });
  } else if (transient) {
    // B&W: mix down to a neutral negative BEFORE the engine runs. Doing it afterwards
    // (the old toGrayscaleInPlace on the result) discarded the shadow/highlight/mid
    // toning every one of the 18 B&W presets is built around, so sepia, selenium,
    // cyanotype and the rest all rendered identically neutral. Mixing on the way in also
    // puts the channel-filter presets ('red', 'orange', ...) before the histogram
    // analysis and the per-channel curves, where a taking filter belongs.
    const input = _transientWorkBuffer(slot, input16, owned, filmBaseCompensation,
      _reusableOutput({}, options?.workBuffer16, planeLength, input16, reference));
    if (monochromeConversion(mode, params)) toGrayscaleInPlace(input, params.bwMix);
    // Hand the caller an ImageData (the contract the rest of the app still uses) but
    // leave the 16-bit handle attached so downstream stages (histogram, export) can
    // read the full-precision result without re-deriving from 8-bit. The attached plane
    // belongs to the caller: nothing here writes to it again.
    const measurement = !reference && needsFullProcess && requestAxis(options?.axisAccelerator, input, params, mode);
    result = _toResult(analysisPreview
      ? engine.applyCurrentCurves(input, params)
      : !reference && needsFullProcess
      ? engine.process(input, measurement ? await measurement : params)
      : engine.reprocess(input, params));
  } else if (greyPath) {
    const level = _prepareGrey(ctx);
    const table = packGreyTable(analysisPreview ? engine.buildCurrentGreyTable(params) : engine.buildGreyTable(params));
    ctx.greyTable = table;
    result = _greyResult(input16.width, input16.height, (out16, out8) => writeGreyOutput(level.grey, level.alpha, table, out16, out8),
      _reusableOutput(slot, options?.workBuffer16, planeLength, input16, reference));
  } else {
    const measurement = requestCachedAxis(ctx, options?.axisAccelerator);
    if (measurement) ctx.measuredParams = await measurement;
    const src = _prepareRgba(ctx);
    // The first tail pass reads the cached level and writes the caller's buffer.
    const reuse = _reusableOutput(slot, options?.workBuffer16, src.data.length, input16, reference);
    const dst = { width: src.width, height: src.height, data: reuse || new Uint16Array(src.data.length) };
    result = _toResult(analysisPreview ? engine.applyCurrentTail(src, dst, params) : engine.applyTail(src, dst, params));
  }

  // What a live dodge-and-burn rectangle over this frame needs (#254 C): the
  // pre-exposure level, the tables and settings the tail ran with, and the
  // working geometry of the strokes. References only: the planes are the slot's.
  slot.live = !transient && !region && !drcActive && ctx.preLevel && settings?.localExposureGeometry ? {
    seq: ++_liveSeq,
    epoch: slot.planeEpoch,
    kind: greyPath ? 'grey' : 'rgba',
    width: input16.width,
    height: input16.height,
    preparedKey: ctx.preparedKey,
    pre: ctx.preLevel,
    greyTable: ctx.greyTable || null,
    engine,
    luts: engine.lastLuts,
    settings: engine.lastSettings,
    enhancedLut: engine.enhancedLut,
    params,
    geometry: { ...settings.localExposureGeometry, width: input16.width, height: input16.height },
  } : null;
  if (slot.live) result.__liveFrame = slot.live.seq;
  // The analysis the frame was converted with, when the caller asks (#254
  // follow-up): a region of the frame converted with it as `sharedAnalysis`
  // (and the frame's strokes placed by `region`) has exactly the frame's pixels.
  if (options?.returnAnalysis && engine.channelData) {
    result.__analysis = {
      channelData: engine.channelData.map((channel) => ({ ...channel })),
      positiveAnalysis: engine.positiveAnalysis ? { gain: engine.positiveAnalysis.gain, wb: [...engine.positiveAnalysis.wb] } : null,
    };
  }

  if (needsFullProcess) slot.analysis = analysisState;
  if (analysisPreview) result.__analysisPreview = analysisPreview;
  // Which implementation exposed the frame (the smoke and the benchmark read it).
  if (params.drcPath) result.__drcPath = params.drcPath;
  // The dynamic range hint: what the compression would bring back
  // from near black and white, measured with this conversion's curves.
  if (options?.drcEstimate && !region && engine.lastLuts?.r?.length === 65536) {
    // Inside the picture (the crop, or the detected frame of an uncropped
    // scan): a holder or rebate around it is not clipped picture.
    const box = analysisPixelBounds(input16.width, input16.height, params.analysisRegion, (params.borderBuffer ?? 10) / 100);
    result.__drcEstimate = estimateDrcEffect(input16, engine.lastLuts, mode !== 'positive',
      { bounds: { x0: box.left, y0: box.top, x1: box.left + box.width, y1: box.top + box.height }, picture: drcPictureOf(params), candidates: options.drcEstimate === 'candidates' });
  }
  // 参照の種類・寸法・画素バッファ・解析設定をキーにし、通常画像と混同しない。
  if (!reference || transient) slot.referencePixels = {};
  return result;
}

// Runs the histogram analysis exactly as a conversion would (film-base
// compensation, B&W mix, pre-tone saturation, analysis crop) without building
// curves or touching the engine cache. Roll analysis calls this per frame and
// aggregates the channelData across the roll. `analysisOverride` in the settings
// is ignored here on purpose: the point is to measure this frame. Of a strip the
// sample of its pictures is measured (`settings.analysisPictures`, analysisParamsFor).
export async function analyzeSilverCoreFrame(imageData, settings = {}, mode = 'color', roll = null) {
  const own = await buildSilverCoreParams(mode, { ...settings, analysisOverride: null });
  const params = settings.analysisPictures > 1 ? analysisParamsFor(own, imageData, settings) : own;
  const input = cloneImage16(toImage16(imageData));
  const print = printCompensationOf(settings, mode);
  const options = print?.options ?? {
    method: settings.filmBaseCompensation || settings.filmBaseMethod || 'density',
    strength: settings.filmBaseStrength ?? 1,
    layerCurves: layerCurvesOf(settings, mode),
  };
  const base = print?.base ?? (mode === 'color' && settings?.filmBase ? settings.filmBase : null);
  _preprocessBuffer(input.data, input.width, input.height, {
    base, options, flatField: settings.flatField || null, flatFieldGeometry: settings.flatFieldGeometry || null,
  });
  // Share this preprocessed plane with the roll pass. Dye layer histograms
  // precede saturation, whereas the neutral axis must see the render input.
  // The print model has taken the dyes apart already.
  if (roll?.collectLayers) roll.layers = base && !print ? measureLayers(input, params, settings, options) : null;
  if (monochromeConversion(mode, params)) toGrayscaleInPlace(input, params.bwMix);
  if (params.preSaturation !== 100) adjustSaturation(input, params.preSaturation);
  // Roll samples belong exclusively to this call. There is no shared engine
  // or slot to invalidate while reading back their statistics.
  const job = mode === 'color' && axisAccelerator.request(input, params);
  const histograms = job && await job;
  return histograms ? finishAnalysis(histograms, params, roll) : analyzeImage(input, params, roll);
}

export async function measureSilverCoreLayers(imageData, settings = {}, mode = 'color') {
  if (mode !== 'color' || !settings?.filmBase) return null;
  const roll = { collectLayers: true };
  await analyzeSilverCoreFrame(imageData, { ...settings, layerCurves: null }, mode, roll);
  return roll.layers;
}

function measureLayers(input, params, settings, options) {
  // Film only: what is brighter than the base is bare light (a perforation,
  // the gap beside a strip) and says nothing about the layers.
  const levels = compensatedFilmBaseLevels(settings.filmBase, options);
  const margin = Math.pow(10, LAYER_BASE_MARGIN);
  const histograms = accumulateLayerHistograms(input, analysisBoundsFor(input.width, input.height, params),
    createLayerHistograms(), { skipTransparent: Boolean(params.excludeTransparent), ceiling: levels && levels.map((level) => level * margin) });
  return histograms.total > 0 ? histograms : null;
}

/**
 * Drop the planes a slot keeps between conversions (#250): the film-base
 * pristine buffer, the source and reference it was built from, the analysis
 * inputs, the 8-bit promotion and the dodge-and-burn map. The engine and its
 * loaded profile stay, so the next frame of a batch does not rebuild them. A
 * batch lane calls this after each frame, so it holds no source or pristine
 * plane between frames.
 * @param {'full'|'preview'|'scratch'} [which]
 */
export function releaseSlotBuffers(which = 'full') {
  const slot = _cache[which];
  if (!slot) return;
  slot.pristineBuffer = null;
  slot.lastSourceRef = null;
  slot.lastFilmBaseGains = null;
  slot.analysis = null;
  slot.referencePixels = {};
  slot.promotedSource = null;
  slot.exposureMap = null;
  slot.exposureChange = null;
  slot.drc = null;
  slot.drcExposure = null;
  slot.prepared = null;
  slot.exposed = null;
  slot.live = null;
  _bumpPlanes(slot);
}

/** Test hook: the retained fields of a slot. */
export function inspectSlotBuffers(which = 'full') {
  const slot = _cache[which];
  return slot ? {
    engine: slot.engine,
    profile: slot.profile,
    pristineBuffer: slot.pristineBuffer,
    lastSourceRef: slot.lastSourceRef,
    analysis: slot.analysis,
    referencePixels: slot.referencePixels,
    promotedSource: slot.promotedSource,
    exposureMap: slot.exposureMap,
    prepared: slot.prepared,
    exposed: slot.exposed,
  } : null;
}

// ---- GPU preview inputs (#239) ----
//
// The interactive GPU preview runs the per-tick stages (B&W mix → pre-saturation →
// positive gain/WB → stops → curves → HSL → 3D profile → saturation → paper) as one
// shader on the display-size negative, while the settle frame and every export stay
// on runSilverCore. These three functions give main what the shader needs from the
// same slot and cache the following exact frame uses, so preparing and analysing
// here leave that frame's pixels unchanged (it then reuses the pristine plane and the
// analysis, as the next tick of a drag does).

// Identity of the plane a preview shader starts from, apart from the source itself:
// the film base and flat field the pristine plane is compensated with.
export function silverCorePreparedKey(settings = {}, mode = 'color') {
  return `${mode}|${filmBaseKeyOf(filmBaseCompensationFor(settings, mode))}`;
}

// The analysis state a conversion of these parameters is analysed under, as a string:
// equal keys mean the worker's analysis (channelData, autoColor, positiveAnalysis)
// is the same. `source` stands for the converted pixels by identity (main passes its
// display preview object; the worker compares its own buffers).
export function silverCoreAnalysisKey(mode, params, settings, source, analysisImageData = null) {
  const reference = _validReference(analysisImageData);
  const analysisParams = analysisParamsFor(params, reference, settings);
  return JSON.stringify(_analysisStateFor(analysisParams, filmBaseCompensationFor(settings, mode),
    reference ? reference.data : source, mode, reference));
}

// Point samples at the positions downsampleImageDataForMaxPixels takes (every
// `step`-th pixel and row from 0), of an RGBA16 plane and its stops.
function _pointSample(plane, stops, maxPixels) {
  const { width, height, data } = plane;
  const total = width * height;
  const step = total <= maxPixels ? 1 : Math.ceil(Math.sqrt(total / maxPixels));
  const outW = step === 1 ? width : Math.max(1, Math.floor(width / step));
  const outH = step === 1 ? height : Math.max(1, Math.floor(height / step));
  const out = new Uint16Array(outW * outH * 4);
  const outStops = stops ? new Float32Array(outW * outH) : null;
  for (let y = 0; y < outH; y++) {
    const srcY = Math.min(height - 1, y * step);
    for (let x = 0; x < outW; x++) {
      const srcX = Math.min(width - 1, x * step);
      const p = srcY * width + srcX;
      const o = y * outW + x;
      out.set(data.subarray(p * 4, p * 4 + 4), o * 4);
      if (outStops) outStops[o] = stops[p];
    }
  }
  return { width: outW, height: outH, data: out, stops: outStops };
}

function _previewSlot(imageData, options) {
  const slot = _slotFor(options);
  const sourceShape = imageData.__image16?.data instanceof Uint16Array ? imageData.__image16 : imageData;
  if (options?.forceFullProcess || sourceShape.width * sourceShape.height > _largeImagePixels) {
    throw new Error('The GPU preview only takes interactive frames');
  }
  const engine = _getOrCreateEngine(slot, sourceShape.width, sourceShape.height);
  const { image: input16 } = toImage16ForSlot(slot, imageData, false);
  return { slot, engine, input16 };
}

/**
 * What the GPU preview uploads for a display-size frame: the prepared negative (a
 * copy of the film-base / flat-field compensated plane; null without compensation,
 * when the caller's own source is that plane), the dodge-and-burn stops (null when
 * every stop is 0) and point samples of both for the CPU histogram.
 */
export function prepareSilverCorePreview(imageData, settings = {}, mode = 'color', options = {}) {
  const { slot, input16 } = _previewSlot(imageData, options);
  const filmBaseCompensation = filmBaseCompensationFor(settings, mode);
  const base = _pristineFor(slot, input16, filmBaseCompensation);
  const stops = localExposureStopsForSlot(slot, settings, input16.width, input16.height);
  const activeStops = stops && hasExposureStops(stops) ? stops : null;
  return {
    width: input16.width,
    height: input16.height,
    pristine: filmBaseCompensation ? new Uint16Array(base.data) : null,
    stops: activeStops ? new Float32Array(activeStops) : null,
    histogram: _pointSample(base, activeStops, Number(options.histogramSamples) || 24_576),
  };
}

/**
 * The analysis a frame of these settings would use, run exactly as runSilverCore runs
 * it (on the analysis sample when there is one) and kept in the slot, so the frame
 * that follows skips it. Returns the ~200 bytes the GPU preview seeds its engine with.
 */
export async function analyzeSilverCorePreview(imageData, settings = {}, mode = 'color', options = {}) {
  const params = await buildSilverCoreParams(mode, settings);
  const { slot, engine, input16 } = _previewSlot(imageData, options);
  const filmBaseCompensation = filmBaseCompensationFor(settings, mode);
  const reference = _validReference(options?.analysisImageData);
  const analysisParams = analysisParamsFor(params, reference, settings);
  const analysisState = _analysisStateFor(analysisParams, filmBaseCompensation, reference ? reference.data : input16.data, mode, reference);
  const needsFullProcess = _needsFullProcess(slot, options, analysisState);
  if (needsFullProcess) {
    // The stops come after the analysis; the frame builds their level itself.
    params.localExposureStops = null;
    if (reference) {
      const sample = _takeWorkBuffer(slot.referencePixels, reference, filmBaseCompensation);
      if (monochromeConversion(mode, params)) toGrayscaleInPlace(sample, params.bwMix);
      const measurement = requestAxis(options.axisAccelerator, sample, analysisParams, mode);
      engine.analyze(sample, measurement ? await measurement : analysisParams);
    } else {
      const ctx = { slot, engine, params, mode, input16, owned: false, filmBaseCompensation, reference, needsFullProcess,
        analysisState, analysisPreview: null, analysisOnly: true };
      if (mode === 'bw' && engine.greyTableAvailable(params)) _prepareGrey(ctx);
      else {
        const measurement = requestCachedAxis(ctx, options.axisAccelerator);
        if (measurement) ctx.measuredParams = await measurement;
        _prepareRgba(ctx);
      }
    }
    slot.analysis = analysisState;
  }
  if (!reference) slot.referencePixels = {};
  return {
    channelData: engine.channelData.map((channel) => ({ ...channel })),
    autoColor: engine.autoColor ? { ...engine.autoColor } : null,
    positiveAnalysis: engine.positiveAnalysis
      ? { gain: engine.positiveAnalysis.gain, wb: [...engine.positiveAnalysis.wb] } : null,
  };
}

/**
 * The grey point of the print model: how the cyan, tint and temperature sliders
 * move so that the patch around `point` (0..1 across the frame) prints grey, or
 * null when the frame has no such model or the patch is black, white or empty.
 */
export async function neutralPrintFilters(imageData, settings = {}, mode = 'color', options = {}, point = null) {
  if (!point || !printCompensationOf(settings, mode)) return null;
  await analyzeSilverCorePreview(imageData, settings, mode, options);
  const { slot, engine, input16 } = _previewSlot(imageData, options);
  if (!engine.channelData?.[0]?.print) return null;
  const plane = _pristineFor(slot, input16, filmBaseCompensationFor(settings, mode));
  const params = await buildSilverCoreParams(mode, settings);
  const { width, height, data } = plane;
  const reach = Math.max(1, Math.round(Math.max(width, height) * 0.003));
  const x = Math.floor(point.x * width), y = Math.floor(point.y * height);
  const patch = [];
  for (let row = Math.max(0, y - reach); row <= Math.min(height - 1, y + reach); row++) {
    for (let column = Math.max(0, x - reach); column <= Math.min(width - 1, x + reach); column++) {
      const p = (row * width + column) * 4;
      if (data[p + 3] !== 0) patch.push([data[p], data[p + 1], data[p + 2]]);
    }
  }
  if (!patch.length) return null;
  const codes = [0, 1, 2].map((c) => patch.map((pixel) => pixel[c]).sort((a, b) => a - b)[patch.length >> 1]);
  const filters = neutralFilters(engine.channelData, engine.buildSettings(params), codes);
  return filters && { cyan: filters.cyan, tint: filters.tint, temperature: filters.temp };
}

// ---- Conversion bands (#256) ----
//
// The band pool (silverBands.js) runs the transient forceFullProcess path of
// runSilverCore on row bands of one frame in several workers. These give it
// the adapter's own rules, so the bands cannot drift from the whole-frame path.

/** The film-base / flat-field preprocessing of a conversion (filmBaseCompensationFor). */
export function silverCorePreprocessFor(settings = {}, mode = 'color') {
  return filmBaseCompensationFor(settings, mode);
}

/** Applies that preprocessing to a plane in place (the pristine plane's pass). */
export function preprocessSilverCorePlane(data, width, height, preprocess) {
  _preprocessBuffer(data, width, height, preprocess);
}

/** The analysis sample of a request when it is a usable Image16, else null. */
export function silverCoreAnalysisReference(candidate) {
  return _validReference(candidate);
}

/**
 * Loads `params.enhancedProfile` into `engine` as runSilverCore does, with the
 * same fallback: a profile that fails to load converts as 'none' at strength 0.
 */
export async function loadSilverCoreProfile(engine, params) {
  const slot = { profile: null };
  const profileName = params.enhancedProfile;
  await _ensureProfile(slot, engine, profileName);
  if (slot.profile === 'none' && profileName !== 'none') {
    params.enhancedProfile = 'none';
    params.profileStrength = 0;
  }
}

// ---- Live dodge and burn (#254 C) ----
//
// While a stroke is painted, the preview worker converts only the rectangle its
// new segments touched, over the frame the last interactive conversion of a slot
// produced: the stops there are the committed map plus the live stroke's coverage
// times its stops (the committed raster's own expression), and the rectangle runs
// the same exposure and tail arithmetic as the frame, so for the same points it
// is exactly the rectangle of the frame the stroke will have once stored.

/** The working geometry of the slot's live frame `frameSeq`, or null when stale. */
export function liveExposureGeometry(which, frameSeq) {
  const slot = _cache[which];
  const live = slot && slot.live;
  return live && live.seq === frameSeq && live.epoch === slot.planeEpoch ? live.geometry : null;
}

function _liveRectPixels(live, rect, rectStops) {
  const n = rect.width * rect.height;
  const W = live.width;
  if (live.kind === 'grey') {
    const { grey, alpha } = live.pre;
    const values = new Uint16Array(n);
    const alphaRect = alpha ? new Uint16Array(n * 4) : null;
    for (let y = 0; y < rect.height; y++) {
      const from = (rect.y + y) * W + rect.x;
      values.set(grey.subarray(from, from + rect.width), y * rect.width);
      if (alphaRect) alphaRect.set(alpha.subarray(from * 4, (from + rect.width) * 4), y * rect.width * 4);
    }
    for (let k = 0; k < n; k++) {
      const s = rectStops[k];
      if (s !== 0) values[k] = exposeGreyValue(values[k], s);
    }
    const out16 = new Uint16Array(n * 4);
    const out8 = new Uint8ClampedArray(n * 4);
    writeGreyOutput(values, alphaRect, live.greyTable, out16, out8);
    return out8;
  }
  const pre = live.pre;
  const data = new Uint16Array(n * 4);
  for (let y = 0; y < rect.height; y++) {
    const from = ((rect.y + y) * W + rect.x) * 4;
    data.set(pre.data.subarray(from, from + rect.width * 4), y * rect.width * 4);
  }
  const image = { width: rect.width, height: rect.height, data };
  exposeRgbaRun(data, 0, rectStops, 0, n);
  live.engine.applyLutsWith(image, live.luts, live.params, live.settings, live.enhancedLut);
  return toImageData8(image).data;
}

/**
 * Converts `rect` (frame pixels) of the slot's live frame `frameSeq` with the
 * committed strokes `committed` (sanitised settings.localExposure, or null) and
 * the stroke being painted (`store`, createLiveStrokeCoverage). A committed list
 * that has moved on since that frame (a stroke stored before its pen-up frame
 * ran) is brought into the slot's map first, in place when it extends it.
 * Returns { rect, rgba } (8-bit RGBA of the rectangle) and, with
 * `withCommitted`, `committedRgba`: the same rectangle without the live stroke.
 * { stale: true } when the slot no longer holds that frame's planes.
 */
export function renderLiveExposureRect(which, { frameSeq, committed = null, store, rect, withCommitted = false }) {
  const slot = _cache[which];
  const live = slot && slot.live;
  if (!live || live.seq !== frameSeq || live.epoch !== slot.planeEpoch) return { stale: true };
  let stops = null;
  if (committed?.strokes?.length) {
    const previous = slot.exposureMap && !slot.exposureMap.tiled ? slot.exposureMap : null;
    const { map, change } = updateExposureStopsMap(previous, committed, live.geometry, _stats.exposureMaps);
    slot.exposureMap = map;
    // The post-exposure level follows the map, or is rebuilt by the next frame.
    if (change && slot.prepared?.key === live.preparedKey) {
      _followExposureChange(slot, live.preparedKey, live.kind, live.pre, map.stops, change);
    }
    stops = map.stops;
  }
  const n = rect.width * rect.height;
  const coverage = liveStrokeCoverageRect(store, rect);
  const strokeStops = store.stroke.stops;
  const liveStops = new Float32Array(n);
  const committedStops = withCommitted ? new Float32Array(n) : null;
  for (let y = 0; y < rect.height; y++) {
    const row = (rect.y + y) * live.width + rect.x;
    for (let x = 0; x < rect.width; x++) {
      const k = y * rect.width + x;
      const base = stops ? stops[row + x] : 0;
      const c = coverage[k];
      liveStops[k] = c > 0 ? base + strokeStops * c : base;
      if (committedStops) committedStops[k] = base;
    }
  }
  _stats.liveRects++;
  return {
    rect,
    rgba: _liveRectPixels(live, rect, liveStops),
    committedRgba: committedStops ? _liveRectPixels(live, rect, committedStops) : null,
  };
}

export function invalidateSilverCoreCache() {
  for (const slot of [_cache.preview, _cache.full, _cache.scratch, _cache.roi]) {
    Object.assign(slot, _createSlot());
  }
}

export async function convertColorWithSilverCore(imageData, settings = {}, options = {}) {
  return runSilverCore(imageData, settings, 'color', options);
}

export async function convertBwWithSilverCore(imageData, settings = {}, options = {}) {
  return runSilverCore(imageData, settings, 'bw', options);
}

export async function convertPositiveWithSilverCore(imageData, settings = {}, options = {}) {
  return runSilverCore(imageData, settings, 'positive', options);
}
