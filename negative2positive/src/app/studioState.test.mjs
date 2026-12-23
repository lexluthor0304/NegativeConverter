// The recipe and state modules must also work without the Studio document.
import assert from 'node:assert/strict';
import { createStudioState } from './studioState.js';
import { createImportDefaults } from './importDefaults.js';
import { createSettingsValidation } from './settingsValidation.js';
import { DEFAULT_ADJUSTMENTS } from './defaultAdjustments.js';
import { pinRawColour, RAW_COLOUR_CAMERA } from '../codecs/rawColour.js';

const makeStudio = () => createStudioState({
  mobileRecovery: null, safeStorageGet: () => null, createSprocketEdgeSettings: options => options,
});
const { state } = makeStudio();
const { sanitizeSettings, buildCoreConversionSettings } = createSettingsValidation({ state });
const { createDefaultSettings, defaultSettingsInputs } = createImportDefaults({
  state, createPerfTrace: () => ({ end() {} }), getImageDataPixelCount: image => image.width * image.height,
  autoDetectFilmBase: () => ({ r: 200, g: 135, b: 92 }), startsColorCorrected: () => state.colorCorrectRoll,
  applyShotMetadata: () => {}, shotMetadataFor: () => null,
});
state.importFilmTypeAuto = false;
const plane = { width: 6, height: 5 };
const fresh = createDefaultSettings(plane);
assert.ok(Object.isFrozen(DEFAULT_ADJUSTMENTS));
for (const [key, value] of Object.entries(DEFAULT_ADJUSTMENTS)) {
  assert.ok(['number', 'string', 'boolean'].includes(typeof value), key);
  assert.equal(state[key], value, key);
  assert.equal(fresh[key], value, key);
}
assert.equal(fresh.coreColorModel, 'print');
assert.equal(buildCoreConversionSettings(fresh).colorModel, 'print');
assert.equal(fresh.expiredEnabled, false);
assert.notEqual(state.flatFields, makeStudio().state.flatFields);
state.curvePoints.r[0].x = 1;
assert.equal(makeStudio().state.curvePoints.r[0].x, 0);
fresh.curves.r[7] = 0;
assert.equal(createDefaultSettings(plane).curves.r[7], 7);

const raw = { name: 'colour-camera.dng', size: 4242 };
pinRawColour(raw, RAW_COLOUR_CAMERA);
state.coreBorderBuffer = 6;
state.coreColorModel = 'warm';
state.colorCorrectRoll = true;
const pinned = defaultSettingsInputs();
state.coreBorderBuffer = 13;
const camera = createDefaultSettings(plane, { file: raw }, pinned);
assert.equal(camera.coreSaturation, 100);
assert.equal(camera.filmBase.primaries, 'camera', 'the base is a colour in the camera\'s primaries');
assert.equal(createDefaultSettings(plane).filmBase.primaries, undefined);
assert.equal(camera.coreColorModel, 'print');
assert.equal(camera.coreBorderBuffer, 6);
assert.equal(camera.expiredEnabled, true);
assert.equal(createDefaultSettings(plane).coreBorderBuffer, 13);

// Standard and sampled or user gains survive. A copied automatic grey
// point must not colour a new Neutral Axis frame twice.
const stored = { ...camera, coreColorModel: 'standard', wbAutoConfidence: 'high', wbR: 1.21, wbB: .91 };
assert.equal(sanitizeSettings(stored).coreColorModel, 'standard');
assert.equal(sanitizeSettings(stored).wbR, 1.21);
const neutral = { ...stored, coreColorModel: 'neutral-axis' };
assert.equal(sanitizeSettings(neutral).wbR, 1);
assert.equal(sanitizeSettings(neutral).wbAutoConfidence, null);
assert.equal(sanitizeSettings({ ...neutral, wbUserOverride: true }).wbR, 1.21);
assert.equal(sanitizeSettings({ ...neutral, grayPointSampled: true }).wbR, 1.21);
assert.equal(sanitizeSettings({}, { fallbackSettings: {} }).coreColorModel, 'standard');
console.log('Fresh Studio settings, captured imports and old recipes passed');

// Simulate switching away mid-decode. The next photo is missing part or
// all of its EXIF. The lens profile remains a roll choice.
{
  const { state: copy } = makeStudio();
  copy.importFilmTypeAuto = false;
  const old = copy.lensCorrection.params;
  Object.assign(old, { focal: 45, focalSource: 'metadata', aperture: 4.5, apertureSource: 'metadata' });
  const defaults = createImportDefaults({
    state: copy, createPerfTrace: () => ({ end() {} }), getImageDataPixelCount: () => 30,
    autoDetectFilmBase: () => null, startsColorCorrected: () => false,
    shotMetadataFor: file => file.shot,
    applyShotMetadata(params, shot) {
      if (shot?.aperture) Object.assign(params, { aperture: shot.aperture, apertureSource: 'metadata' });
    },
  });
  const next = (shot = null) => defaults.createDefaultSettings(plane, { file: { name: 'b.dng', shot } }).lensCorrection;
  assert.deepEqual(next().params, fresh.lensCorrection.params);
  assert.equal(old.focal, 45);
  assert.equal(old.aperture, 4.5);
  copy.lensCorrection.selectedLens = { maker: 'Canon', model: 'EF 24-105', minFocal: 24, maxFocal: 105 };
  const partial = next({ aperture: 6.3 });
  assert.equal(partial.params.focal, 64.5);
  assert.equal(partial.params.focalSource, undefined);
  assert.equal(partial.params.aperture, 6.3);
  assert.equal(partial.params.apertureSource, 'metadata');
  Object.assign(old, { focal: 28, focalSource: 'user' });
  assert.equal(next().params.focal, 28);
  assert.equal(next().params.focalSource, 'user');
}
