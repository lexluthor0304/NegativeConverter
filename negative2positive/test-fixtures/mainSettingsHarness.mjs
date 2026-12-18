import { studioSource } from '../src/app/controllerTestSource.mjs';
// Run the actual recipe modules in the caller's realm. Only the remaining
// Studio callbacks need source extraction for the simulated UI.
import assert from 'node:assert/strict';
import { exactSettingsKey } from '../src/app/settingsKey.js';
import { createImportDefaults } from '../src/app/importDefaults.js';
import { createSettingsValidation } from '../src/app/settingsValidation.js';
import { sanitizeNumeric, clampBetween } from '../src/app/recipeValues.js';

const source = studioSource('frameDevelopment', 'whiteBalanceSession');
export function functionSource(name) {
  const start = new RegExp(`^    (?:async )?function ${name}\\(`, 'm').exec(source)?.index;
  assert.notEqual(start, undefined, `${name} exists in main.js`);
  const end = source.indexOf('\n    }', start);
  return source.slice(start, end + '\n    }'.length);
}
export const state = {
  filmType: 'color', positiveMode: 'correct', importFilmTypeAuto: false, coreBorderBuffer: 10,
  coreBorderBufferBorderValue: 10, lensCorrection: null, expiredSession: false, flatFieldId: null,
  autoFrame: { lastDiagnostics: null }, filmEdge: null, rollFrame: null, localExposure: null, look: null,
  expiredAnalysis: null, frameMetadata: null, flatFields: {},
  dustRemoval: { enabled: false, strength: 3, maxParticleSize: 40, ai: false },
  curvePoints: { r: [{ x: 0, y: 0 }, { x: 255, y: 255 }], g: [{ x: 0, y: 0 }, { x: 255, y: 255 }], b: [{ x: 0, y: 0 }, { x: 255, y: 255 }] },
  curves: { r: null, g: null, b: null }
};
export const aiRepair = { revision: 3 };
export function mainFunctions(names, extraDeps = {}) {
  const defaults = createImportDefaults({
    state, getImageDataPixelCount: image => image?.width * image?.height || 0,
    createPerfTrace: () => ({ mark() {}, end() {} }), startsColorCorrected: () => true,
    autoDetectFilmBase: () => ({ r: 205, g: 141, b: 92 }),
    shotMetadataFor: () => null, applyShotMetadata: () => {}
  });
  const all = { state, aiRepair, exactSettingsKey, clampBetween, sanitizeNumeric,
    ...defaults, ...createSettingsValidation({ state }), ...extraDeps };
  const code = ['photoSettingsKey', ...names.filter(name => !Object.hasOwn(all, name))].map(functionSource).join('\n');
  const exported = ['sanitizeSettings', 'createDefaultSettings', 'photoSettingsKey', 'sanitizeNumeric', ...names];
  return new Function(...Object.keys(all), `${code}\nreturn { ${exported.join(', ')} };`)(...Object.values(all));
}
