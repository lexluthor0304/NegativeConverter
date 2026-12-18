import { studioSource } from './controllerTestSource.mjs';
// The edge-marking styles in main.js itself: the settings carry the style
// through the snapshot, the batch job and its resume; "auto" resolves per
// photo; choosing a style fills its values. Real main.js functions, extracted
// with vm (as brushWiring.test.mjs does) against stand-ins.
// node negative2positive/src/app/edgeStyleWiring.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { DEFAULT_SPROCKET_EDGE_MARKINGS, normalizeSprocketEdgeMarkings } from './sprocketFrame.js';
import { isMonochromePositive } from './filmTypeOverride.js';
import * as styles from '../analysis/edgeMarkingStyles.js';

const source = studioSource('contactSheetExport', 'studioState', 'sprocketControls');
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const i18n = readFileSync(new URL('./i18n.js', import.meta.url), 'utf8');
function functionSource(name) {
  const match = new RegExp(`^    (?:async )?function ${name}\\(`, 'm').exec(source);
  assert.ok(match, `runtime function exists: ${name}`);
  const end = source.indexOf('\n    }', match.index);
  return source.slice(match.index, end + '\n    }'.length);
}

const state = {
  sprocketEdge: null, rollMetadata: {}, frameMetadata: null, filmEdge: null, jpegQuality: 92,
  exportSprocketHolesEnabled: true, dustRemoval: { enabled: false, strength: 50, maxParticleSize: 10, ai: true }
};
const context = vm.createContext({
  state, isMonochromePositive, getLanguage: () => 'en', DEFAULT_SPROCKET_EDGE_MARKINGS, normalizeSprocketEdgeMarkings,
  frameNumberFor: () => null, Math, Number, String, Object,
  ...Object.fromEntries(['EDGE_STYLE_AUTO', 'EDGE_STYLE_CUSTOM', 'EDGE_STYLE_COLORS', 'applyEdgeMarkingStyle', 'edgeMarkingStyle', 'edgeStyleDx', 'resolveAutoEdgeStyle'].map((name) => [name, styles[name]]))
});
vm.runInContext([
  'rgbaToHex', 'createSprocketEdgeSettings', 'autoEdgeResolution', 'resolveAutoEdgeMarkings',
  'getSprocketFrameComposeOptions', 'captureExportJobOptions', 'exportJobOptionsFor'
].map(functionSource).join('\n') + '\nthis.api = { createSprocketEdgeSettings, getSprocketFrameComposeOptions, captureExportJobOptions, exportJobOptionsFor };', context);
const { createSprocketEdgeSettings, getSprocketFrameComposeOptions, captureExportJobOptions, exportJobOptionsFor } = context.api;

// A new session starts on auto; old settings without a style are custom.
assert.match(source, /sprocketEdge: createSprocketEdgeSettings\(\{ style: EDGE_STYLE_AUTO, natural: 1, neighbourFrames: true \}\)/);
assert.equal(createSprocketEdgeSettings({ style: 'auto' }).style, 'auto');
// Natural film: a new session starts on; a setting saved before it is drawn as before.
assert.equal(createSprocketEdgeSettings({ style: 'auto', natural: 1 }).natural, 1);
assert.equal(createSprocketEdgeSettings({ style: 'kodakColor' }).natural, 0);
const legacy = { ...DEFAULT_SPROCKET_EDGE_MARKINGS, textEnabled: true };
delete legacy.style;
assert.equal(createSprocketEdgeSettings(legacy).style, 'custom', 'a project saved before styles draws as before');
assert.equal(createSprocketEdgeSettings({ style: 'removed-style' }).style, 'custom');

// Choosing a style puts its values in; the settings round-trip through the
// photo snapshot and the batch job, and a job keeps the style it started with.
const chosen = createSprocketEdgeSettings(styles.applyEdgeMarkingStyle(createSprocketEdgeSettings({ style: 'auto' }), 'fujiSlide'));
assert.equal(chosen.style, 'fujiSlide');
assert.equal(chosen.text, 'FUJI RDPIII');
assert.equal(chosen.letteringColor, '#caa23c');
assert.deepEqual(createSprocketEdgeSettings(JSON.parse(JSON.stringify(chosen))), chosen, 'snapshot round-trip');
assert.match(source, /settings\.sprocketEdge = createSprocketEdgeSettings\(state\.sprocketEdge\);/);
assert.match(source, /state\.sprocketEdge = createSprocketEdgeSettings\(s\.sprocketEdge\);/);
state.sprocketEdge = chosen;
const job = captureExportJobOptions();
assert.equal(job.sprocketEdge.style, 'fujiSlide', 'the batch job carries the style');
state.sprocketEdge = createSprocketEdgeSettings({ style: 'kodakColor' });
assert.equal(exportJobOptionsFor({ options: JSON.parse(JSON.stringify(job)) }).sprocketEdge.style, 'fujiSlide', 'a resumed job keeps its own style');
assert.equal(exportJobOptionsFor({ options: { sprocketEdge: { text: 'OLD JOB' } } }).sprocketEdge.style, 'custom', 'a job recorded before styles stays custom');

