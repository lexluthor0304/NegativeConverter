// Translation-dictionary consistency. The three dictionaries are maintained by
// hand alongside markup that references keys by name, so they drift in both
// directions: an entry added to one language only, and a `data-i18n` attribute
// pointing at a key nobody wrote. Both fail silently at runtime — the element
// keeps whatever English text is hard-coded in the HTML — so they are checked
// here instead.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { i18n } from './i18n.js';
import { studioText } from './studioText.js';
import { floatLabText } from './floatLabText.js';
import { stationText } from './stationLabels.js';

const appDir = dirname(fileURLToPath(import.meta.url));
const indexHtml = readFileSync(join(appDir, '..', '..', 'index.html'), 'utf8');
// The Studio chrome adds markup of its own when it mounts (the menu's notices
// link, the Advanced toggle); setLanguage translates it with the same attributes.
const studioJs = readFileSync(join(appDir, 'studioWorkspace.js'), 'utf8');
const markupSources = {
  'index.html': indexHtml,
  'studioWorkspace.js': studioJs,
  'desktopUsagePanel.js': readFileSync(join(appDir, 'desktopUsagePanel.js'), 'utf8'),
};

const languages = Object.keys(i18n);
const options = indexHtml.match(/<select id="languageSelect"[^>]*>(.*?)<\/select>/s)[1];
assert.deepEqual([...options.matchAll(/value="(.*?)"/g)].map(m => m[1]).sort(), languages.sort());
assert.deepEqual(languages, ['de', 'en', 'es', 'fr', 'hi', 'id', 'ja', 'th', 'vi', 'zh']);

// --- Every language defines the same keys -----------------------------------
const keySets = Object.fromEntries(languages.map((lang) => [lang, new Set(Object.keys(i18n[lang]))]));
const reference = keySets.en;
for (const lang of languages) {
  if (lang === 'en') continue;
  const missing = [...reference].filter((key) => !keySets[lang].has(key));
  const extra = [...keySets[lang]].filter((key) => !reference.has(key));
  assert.equal(missing.length, 0, `${lang} is missing keys present in en: ${missing.slice(0, 10).join(', ')}`);
  assert.equal(extra.length, 0, `${lang} defines keys absent from en: ${extra.slice(0, 10).join(', ')}`);
}

// --- No empty translations --------------------------------------------------
for (const lang of languages) {
  for (const [key, value] of Object.entries(i18n[lang])) {
    assert.equal(typeof value, 'string', `${lang}.${key} is not a string`);
    assert.notEqual(value.trim(), '', `${lang}.${key} is empty`);
  }
}

// --- Placeholders -----------------------------------------------------------
// Each language fills in the same values. The word for one or for many follows its number
// (textUtils.js); Chinese and Japanese need none.
const values = text => [...new Set([...text.matchAll(/\{([^{}|]+)\}/g)].map(match => match[1]))].sort();
// The program writes one English, that of its store page.
const BRITISH = /colour|\bgrey|\bcentre|(?:recogn|normal|organ|optim|custom|synchron|equal|stabil|digit|neutral)is(?:e|ed|es|ing|ation)\b|neighbour|behaviour|favour|cancell(?:ed|ing)|\banalys(?:e|ed|ing)\b|\blicence/i;
const inEach = table => Object.fromEntries(languages.map(lang => [lang, table(lang)]));
for (const [name, words] of Object.entries({ i18n, studioText, floatLab: inEach(floatLabText), station: inEach(stationText) })) {
  assert.deepEqual(Object.keys(words).sort(), languages, name);
  for (const [key, english] of Object.entries(words.en)) {
    for (const lang of languages.filter(code => code !== 'en')) {
      assert.equal(typeof words[lang][key], typeof english, `${name}.${lang}.${key} is missing`);
      if (typeof english !== 'string') continue;
      assert.ok(words[lang][key].trim(), `${name}.${lang}.${key} is empty`);
      assert.deepEqual(values(words[lang][key]), values(english), `${name}.${lang}.${key} fills in other values than en`);
      if (['zh', 'ja'].includes(lang)) assert.doesNotMatch(words[lang][key], /\{[^{}]*\|[^{}]*\}/, `${name}.${lang}.${key} has a plural`);
    }
    if (typeof english !== 'string') continue;
    assert.doesNotMatch(english, BRITISH, `${name}.en.${key} is spelled the British way`);
    assert.doesNotMatch(english, /\w\(s\)/, `${name}.en.${key} writes (s) instead of a plural`);
    for (const match of english.matchAll(/\{[^{}]*\|[^{}]*\}/g)) {
      assert.match(english.slice(0, match.index), /\{[^{}|]+\}/, `${name}.en.${key} has a plural without a number before it`);
    }
  }
}

