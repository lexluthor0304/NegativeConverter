// Lens correction in one step: the switch looks up the lens the photo names, and that is one step to undo.
import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { mountLensControls } from './lensControls.js';
import { createInitialLensCorrectionState, sanitizeLensSelection, sanitizeNumeric } from './recipeValues.js';

const dom = createDom(), restore = dom.install(), { document } = dom;
document.body.append(dom.make('div', { id: 'lensCorrectionPanel' }));
const add = (tag, id, attrs = {}) => { const el = dom.make(tag, { id, ...attrs }); document.body.append(el); return el; };
for (const id of ['lensEnableInput', 'lensIncludeTcaInput', 'lensIncludeVignettingInput']) add('input', id, { type: 'checkbox' });
for (const id of ['lensLensModelInput', 'lensLensMakerInput', 'lensCameraModelInput', 'lensCameraMakerInput', 'lensFocalInput', 'lensCropInput',
  'lensApertureInput', 'lensDistanceInput', 'lensStepInput']) add('input', id);
for (const id of ['lensStepModeSelect', 'lensResultSelect']) add('select', id);
for (const id of ['lensBody', 'lensStatusBox']) add('div', id);
add('button', 'lensSearchBtn');
const by = id => document.getElementById(id);

const LENS = { maker: 'Nikon', model: 'Nikkor Z 50mm f/1.8 S', minFocal: 50, maxFocal: 50, cropFactor: 1 };
const state = { loadedFile: { name: 'a.nef' }, lensCorrection: createInitialLensCorrectionState() };
let steps = [], converted = 0, asked = [], found = [LENS], open = async () => {};
const setLensStatus = (key, vars = {}) => { Object.assign(state.lensCorrection, { statusKey: key, statusVars: vars }); updateLensCorrectionUI(); };
const { updateLensCorrectionUI } = mountLensControls({
  sanitizeNumeric, state, getLocalizedText: key => key, formatLensLabel: lens => lens.model, sanitizeLensSelection,
  lensfunRuntime: {}, clampBetween: (value, low, high) => Math.min(high, Math.max(low, value)), applyShotMetadata: () => {}, shotMetadataFor: () => null,
  setLensStatus, markCurrentFileDirty: () => {}, sanitizeLensRuntimeError: error => error.message, pushUndo: label => steps.push(label), convertAgain: () => converted++,
  ensureLensfunClient: async () => { await open(); return { source: 'test', client: { searchLenses: query => { asked.push(query.lensModel); return typeof found === 'function' ? found(query) : found; } } }; }
});
const settled = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const press = async on => { by('lensEnableInput').checked = on; by('lensEnableInput').fire('change'); await settled(); };
const fresh = lens => { state.lensCorrection = createInitialLensCorrectionState(); state.lensCorrection.search.lensModel = lens; steps = []; asked = []; converted = 0; updateLensCorrectionUI(); };

fresh('NIKKOR Z 50mm f/1.8 S');
await press(true);
assert.deepEqual(asked, ['NIKKOR Z 50mm f/1.8 S'], 'looked up without another step');
assert.equal(state.lensCorrection.selectedLens.model, LENS.model);
assert.deepEqual([steps, converted, state.lensCorrection.statusKey], [['lens'], 1, 'lensStatusSelected'], 'one step to undo');
await press(false); await press(true);
assert.equal(asked.length, 1, 'a lens that was found stays');

// No name in the file: the field asks for it.
fresh('');
await press(true);
assert.deepEqual([asked, document.activeElement.id, by('lensBody').hidden], [[], 'lensLensModelInput', false]);
by('lensLensModelInput').value = 'a lens nobody made';
by('lensLensModelInput').fire('input');
found = [];
by('lensLensModelInput').fire('keydown', { key: 'Enter' });
await settled();
assert.deepEqual([asked, state.lensCorrection.selectedLens, state.lensCorrection.statusKey, by('lensSearchBtn').disabled], [['a lens nobody made'], null, 'lensStatusNoResult', false]);

// A lens on an adapter is not made for the camera's mount: it is found without the camera.
fresh('AF Micro Nikkor 60mm');
Object.assign(state.lensCorrection.search, { cameraMaker: 'Nikon', cameraModel: 'Z f' });
updateLensCorrectionUI();
found = query => (query.cameraModel ? [] : [LENS]);
await press(true);
assert.deepEqual([asked.length, state.lensCorrection.selectedLens.model, state.lensCorrection.selectedLens.camera, steps], [2, LENS.model, null, ['lens']]);

// Another photo opened while the lens data was loading: the answer is not for it.
found = [LENS];
fresh('NIKKOR Z 50mm f/1.8 S');
let release; open = () => new Promise(resolve => { release = resolve; });
await press(true);
state.loadedFile = { name: 'b.nef' };
fresh('');
release();
await settled(); await settled();
assert.deepEqual([asked, state.lensCorrection.selectedLens, steps, by('lensSearchBtn').disabled], [[], null, [], false]);
restore();
console.log('ok: the lens a photo names is found by the switch, a typed one with Enter');
