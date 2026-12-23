import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { listed, sentences, someOf } from './wording.js';
import { createHistoryLabels } from './historyLabels.js';
import { createDom } from './testDom.mjs';

assert.deepEqual(['zh', 'en', 'ja'].map(language => listed(['A', '', null, 'B'], language)), ['A，B', 'A, B', 'A、B']);
assert.deepEqual(['zh', 'en', 'ja'].map(language => someOf(['a', 'b', 'c'], language, 2)), ['a、b、c', 'a, b, c', 'a、b、c'], 'one more than that is told by its name');
assert.deepEqual(['zh', 'en', 'ja'].map(language => someOf(['a', 'b', 'c', 'd', 'e'], language, 2)), ['a、b，还有 3 张', 'a, b and 3 more', 'a、b、ほか 3 枚']);
assert.deepEqual(['zh', 'en', 'ja'].map(language => sentences(['A。', undefined, 'B。'], language)), ['A。B。', 'A。 B。', 'A。B。']);

// What Undo calls a step: every step main.js and the controllers take has a name in each
// language, its own or that of the control it was made with.
{
  const { document, make, install } = createDom();
  const restore = install();
  document.body.append(
    make('label', { id: 'brightnessLabel', text: ' Brightness ' }),
    make('input', { id: 'coreExposure', 'aria-labelledby': 'brightnessLabel' }));
  let language = 'en';
  const { getUndoLabel } = createHistoryLabels({ getLanguage: () => language });
  assert.equal(getUndoLabel('coreExposure'), 'Brightness', 'a control by its own label');
  assert.equal(getUndoLabel('curveEditAdd'), 'Curve');
  language = 'zh';
  assert.equal(getUndoLabel('curveEditAdd'), '曲线');
  language = 'ja';
  assert.equal(getUndoLabel('crop'), '切り抜き');
  assert.equal(getUndoLabel('somethingElse'), 'somethingElse');

  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const inPage = new Set([...html.matchAll(/\bid="([\w-]+)"/g)].map(match => match[1]));
  const unnamed = [];
  for (const file of ['main', 'curveEditor', 'lensControls', 'detectionControls', 'recipeControls', 'labMatchControls', 'printControls', 'ringAround']) {
    const source = readFileSync(new URL(`./${file}.js`, import.meta.url), 'utf8');
    for (const [, step] of source.matchAll(/pushUndo\('([\w-]+)'/g)) {
      if (getUndoLabel(step) === step && !inPage.has(step)) unnamed.push(`${file}.js: ${step}`);
    }
  }
  assert.deepEqual(unnamed, [], 'every step has a name');
  restore();
}
console.log('wording: lists and sentences in three languages, a name for every step of the history');