// --- The page says the same before its script runs --------------------------
// Its own English is what a search engine, a slow line and a page without scripts show.
const written = text => text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
for (const [attribute, words] of [['data-i18n', i18n.en], ['data-studio', studioText.en]]) {
  for (const [, , key, text] of indexHtml.matchAll(new RegExp(`<([a-z]+)\\b[^>]*\\s${attribute}="([^"]+)"[^>]*>([^<]*)</\\1>`, 'g'))) {
    if (text.trim() && typeof words[key] === 'string' && !/[<{]/.test(words[key])) assert.equal(written(text), written(words[key]), `index.html says something else for ${key}`);
  }
}

// --- Every key the markup asks for exists -----------------------------------
const I18N_ATTRIBUTES = [
  'data-i18n',
  'data-i18n-title',
  'data-i18n-aria-label',
  'data-i18n-placeholder',
  'data-i18n-label',
];
const usedKeys = new Set();
const keysBySource = {};
for (const [source, markup] of Object.entries(markupSources)) {
  keysBySource[source] = new Set();
  for (const attribute of I18N_ATTRIBUTES) {
    for (const match of markup.matchAll(new RegExp(`${attribute}="([^"]+)"`, 'g'))) {
      usedKeys.add(match[1]);
      keysBySource[source].add(match[1]);
    }
  }
}
assert.ok(keysBySource['index.html'].size > 100, `expected the app page to reference many keys, found ${keysBySource['index.html'].size}`);
// The Studio menu's link to the RAW decoder's licence notices (CDDL §3.1).
assert.ok(keysBySource['index.html'].has('navThirdPartyNotices'), 'the menu has no translated third-party notices link');

for (const lang of languages) {
  for (const [source, keys] of Object.entries(keysBySource)) {
    const undefinedKeys = [...keys].filter((key) => !keySets[lang].has(key));
    assert.equal(
      undefinedKeys.length,
      0,
      `${source} references keys missing from ${lang}: ${undefinedKeys.slice(0, 10).join(', ')}`
    );
  }
}

// --- Every key a module asks for exists -------------------------------------
// A name nobody wrote shows as its fallback, or as nothing.
const modules = [...readdirSync(appDir).filter(name => name.endsWith('.js')).map(name => join(appDir, name)),
  ...readdirSync(join(appDir, '..', 'ui')).filter(name => name.endsWith('.js')).map(name => join(appDir, '..', 'ui', name))];
const asked = [];
const ask = (words, source, pattern, where) => { for (const match of source.matchAll(pattern)) asked.push([words, match[1], where]); };
ask(studioText, indexHtml, /data-studio(?:-label)?="([^"]+)"/g, 'index.html');
for (const file of modules) {
  const source = readFileSync(file, 'utf8'), name = file.slice(file.lastIndexOf('/') + 1);
  ask(i18n, source, /(?:getLocalizedText|getInterpolatedText|getText)\(\s*'([A-Za-z0-9_]+)'/g, name);
  ask(i18n, source, /data-i18n(?:-[a-z-]+)?="([^"$]+)"/g, name);
  ask(studioText, source, /studioWorkspace\??\.text\(\s*'([A-Za-z0-9_]+)'/g, name);
  ask(studioText, source, /data-studio(?:-label)?="([^"$]+)"/g, name);
  if (/^(?:studioWorkspace|studioFrame|frameMenu|lightTable|fileListView|finder|studioCommands)\.js$/.test(name)) ask(studioText, source, /\bt\(\s*'([A-Za-z0-9_]+)'/g, name);
  if (name === 'studioCommands.js') ask(studioText, source, /title: '([A-Za-z0-9_]+)'/g, name);
}
assert.ok(asked.length > 400, `expected the modules to ask for many texts, found ${asked.length}`);
const nobodyWrote = [...new Set(asked.filter(([words, key]) => languages.some(lang => words[lang][key] === undefined)).map(([, key, where]) => `${where}: ${key}`))];
assert.deepEqual(nobodyWrote, [], 'texts that are asked for and not written');
// A text with a number in it is written by the module that knows the number, not by the attribute.
for (const match of indexHtml.matchAll(/data-studio(?:-label)?="([^"]+)"/g)) {
  assert.doesNotMatch(studioText.en[match[1]], /\{/, `index.html binds ${match[1]}, which has a value to fill in`);
}

// --- The attribute-driven names must actually be applied --------------------
// setLanguage walks these attributes; a new one added to the markup without a
// matching loop would leave that name frozen at its English fallback.
const mainJs = readFileSync(join(appDir, 'main.js'), 'utf8');
for (const [source, markup] of Object.entries(markupSources)) {
  for (const attribute of I18N_ATTRIBUTES) {
    if (!markup.includes(`${attribute}="`)) continue;
    assert.ok(
      mainJs.includes(`querySelectorAll('[${attribute}]')`),
      `${source} uses ${attribute} but setLanguage never reads it`
    );
  }
}

console.log(
  `i18n tests: all passed (${languages.length} languages x ${reference.size} keys, ${usedKeys.size} referenced by the app page and the Studio chrome)`
);
