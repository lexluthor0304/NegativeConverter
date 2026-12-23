// The filter keys: on a print they move the sliders of the Print page, on an earlier colour model
// their own channels; each press is one step to undo and never goes the wrong way.
import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { mountCorrectionConsole } from './correctionConsole.js';

const dom = createDom(), restore = dom.install(), { document } = dom;
for (const name of ['Cyan', 'Magenta', 'Yellow', 'Density']) {
  const key = dir => dom.make('button', { class: 'console-key', 'data-channel': name.toLowerCase(), 'data-dir': String(dir) });
  document.body.append(dom.make('div', { class: 'console-channel' }, key(1), dom.make('output', { id: `consoleReadout${name}` }), key(-1)));
}
document.body.append(dom.make('button', { id: 'consoleResetBtn' }));
const shown = () => ['Cyan', 'Magenta', 'Yellow', 'Density'].map(name => document.getElementById(`consoleReadout${name}`).textContent);
const press = (name, dir = 1) => document.querySelector(`.console-key[data-channel="${name}"][data-dir="${dir}"]`).click();

const state = { coreColorModel: 'print', filmType: 'color', processedImageData: {}, coreCyan: 0, coreTint: 2.4, coreTemperature: -9, coreExposure: 0, cyan: 0, magenta: 0, yellow: 0 };
let calls = [];
const { updateConsoleReadouts, nudgeConsoleChannel } = mountCorrectionConsole({
  state, syncSliderFromState: key => calls.push(key), markCurrentFileDirty: () => {}, schedulePreviewUpdate: () => {}, pushUndo: label => calls.push(`undo ${label}`),
  scheduleCoreReprocess: () => calls.push('convert'), scheduleFullUpdate: () => calls.push('finish')
});
updateConsoleReadouts();
assert.deepEqual(shown(), ['N', 'N', '−2', 'N']);
press('magenta');
assert.deepEqual([state.coreTint, state.magenta, calls], [7.4, 0, ['undo coreTint', 'coreTint', 'convert']], 'the slider of the Print page');
press('magenta', -1);
assert.equal(state.coreTint, 2.4, 'and back to where it was');
press('yellow'); press('cyan'); press('density');
assert.deepEqual([state.coreTemperature, state.coreCyan, state.coreExposure], [-4, 5, 5]);
state.coreExposure = 98; press('density'); press('density');
assert.equal(state.coreExposure, 100, 'up to the end of the slider');
calls = [];
document.getElementById('consoleResetBtn').click();
assert.deepEqual([state.coreCyan, state.coreTint, state.coreTemperature, state.coreExposure], [0, 0, 0, 0]);
assert.deepEqual(calls.filter(call => call.startsWith('undo')), ['undo consoleReset'], 'one step');
calls = [];
document.getElementById('consoleResetBtn').click();
assert.deepEqual(calls, [], 'nothing to reset, nothing to undo');

// Without colour there is only how light it is.
state.filmType = 'bw';
updateConsoleReadouts();
press('cyan'); nudgeConsoleChannel('cyan', 1); press('density');
assert.deepEqual([state.coreCyan, state.coreExposure, document.querySelector('.console-key[data-channel="cyan"]').disabled], [0, 5, true]);

// A recipe of an earlier model keeps its channels, also far out.
Object.assign(state, { filmType: 'color', coreColorModel: 'standard', coreExposure: 140, cyan: 10 });
updateConsoleReadouts();
calls = [];
press('cyan'); press('density'); press('density', -1);
assert.deepEqual([state.cyan, state.coreCyan, state.coreExposure], [15, 0, 130], 'more never makes less');
assert.deepEqual(calls, ['undo cyan', 'cyan', 'finish', 'undo coreExposure', 'coreExposure', 'convert']);

document.body.dataset.photoSwitching = 'true';
nudgeConsoleChannel('cyan', 1);
assert.equal(state.cyan, 15, 'not while another photo is being opened');
restore();
console.log('ok: the filter keys move the sliders of the print, or an earlier model’s own channels');
