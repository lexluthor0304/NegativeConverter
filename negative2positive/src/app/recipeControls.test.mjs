// The recipe card: pasting a code shows what it would change, and Apply gives it to the open
// photo and to whatever is chosen beside it.
import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { encodeRecipe } from './recipes.js';

const dom = createDom(), restore = dom.install();
try {
  const { mountRecipeControls } = await import('./recipeControls.js');
  const make = (tag, id) => { const el = dom.make(tag, { id }); dom.document.body.append(el); return el; };
  const box = make('textarea', 'recipeCode'), list = make('ul', 'recipeDiff'), status = make('p', 'recipeStatus');
  const apply = make('button', 'recipeApplyBtn');

  const state = { currentStep: 3, processedImageData: {}, filmType: 'color', positiveMode: 'correct', coreExposure: 0, coreContrast: 10,
    expiredBrightness: 4, expiredEnabled: false, wbR: 1, wbG: 1, wbB: 1, rollMetadata: {} };
  const undo = [], shared = [];
  let others = 0, pending = null, load = 0;
  const nothing = () => {};
  const { updateRecipeUI } = mountRecipeControls({
    state, hasPendingCropDetection: () => Boolean(pending), getLoadGeneration: () => load, settlePendingCropDetection: () => pending, isCurrentLoad: at => at === load,
    geometryFramePixels: nothing, createDefaultSettings: () => ({}), extractCurrentSettings: () => ({ ...state }),
    getLocalizedText: (key, fallback) => fallback, getInterpolatedText: (key, values, fallback) => fallback, getUndoLabel: key => key,
    sanitizeSettings: settings => ({ ...settings }), pushUndo: label => undo.push(label),
    setFilmTypeButtons: nothing, updateFilmModeUI: nothing, updateCurveFromPoints: nothing, updateSlidersFromState: nothing, renderCurve: nothing,
    updateEnlargerUI: nothing, updateLabMatchUI: nothing, updateExpiredRescueUI: nothing, markCurrentFileDirty: nothing,
    remeasureExpiredAfterRetype: nothing, usesSilverCoreConversion: () => false, scheduleSilverSourceRefresh: nothing,
    schedulePreviewUpdate: nothing, othersInScope: () => others, shareWithOthers: changes => shared.push(changes),
  });
  const paste = settings => { box.value = encodeRecipe(settings); box.fire('input'); };

  // Read as soon as it is there; nothing to press before the differences are on show.
  paste({ filmType: 'color', coreExposure: 20, coreContrast: 10 });
  assert.deepEqual([...list.children].map(li => li.textContent), ['coreExposure: 0 → 20']);
  assert.equal(apply.hidden, false);
  apply.click();
  assert.equal(state.coreExposure, 20);
  assert.equal(state.filmTypeSource, 'manual', 'a film a recipe names is a film a person named');
  assert.deepEqual(undo, ['recipe']);
  assert.equal(list.children.length, 0);
  assert.equal(apply.hidden, true, 'nothing left to change on this photo, and no other is chosen');

  // Others are chosen: they may not have it, so it can still be given, and they take all of it.
  others = 2;
  updateRecipeUI();
  assert.equal(apply.hidden, false);
  assert.match(status.textContent, /already/);
  shared.length = 0;
  apply.click();
  assert.deepEqual(shared, [{ patch: { coreExposure: 20, coreContrast: 10 }, filmType: { filmType: 'color', positiveMode: 'correct' } }]);

  // What it says about balance, the rescue and its strengths stays what it says on them too.
  shared.length = 0;
  paste({ wbR: 1.2, wbG: 1, wbB: .9, expiredEnabled: true, expiredBrightness: 4 });
  apply.click();
  assert.deepEqual(shared, [{ corrected: true, patch: { wbR: 1.2, wbG: 1, wbB: .9, expiredBrightness: 4,
    expiredBrightnessUserOverride: true, wbAutoConfidence: null, wbSemanticApplied: false, grayPointSampled: true } }]);
  assert.equal(state.expiredBrightnessUserOverride, true);
  assert.equal(state.grayPointSampled, true);

  // A crop still looking for its picture sets the balance first; the recipe's own comes after it.
  others = 0;
  for (const left of [false, true]) {
    let found;
    pending = new Promise(resolve => { found = resolve; });
    paste({ wbR: 1.3, wbG: 1, wbB: .8 });
    apply.click();
    assert.equal(state.wbR, left ? 1.3 : 1.2, 'it waits');
    if (left) { load++; state.wbR = 1; }
    found(); await pending; await null;
    assert.equal(state.wbR, left ? 1 : 1.3, left ? 'and never lands on the photo opened meanwhile' : 'and is applied');
    pending = null;
  }

  // Letters that are no code are not called wrong until there are enough of them.
  box.value = 'NC1'; box.fire('input');
  assert.equal(status.textContent, '');
  box.value = 'NC1.not a recipe'; box.fire('input');
  assert.notEqual(status.textContent, '');
  assert.equal(apply.hidden, true);
} finally { restore(); }
console.log('recipeControls.test.mjs: OK');
