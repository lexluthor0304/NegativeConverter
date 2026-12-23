import { sanitizeFilmEvidence } from '../analysis/filmTypeEvidence.js';
import { studioSource } from './controllerTestSource.mjs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { balancesItself } from './colorModel.js';
import { deepCopySanitizedSettings } from './settingsSnapshot.js';
import { normalizeAngleDegrees } from '../pipeline/imageGeometry.js';

// cloneSettings copies one photo's settings for a batch job, a thumbnail or a
// roll pass. It must not fill that photo's missing geometry from the photo on
// screen: a never-cropped frame used to be exported with the open frame's crop.
// The real main.js functions run here; only the unrelated sanitizers are stubs.
const source = studioSource('recipeValues', 'settingsValidation');
function functionSource(name) {
  const match = new RegExp(`^    (?:async )?function ${name}\\(`, 'm').exec(source);
  assert.ok(match, `${name} exists`);
  const end = source.indexOf('\n    }', match.index);
  return source.slice(match.index, end + 6);
}

const pass = value => value ?? null;
const linear = () => [{ x: 0, y: 0 }, { x: 255, y: 255 }];
const openCrop = { left: 84, top: 83, width: 472, height: 312 };
const context = vm.createContext({
  balancesItself, sanitizeFilmEvidence,
  structuredClone,
  deepCopySanitizedSettings,
  normalizeAngleDegrees,
  sanitizePresetType: type => type || 'color',
  inferFilmTypeFromLegacyPreset: (_preset, fallback) => fallback,
  sanitizeSemanticMap: pass,
  sanitizeFilmBase: (value, fallback) => ({ ...(value || fallback || {}) }),
  sanitizeFilmEdgeForSettings: pass,
  sanitizeRollFrameForSettings: pass,
  sanitizeLensCorrection: (value, fallback) => ({ enabled: false, selectedLens: null, params: {}, modes: {}, ...(value || fallback || {}) }),
  sanitizeCoreColorModel: (value, fallback) => value || fallback,
  sanitizeCoreEnhancedProfile: (value, fallback) => value || fallback,
  normalizePaperId: id => id || 'none',
  normalizeToningId: id => id || 'none',
  sanitizeLocalExposureForSettings: pass,
  sanitizeRepairStrokes: strokes => strokes || [],
  sanitizeLookForSettings: pass,
  sanitizeExpiredRescueParams: () => ({}),
  sanitizeExpiredAnalysis: pass,
  sanitizeFrameMetadata: pass,
  sanitizeCurvePointChannel: (value, fallback) => (value || fallback || linear()).map(point => ({ ...point })),
  sanitizeCurveLut: (value, fallback) => value || fallback || null,
  buildCurveLutFromPoints: () => new Uint8Array(256),
  // The photo on screen: cropped, rotated, mirrored, with its own detection.
  state: {
    cropRegion: { ...openCrop },
    rotationAngle: 3,
    mirrored: true,
    autoFrame: { lastDiagnostics: { method: 'open-photo', appliedMode: 'crop' } },
    filmType: 'color',
    filmBase: { r: 200, g: 120, b: 80 },
    exposure: 0.5,
    wbR: 1.1,
    wbG: 1,
    wbB: 0.9,
    // The open photo has dust removal on, at its own sensitivity.
    dustRemoval: { enabled: true, strength: 7, maxParticleSize: 22, mask: new Uint8Array(4) }
  }
});
vm.runInContext(['clampBetween', 'sanitizeNumeric', 'sanitizeSettings', 'perPhotoSettingsFallback', 'cloneSettings', 'sanitizeProjectSettings', 'sanitizeProjectEdits']
  .map(functionSource).join('\n'), context);
const { cloneSettings, sanitizeProjectSettings, sanitizeProjectEdits, state } = context;

// A never-cropped photo stays uncropped while another photo is open cropped.
{
  const uncropped = { cropRegion: null, rotationAngle: 0, mirrored: false, autoFrameMeta: null, exposure: 0 };
  const copy = cloneSettings(uncropped);
  assert.equal(copy.cropRegion, null);
  assert.equal(copy.rotationAngle, 0);
  assert.equal(copy.mirrored, false);
  assert.equal(copy.autoFrameMeta, null);
  // The open photo is untouched.
  assert.deepEqual(state.cropRegion, openCrop);
}

