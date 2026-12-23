import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  CJK_PUNCTUATION, FALLBACK_CODE_POINTS, LATIN_FACE, UI_FACES,
  collectUiText, cssContentText, formatCodePoint, htmlText, inRanges, planUiFaces, scriptText,
} from '../../../scripts/ui-font-glyphs.mjs';
import { readSourceCmaps } from '../../../scripts/build-ui-fonts.mjs';
import { hasNativePixelCode } from './nativePixelFontCoverage.js';

// Which characters the interface can show and which of its fonts draws them (#262): every
// character in the sources is in the Latin face, in the CJK face of its language, or on the
// short list that is left to the system. It reads the sources with the generator's own
// extraction module.

// ---- the pixel type of the film's edge marks (nativePixelFont.js) ----
// Its coverage table, over all of Unicode. Regenerate this fingerprint with the font.
const codes = [];
for (let code = 0; code <= 0x10ffff; code++) if (hasNativePixelCode(code)) codes.push(code);
assert.equal(codes.length, 36558);
assert.equal(createHash('sha256').update(codes.join(',')).digest('hex'),
  '4557ce6b1497ede6ee7623c84b7436023b6d03c7921d1163b39c1b83b2908b48');
for (const code of [-1, NaN, undefined, 32.1, 2 ** 32 + 32]) assert.equal(hasNativePixelCode(code), false);

// ---- the real sources ----
const known = await readSourceCmaps();
const problemsOf = entries => planUiFaces(entries, known).unexpected
  .map(({ code, sources }) => `${formatCodePoint(code)} is in none of the interface's fonts (${sources.join(', ')})`);
const entries = collectUiText();
const plan = planUiFaces(entries, known);
assert.deepEqual(problemsOf(entries), []);
assert.deepEqual([...plan.missing.keys()].filter(code => FALLBACK_CODE_POINTS.includes(code)), FALLBACK_CODE_POINTS,
  'every character left to the system is still used; drop one from FALLBACK_CODE_POINTS when the interface stops showing it');

const [sc, jp] = UI_FACES.map(face => plan.faces.find(entry => entry.id === face.id));
for (const face of [sc, jp]) {
  // Each covers its language and only draws what its source has: Latin, digits and signs are
  // National Park's in every language.
  assert.ok(face.codePoints.length > 600, 'the extraction found the texts');
  assert.ok(face.codePoints.every(code => known.cmaps[face.id].has(code)), face.family);
  assert.ok(face.codePoints.every(code => !known.latin.has(code) || CJK_PUNCTUATION.includes(code)), `${face.family} leaves Latin to ${LATIN_FACE.family}`);
  assert.ok(FALLBACK_CODE_POINTS.every(code => !inRanges(face.ranges, code)), `${face.family} does not claim what it does not have`);
}
for (const code of [0x41, 0x39, 0xd7, 0xb0, 0x2212]) assert.ok(known.latin.has(code), `${LATIN_FACE.family}: ${formatCodePoint(code)}`);

for (const char of '照片胶卷裁切') assert.ok(sc.codePoints.includes(char.codePointAt(0)), `${sc.family} ${char}`);
for (const char of '写真トリミング') assert.ok(jp.codePoints.includes(char.codePointAt(0)), `${jp.family} ${char}`);

// The stacks: the Latin face first, in Chinese and Japanese the one without the punctuation that
// fills a square there, and no Chinese face behind Japanese.
const css = readFileSync(new URL('../styles/base.css', import.meta.url), 'utf8');
const stack = selector => new RegExp(`(?:^|\\n)${selector.replace(/[()]/g, '\\$&')} \\{\\s*--type: ([^;]+);`).exec(css)?.[1] ?? '';
assert.match(css, /@import '\.\.\/assets\/fonts\/ui\/ui-fonts\.css';/);
assert.ok(stack(':root').startsWith(`'${LATIN_FACE.family}', '${sc.family}'`));
assert.ok(stack(':root:lang(zh)').startsWith(`'${LATIN_FACE.cjkFamily}', '${sc.family}'`));
assert.ok(stack(':root:lang(ja)').startsWith(`'${LATIN_FACE.cjkFamily}', '${jp.family}'`));
assert.ok(!stack(':root:lang(ja)').includes(sc.family) && !stack(':root:lang(zh-Hant)').includes(sc.family), 'neither Japanese nor Traditional Chinese is drawn with Simplified forms');
for (const selector of [':root', ':root:lang(zh)', ':root:lang(zh-Hant)', ':root:lang(ja)']) assert.match(stack(selector), /sans-serif$/, `${selector} ends with the system's type`);
console.log(`uiFontCoverage: ${entries.length} sources; SC ${sc.codePoints.length}, JP ${jp.codePoints.length} characters;`
  + ` left to the system ${FALLBACK_CODE_POINTS.map(formatCodePoint).join(' ')}`);

// ---- the check fails on each kind of mistake ----
const missingChar = '\u{2A6A5}'; // a CJK Extension B ideograph that no bundled face has
assert.ok(!known.latin.has(0x2a6a5) && Object.values(known.cmaps).every(cmap => !cmap.has(0x2a6a5)));
const failsWith = (label, mutated) => {
  const problems = problemsOf(mutated);
  assert.ok(problems.length > 0, `${label} must fail the coverage check`);
  return problems.join();
};
const replaced = (path, mutate) => {
  const text = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
  const changed = mutate(text);
  assert.notEqual(changed, text, path);
  return [...entries.filter(entry => entry.source !== path),
    ...Object.entries(scriptText(changed, path)).map(([locale, value]) => ({ source: path, locale, text: value }))];
};
assert.match(failsWith('an i18n.js string', replaced('src/app/i18n.js', text => text.replace(/(ja: \{\s*title: ")/, `$1${missingChar}`))), /U\+2A6A5.*i18n\.js \(ja\)/);
assert.match(failsWith('a studioText.js string', replaced('src/app/studioText.js', text => text.replace(/zh: '/, `zh: '${missingChar}`))), /studioText\.js \(zh\)/);
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const mutatedHtml = html.replace('>日本語</button>', `>日本語${missingChar}</button>`);
assert.notEqual(mutatedHtml, html);
failsWith('index.html text', [...entries, { source: 'index.html', locale: 'common', text: htmlText(mutatedHtml, 'index.html').common }]);
failsWith('index.html entity', [...entries, { source: 'index.html', locale: 'common', text: htmlText('<p>&#x2A6A5;</p>', 'index.html').common }]);
failsWith('a CSS content string', [...entries, { source: 'panels.css', locale: 'common', text: cssContentText('.x::after { content: "\\2A6A5"; }') }]);
assert.equal(cssContentText('a::before { content: "\\25B8 "; } b::after { content: \'▾\' }'), '▸\n▾', 'one whitespace ends a CSS hex escape');
console.log('uiFontCoverage: a character no font has fails the check, wherever it is written');
