// The download page: which system it is read on, the files of a release, and its words in three
// languages. Its English stands in the page itself, for readers and search engines without script.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEXT, filesBySystem, megabytes, readerSystem } from './downloadPage.js';
import { readerLanguage } from './pageLanguage.js';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15';
assert.equal(readerSystem({ userAgent: MAC, maxTouchPoints: 0 }), 'macos');
assert.equal(readerSystem({ userAgent: MAC, maxTouchPoints: 5 }), 'iphone', 'an iPad says it is a Mac');
assert.equal(readerSystem({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)' }), 'iphone');
assert.equal(readerSystem({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 10 }), 'windows');
assert.equal(readerSystem({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }), 'linux');
assert.equal(readerSystem({ userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 10)' }), 'android');
assert.equal(readerSystem({}), 'macos');

const file = (os, type, variant = 'standard') => ({ os, type, variant, key: `${os}.${type}` });
const files = filesBySystem({ tag: 'v2.0.0', files: [file('linux', 'appimage', 'legacy'), file('linux', 'appimage'), file('macos', 'dmg'), file('windows', 'exe'), file('windows', 'pdb'), file('beos', 'zip')] });
assert.equal(files.linux.appimage.variant, 'standard');
assert.equal(files.linux.legacy.variant, 'legacy');
assert.equal(files.macos.dmg.key, 'macos.dmg');
assert.deepEqual(Object.keys(files.windows), ['exe'], 'only files the page has words for');
assert.throws(() => filesBySystem({ files: [file('macos', 'dmg')] }), /latest\.json/);
assert.throws(() => filesBySystem({ tag: 'v2.0.0', files: [] }), /latest\.json/);

assert.equal(megabytes(70705428), '71 MB');
assert.equal(megabytes(undefined), '');

assert.equal(readerLanguage('?lang=ja', 'zh-CN'), 'ja');
assert.equal(readerLanguage('?lang=fr', 'zh-CN'), 'zh');
assert.equal(readerLanguage('', 'fr-FR'), 'en');

const page = readFileSync(new URL('../../download.html', import.meta.url), 'utf8');
const plain = html => html.replaceAll('&amp;', '&');
const words = [...page.matchAll(/data-text="(\w+)"[^>]*>([^<]*)</g)];
assert(words.length > 20);
for (const [, key, english] of words) assert.equal(plain(english), TEXT.en[key], `${key} in download.html`);
for (const [lang, texts] of Object.entries(TEXT)) assert.deepEqual(Object.keys(texts).sort(), Object.keys(TEXT.en).sort(), lang);
for (const [, kind] of page.matchAll(/data-file="(\w+)"/g)) assert(TEXT.en[kind] && TEXT.en[`${kind}Suits`], kind);

const selectable = [...page.matchAll(/<option value="([a-z]+)" lang=/g)].map(match => match[1]);
assert.deepEqual(selectable.sort(), Object.keys(TEXT).sort());
for (const code of selectable) {
  assert.equal(readerLanguage('?lang=' + code, 'en', selectable), code);
  assert.equal(readerLanguage('', code + '-XX', selectable), code);
  for (const [key, original] of Object.entries(TEXT.en)) {
    const tokens = value => value.match(/\{\w+\}/g)?.sort() || [];
    assert.deepEqual(tokens(TEXT[code][key]), tokens(original), code + '.' + key);
  }
}
console.log('download page: systems, files of a release and language selection');