// Settings without geometry keys (an older project, a partial recipe) inherit
// no geometry either, as sanitizeProjectSettings already guaranteed.
for (const clone of [cloneSettings, sanitizeProjectSettings]) {
  const copy = clone({ exposure: 0 });
  assert.equal(copy.cropRegion, null);
  assert.equal(copy.rotationAngle, 0);
  assert.equal(copy.mirrored, false);
  assert.equal(copy.autoFrameMeta, null);
}

// Edits that wait for a photo's first recipe: only what was edited comes back from a project,
// never the open photo's values for the rest.
{
  const back = sanitizeProjectEdits({ coreExposure: 12, cropRegion: null, somethingElse: 1 });
  assert.deepEqual(Object.keys(back).sort(), ['coreExposure', 'cropRegion']);
  assert.equal(back.coreExposure, 12);
  assert.equal(back.cropRegion, null);
  for (const nothing of [null, undefined, 'text', [], {}, { somethingElse: 1 }]) assert.equal(sanitizeProjectEdits(nothing), undefined);
}

// A photo's own geometry is kept, as an independent copy.
{
  const own = {
    cropRegion: { left: 10, top: 12, width: 300, height: 200 },
    rotationAngle: -1.5,
    mirrored: true,
    autoFrameMeta: { method: 'own', appliedMode: 'crop' }
  };
  const copy = cloneSettings(own);
  assert.deepEqual(copy.cropRegion, own.cropRegion);
  assert.notEqual(copy.cropRegion, own.cropRegion);
  assert.equal(copy.rotationAngle, -1.5);
  assert.equal(copy.mirrored, true);
  assert.deepEqual(copy.autoFrameMeta, own.autoFrameMeta);
  assert.notEqual(copy.autoFrameMeta, own.autoFrameMeta);
}

// Only geometry changed: a missing colour value still comes from the open
// photo, as before.
{
  const copy = cloneSettings({ cropRegion: null });
  assert.equal(copy.exposure, 0.5);
  assert.deepEqual([copy.wbR, copy.wbG, copy.wbB], [1.1, 1, 0.9]);
  assert.deepEqual(copy.filmBase, state.filmBase);
}

// Dust removal is each photo's own switch: another photo's recipe never
// takes the open photo's, a recipe keeps its own (within the sliders' ranges),
// and the editor's recipe and a partial patch restored into it carry the live one.
{
  for (const clone of [cloneSettings, sanitizeProjectSettings]) {
    assert.deepEqual({ ...clone({ exposure: 0 }).dustRemoval }, { enabled: false, strength: 3, maxParticleSize: 40 });
  }
  const own = cloneSettings({ dustRemoval: { enabled: true, strength: 99, maxParticleSize: 2, mask: 'x' } });
  assert.deepEqual({ ...own.dustRemoval }, { enabled: true, strength: 10, maxParticleSize: 6 });
  assert.deepEqual({ ...cloneSettings({ dustRemoval: { enabled: false, strength: 5, maxParticleSize: 30 } }).dustRemoval },
    { enabled: false, strength: 5, maxParticleSize: 30 });
  const live = { enabled: true, strength: 7, maxParticleSize: 22 };
  assert.deepEqual({ ...context.sanitizeSettings(state, { fallbackSettings: state }).dustRemoval }, live);
  assert.deepEqual({ ...context.sanitizeSettings({ exposure: 1 }, { fallbackSettings: state }).dustRemoval }, live);
  assert.deepEqual({ ...context.sanitizeSettings({ dustRemoval: { enabled: false } }, { fallbackSettings: state }).dustRemoval },
    { enabled: false, strength: 3, maxParticleSize: 40 });
}

assert.equal(cloneSettings(null), null);
assert.equal(sanitizeProjectSettings(null), null);

console.log('perPhotoSettings tests passed');