// The renderer gets the style through the compose options (and the preview
// cache key, which is the edge markings, changes with it).
assert.equal(getSprocketFrameComposeOptions(state, 0, chosen).edgeMarkings.style, 'fujiSlide');
assert.match(source, /JSON\.stringify\(\[width, height, composeOptions\.edgeMarkings,/);
// The contact sheet and the export compose through the same options.
assert.match(source, /const sprocketOptions = sprockets \? getSprocketFrameComposeOptions\(settingsForFile, i\) : null;/);
assert.match(source, /const own = getSprocketFrameComposeOptions\(settingsForFile, i\);/, 'contact-sheet strips');
assert.match(source, /const options = getSprocketFrameComposeOptions\(settings, position, job\?\.sprocketEdge\);/);

// Auto: an unrecognised film draws the border as before.
const auto = createSprocketEdgeSettings({ style: 'auto' });
assert.equal(getSprocketFrameComposeOptions(state, 0, auto).edgeMarkings.style, 'custom');
assert.equal(getSprocketFrameComposeOptions(state, 0, auto).edgeMarkings.text, DEFAULT_SPROCKET_EDGE_MARKINGS.text);
// A read MONOPAN edge follows its own frame through an auto batch.
const leica = { filmEdge: { found: true, filmName: 'LEICA MONOPAN 50', filmKind: 'bw', polarity: 'dark' } };
const monopan = getSprocketFrameComposeOptions(leica, 0, auto).edgeMarkings;
assert.equal(monopan.style, 'leicaMonopan');
assert.equal(monopan.text, 'LEICA MONOPAN 50');
state.rollMetadata = { stock: 'Leica Monopan 50' };
assert.equal(getSprocketFrameComposeOptions(state, 0, auto).edgeMarkings.style, 'leicaMonopan');
state.rollMetadata = {};
// The film edge read for the photo picks the brand, its text and its real DX number.
const strip = { filmEdge: { found: true, filmName: 'Kodak ULTRA MAX 400 Film GC400', dxNumber: '95-7' }, frameMetadata: null };
let edge = getSprocketFrameComposeOptions(strip, 0, auto).edgeMarkings;
assert.equal(edge.style, 'kodakColor');
assert.equal(edge.text, 'KODAK GC 400');
assert.equal(edge.letteringColor, styles.edgeMarkingStyle('kodakColor').letteringColor);
assert.deepEqual([edge.dx1, edge.dx2], [95, 7]);
// The number printed beside the photo on the film, when the reader saw it.
const read = { filmEdge: { ...strip.filmEdge, frames: [{ frameNumber: 30, halfFrame: true }, { frameNumber: 31, halfFrame: false }, { frameNumber: 31, halfFrame: true }] } };
assert.equal(getSprocketFrameComposeOptions(read, 0, auto).edgeMarkings.frameNumber, 31);
assert.equal(getSprocketFrameComposeOptions(read, 0, { ...auto, frameNumber: 5 }).edgeMarkings.frameNumber, 5, 'a number typed in the panel wins');
// Values the user typed win over the film's.
edge = getSprocketFrameComposeOptions(strip, 0, { ...auto, text: 'MY ROLL', letteringColor: '#00ff00' }).edgeMarkings;
assert.equal(edge.text, 'MY ROLL');
assert.equal(edge.letteringColor, '#00ff00');
// A batch resolves each photo on its own: two films in one roll draw two styles.
const hp5 = { filmEdge: { found: true, filmName: 'Ilford HP5 PLUS 400 HP5+ (black box)', dxNumber: '109-9' } };
assert.equal(getSprocketFrameComposeOptions(hp5, 1, auto).edgeMarkings.style, 'ilford');
assert.equal(getSprocketFrameComposeOptions(strip, 2, auto).edgeMarkings.style, 'kodakColor');
// A light code on a colour negative (a border drawn on a positive) is not applied.
const ownBorder = { filmEdge: { found: true, filmName: 'Kodak Gold Ultra 400 Film', dxNumber: '82-3', polarity: 'light', filmKind: 'color' } };
assert.equal(getSprocketFrameComposeOptions(ownBorder, 0, auto).edgeMarkings.style, 'custom');
// Without a film edge read, the roll's stock decides.
state.rollMetadata = { stock: 'Kodak Ektar 100' };
edge = getSprocketFrameComposeOptions(state, 0, auto).edgeMarkings;
assert.equal(edge.style, 'kodakColor');
assert.equal(edge.text, 'KODAK EKTAR 100');
state.rollMetadata = { stock: 'Fomapan 400' };
edge = getSprocketFrameComposeOptions(state, 0, auto).edgeMarkings;
assert.equal(edge.style, 'fomapan');
assert.equal(edge.text, 'FOMAPAN 400');
// Each Delta stock draws its own DX number.
for (const [stock, dx] of [['Ilford Delta 100 Professional', [109, 15]], ['Ilford Delta 400', [109, 8]], ['Ilford Delta 3200', [108, 10]]]) {
  state.rollMetadata = { stock };
  edge = getSprocketFrameComposeOptions(state, 0, auto).edgeMarkings;
  assert.equal(edge.style, 'ilfordDelta');
  assert.deepEqual([edge.dx1, edge.dx2], dx, stock);
}
// Picking another stock in the text field brings its DX number while the
// DX fields still hold the previous stock's; a DX typed by hand stays.
assert.match(source, /const before = edgeStyleDx\(style, previous\.text\), after = edgeStyleDx\(style, state\.sprocketEdge\.text\);/);
state.rollMetadata = { stock: 'Lomography 400' };
edge = getSprocketFrameComposeOptions(state, 0, auto).edgeMarkings;
assert.equal(edge.style, 'custom', 'a brand without a style draws as before');
assert.equal(edge.text, 'LOMOGRAPHY 400', 'with the roll stock as its text, as before');
state.rollMetadata = {};

// The panel: one dropdown at the top of the edge section listing the films
// by brand (index.html repeats EDGE_FILM_MENU), the text field's suggestions,
// every string in all three languages.
const sectionStart = html.indexOf('id="sprocketEdgeSectionContent"');
assert.ok(html.indexOf('id="sprocketStyleSelect"', sectionStart) < html.indexOf('id="sprocketTextEnabledInput"', sectionStart));
assert.match(html, /id="sprocketTextInput"[^>]*list="sprocketTextSuggestions"/);
{
  const selectStart = html.indexOf('id="sprocketStyleSelect"');
  const markup = html.slice(selectStart, html.indexOf('</select>', selectStart));
  const unescape = (text) => text.replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const groups = [...markup.matchAll(/<optgroup label="([^"]+)">([\s\S]*?)<\/optgroup>/g)].map((group) => ({
    brand: unescape(group[1]),
    films: [...group[2].matchAll(/<option value="([^"]+)">([^<]*)<\/option>/g)].map((option) => ({ value: unescape(option[1]), name: unescape(option[2]) }))
  }));
  assert.deepEqual(groups, styles.EDGE_FILM_MENU.map((group) => ({ brand: group.brand, films: group.films.map((film) => ({ value: film.value, name: film.name })) })), 'index.html lists the films of EDGE_FILM_MENU, in order');
  const loose = [...markup.replace(/<optgroup[\s\S]*?<\/optgroup>/g, '').matchAll(/<option value="([^"]+)"/g)].map((option) => option[1]);
  assert.deepEqual(loose, ['auto', 'plain', 'custom']);
}
// The dropdown's value is a film: read back as its style, shown from the
// style and the edge text, and a film chosen puts its own stock in.
assert.match(source, /style: getEl\('style'\) \? parseEdgeFilmValue\(getEl\('style'\)\.value\)\.style : /);
assert.match(source, /const next = applyEdgeMarkingStyle\(current, chosen\.style, chosen\.text\);/);
assert.match(source, /select\.value = edgeFilmValue\(settings\.style, settings\.text\);/);
assert.match(source, /edgeFilmFor\(resolved\.style, resolved\.text\)\?\.name \|\| edgeStyleLabel\(resolved\.style\)/, '"Auto" names the film it draws');
for (const key of ['filmEdgeStyle', 'filmEdgeStyleAutoNone', ...Object.values(styles.EDGE_STYLE_LABEL_KEYS)]) {
  assert.equal(i18n.split(`        ${key}: `).length - 1, 3, `${key} in zh, en and ja`);
}
assert.match(source, /style: 'sprocketStyleSelect'/);

console.log('edgeStyleWiring.test.mjs passed');
