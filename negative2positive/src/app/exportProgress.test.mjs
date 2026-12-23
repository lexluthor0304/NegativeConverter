// What an export says when it ends: one notice, in words of its own language, and nothing at all when
// somebody only closed the dialog.
import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { i18n } from './i18n.js';
import { interpolateText } from './textUtils.js';

const dom = createDom(), toasts = dom.make('div', { id: 'toastContainer' });
dom.document.body.append(toasts);
globalThis.document = dom.document;
globalThis.window = { addEventListener() {} };
globalThis.requestAnimationFrame = callback => { callback(); return 1; };
const { createExportProgress } = await import('./exportProgress.js');

let language = 'en', shown = 0;
const text = (key, fallback) => i18n[language][key] ?? fallback;
const { reportSaved, reportRoll } = createExportProgress({
  isTauriRuntime: () => false, state: {}, hiddenJobs: {}, hiddenJobPausedText: () => '', updateExportButtons() {}, applyFolderPickerAvailability() {},
  getLocalizedText: text, getInterpolatedText: (key, values, fallback) => interpolateText(text(key, fallback), values), getLanguage: () => language,
  toCheck: items => items.filter(item => item.unsure).length, showToCheck: () => { shown++; },
  lensMissing: file => Boolean(file?.plain)
});
const said = () => toasts.children.map(toast => toast.textContent);
const roll = (count, unsure = 0, plain = 0) => Array.from({ length: count }, (_, i) => ({ unsure: i < unsure, file: { plain: i < plain } }));

reportSaved(undefined);
reportSaved({ saved: false, path: null });
assert.deepEqual(said(), [], 'a dialog that was closed says nothing');
reportSaved({ saved: true, path: 'C:\\Scans\\a.png' });
assert.deepEqual(said(), ['Saved a.png']);
reportSaved({ saved: true, path: null, name: 'b.png' });
assert.deepEqual(said(), ['Download started: b.png'], 'the next export takes the place of the last');
reportSaved({ saved: true, path: '/scans/c.png' }, { plain: true });
assert.deepEqual(said(), ['c.png was exported, but without lens correction.'], 'a correction that could not be made is not kept quiet');
reportSaved({ saved: false, stopped: true });
assert.deepEqual(said(), ['Save canceled. No file was written.']);

reportRoll({ successCount: 12, failCount: 0 }, { items: roll(12), place: 'roll.zip' });
assert.deepEqual(said(), ['12 photos exported to roll.zip.']);
reportRoll({ successCount: 10, failCount: 1 }, { items: roll(11, 2), place: 'Scans' });
assert.match(said()[0], /^10 photos exported to Scans\. 1 could not be exported\. 2 of them are still to check\./);
toasts.querySelector('.toast-action').click();
assert.equal(shown, 1, 'and the photos to check are one press away');
reportRoll({ successCount: 3, failCount: 0, cancelled: true }, { items: roll(12), place: 'Scans' });
assert.equal(said().at(-1), 'Export canceled. 3 photos exported to Scans.', 'what was written before the cancel stays');
reportRoll({ successCount: 1, failCount: 0 }, { items: roll(1, 1), place: 'your browser’s downloads', name: 'a.png' });
assert.equal(said().at(-1), 'Download started: a.png', 'one photo is called by its name');
reportRoll({ successCount: 12, failCount: 0 }, { items: roll(12, 0, 2), place: 'Scans' });
assert.equal(said().at(-1), '12 photos exported to Scans. 2 were exported without lens correction.');
language = 'ja';
reportRoll({ successCount: 10, failCount: 1 }, { items: roll(11), place: 'Scans' });
assert.equal(said().at(-1), '10 枚を Scans に書き出しました。1 枚は書き出せませんでした。');
console.log('ok: an export ends with one notice');
process.exit(0);
