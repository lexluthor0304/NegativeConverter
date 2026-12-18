// node negative2positive/src/analysis/edgeMarkingStyles.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  EDGE_MARKING_STYLES, EDGE_STYLE_IDS, EDGE_STYLE_MENU, EDGE_STYLE_LABEL_KEYS, EDGE_FILM_MENU, LEFT_OUT_BRANDS,
  applyEdgeMarkingStyle, edgeFilmFor, edgeFilmValue, parseEdgeFilmValue, edgeMarkingStyle, edgeStyleDx, edgeStyleCode, edgeStyleAnchor, edgeStyleForFilmName, edgeTextForFilmName, edgeTextForFrame,
  normalizeEdgeStyleId, resolveAutoEdgeStyle
} from './edgeMarkingStyles.js';
import { EDGE_GLYPH_SETS, hasEdgeGlyphs, rasterizeEdgeGlyph, edgeGlyphText } from './edgeGlyphs.js';

const here = new URL('.', import.meta.url).pathname;

// Every style is complete, and ids are unique.
const ids = EDGE_MARKING_STYLES.map((style) => style.id);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.equal(new Set(EDGE_STYLE_IDS).size, EDGE_STYLE_IDS.length);
assert.deepEqual([...EDGE_STYLE_MENU].sort(), [...EDGE_STYLE_IDS].sort(), 'the dropdown lists every id');
for (const style of EDGE_MARKING_STYLES) {
  for (const field of ['id', 'labelKey', 'text', 'stocks', 'letteringColor', 'dx', 'anchorPerf', 'dxGeometry', 'elements', 'alternates']) {
    assert.ok(style[field] !== undefined, `${style.id}.${field}`);
  }
  assert.match(style.letteringColor, /^#[0-9a-f]{6}$/);
  assert.ok(style.dx[0] >= 0 && style.dx[0] <= 126 && style.dx[1] >= 0 && style.dx[1] <= 15);
  assert.ok(style.elements.length > 0);
  for (const element of style.elements) {
    assert.ok(['number', 'halfNumber', 'label', 'code', 'text', 'dx', 'arrow', 'triangle', 'outlineArrow', 'stripes', 'keyNumber', 'barcode', 'dash'].includes(element.kind), element.kind);
    if (element.kind === 'stripes') {
      // Stripes are per stock: each listed stock has one, with sane geometry.
      for (const stripe of Object.values(style.stripes).flat()) {
        assert.ok(stripe.period > 0 && stripe.on[1] > stripe.on[0] && stripe.widthMm > 0 && Math.abs(stripe.offsetMm) < 1.4, style.id);
        assert.match(stripe.color, /^#[0-9a-f]{6}$/);
      }
      continue;
    }
    assert.ok(['top', 'bottom'].includes(element.edge));
    assert.ok(Number.isFinite(element.at));
    if (element.from) {
      // Every marking lies in the 5.49 mm band between the film edge and the picture.
      assert.ok(element.from[0] >= 0 && element.from[1] > element.from[0] && element.from[1] < 5.49, `${style.id} ${element.kind}`);
    }
    if (element.glyphs) assert.ok(EDGE_GLYPH_SETS[element.glyphs], element.glyphs);
  }
  // The style's own texts and suggestions are drawable in its letters.
  const textElement = style.elements.find((element) => element.kind === 'text' || element.kind === 'keyNumber');
  for (const text of [style.text, ...style.stocks, ...Object.values(style.alternates)].filter(Boolean)) {
    assert.ok(hasEdgeGlyphs(textElement.glyphs, text), `${style.id}: "${text}"`);
  }
}
assert.ok(EDGE_STYLE_LABEL_KEYS.auto && EDGE_STYLE_LABEL_KEYS.custom);

// The dropdown lists films: every stock of every style once, under a name of
// its own, and nothing that is not a stock.
{
  const films = EDGE_FILM_MENU.flatMap((group) => group.films);
  assert.equal(new Set(films.map((film) => film.value)).size, films.length, 'film values are unique');
  assert.equal(new Set(films.map((film) => film.name)).size, films.length, 'film names are unique');
  assert.equal(new Set(EDGE_FILM_MENU.map((group) => group.brand)).size, EDGE_FILM_MENU.length);
  for (const film of films) {
    assert.ok(edgeMarkingStyle(film.style)?.stocks.includes(film.text), `${film.name} is a stock of ${film.style}`);
    assert.equal(film.value, `${film.style}|${film.text}`);
    assert.ok(film.name.length > 3 && !/[<>&"]/.test(film.name), film.name);
  }
  for (const style of EDGE_MARKING_STYLES) {
    for (const stock of style.stocks) assert.equal(films.filter((film) => film.style === style.id && film.text === stock).length, 1, `${style.id}: "${stock}" is listed once`);
    if (style.stocks.length) assert.ok(style.stocks.includes(style.text), `${style.id}: its first text is one of its stocks`);
  }
  // A setting is shown as its film; a film chosen is its style and stock.
  assert.equal(edgeFilmFor('kodakColor', 'kodak portra 400 ').name, 'Kodak Portra 400');
  assert.equal(edgeFilmFor('kodakColor', 'MY ROLL'), null);
  assert.equal(edgeFilmFor('ilford', 'DELTA 100 PROFESSIONAL'), null, 'a stock of another style');
  assert.equal(edgeFilmValue('ilfordDelta', 'DELTA 3200 PROFESSIONAL'), 'ilfordDelta|DELTA 3200 PROFESSIONAL');
  assert.equal(edgeFilmValue('kodakColor', 'MY ROLL'), 'kodakColor|KODAK GC 400', 'a text of no stock: the style\'s first film');
  for (const id of ['auto', 'plain', 'custom']) assert.equal(edgeFilmValue(id, 'ANY'), id);
  assert.equal(edgeFilmValue('removed-style', ''), 'custom');
  assert.deepEqual(parseEdgeFilmValue('fujiColor|200'), { style: 'fujiColor', text: '200' });
  assert.deepEqual(parseEdgeFilmValue('auto'), { style: 'auto', text: null });
  assert.deepEqual(parseEdgeFilmValue('kodakColor'), { style: 'kodakColor', text: null }, 'a bare style id is still a style');
  assert.deepEqual(parseEdgeFilmValue('kodakColor|NOT A FILM'), { style: 'kodakColor', text: null });
  assert.deepEqual(parseEdgeFilmValue('nonsense|X'), { style: 'custom', text: null });
  for (const film of films) assert.deepEqual(parseEdgeFilmValue(edgeFilmValue(film.style, film.text)), { style: film.style, text: film.text });
  // Choosing a film puts in its own text and DX number; a style alone, its first film's.
  const ektar = applyEdgeMarkingStyle({}, 'kodakColor', 'KODAK EKTAR 100');
  assert.equal(ektar.text, 'KODAK EKTAR 100');
  assert.deepEqual([ektar.dx1, ektar.dx2], [95, 11]);
  const delta = applyEdgeMarkingStyle({}, 'ilfordDelta', 'DELTA 3200 PROFESSIONAL');
  assert.deepEqual([delta.text, delta.dx1, delta.dx2], ['DELTA 3200 PROFESSIONAL', 108, 10]);
  assert.equal(applyEdgeMarkingStyle({}, 'kodakColor').text, 'KODAK GC 400');
  assert.equal(applyEdgeMarkingStyle({}, 'kodakColor', 'DELTA 100 PROFESSIONAL').text, 'KODAK GC 400', 'a stock of another style is not put in');
  assert.equal(applyEdgeMarkingStyle({ text: 'KEEP' }, 'custom', 'KODAK EKTAR 100').text, 'KEEP');
  assert.equal(applyEdgeMarkingStyle({}, 'auto', 'KODAK EKTAR 100').text, '');
}

// Unknown ids are custom; the stored ids keep their names.
assert.equal(normalizeEdgeStyleId('kodakColor'), 'kodakColor');
assert.equal(normalizeEdgeStyleId('auto'), 'auto');
assert.equal(normalizeEdgeStyleId(undefined), 'custom');
assert.equal(normalizeEdgeStyleId('agfa'), 'custom');
assert.equal(normalizeEdgeStyleId('nonsense'), 'custom');
assert.equal(edgeMarkingStyle('custom'), null);
assert.equal(edgeMarkingStyle('auto'), null);

// Every stock the edge-text reader knows has an answer: a style, or one of the
// brands left out for want of evidence (they draw the border as before).
const readerSource = fs.readFileSync(`${here}filmEdgeText.js`, 'utf8');
const stocks = JSON.parse(readerSource.match(/const STOCKS = (\[[^\]]*\])/)[1].replace(/'/g, '"'));
assert.ok(stocks.length > 20);
const unbranded = [];
for (const stock of stocks) {
  const id = edgeStyleForFilmName(stock);
  if (id) assert.ok(edgeMarkingStyle(id), stock);
  else unbranded.push(stock);
}
assert.deepEqual(unbranded.sort(), [
  'LOMOGRAPHY', 'SUPERIA', 'SUPERIA 400', 'EKTACHROME'
].sort(), 'stocks without a style are exactly the brands left out');
assert.ok(LEFT_OUT_BRANDS.includes('LOMOGRAPHY') && !LEFT_OUT_BRANDS.includes('KODAK VISION3'));
assert.ok(!LEFT_OUT_BRANDS.includes('FOMAPAN'));
for (const name of ['Leica MONOPAN 50', 'Monopan50', 'MONOPAN-50', 'Leica Monopan 50 (135-36)']) {
  assert.equal(edgeStyleForFilmName(name), 'leicaMonopan');
  assert.equal(edgeTextForFilmName(name), 'LEICA MONOPAN 50');
}
for (const name of ['Leica M11', 'Leica M Monochrom', 'MONOPAN 500', 'Leica 50mm']) {
  assert.equal(edgeStyleForFilmName(name), null);
}
const leica = applyEdgeMarkingStyle({ dxEnabled: true }, 'leicaMonopan');
assert.equal(leica.dxEnabled, false);
assert.equal(leica.letteringColor, '#ffffff');
assert.equal(edgeFilmValue(leica.style, leica.text), 'leicaMonopan|LEICA MONOPAN 50');
assert.equal(edgeStyleForFilmName('Kodak ULTRA MAX 400 Film GC400'), 'kodakColor');
assert.equal(edgeStyleForFilmName('Kodak EKTAR 100'), 'kodakColor');
assert.equal(edgeStyleForFilmName('KODAK PORTRA 400'), 'kodakColor');
assert.equal(edgeStyleForFilmName('Kodak Tri-X 400'), 'kodakBw');
assert.equal(edgeStyleForFilmName('Kodak T-Max 400'), 'kodakBw');
assert.equal(edgeStyleForFilmName('Kodak Ektachrome E100'), 'kodakSlide');
assert.equal(edgeStyleForFilmName('Fujicolor Superia 200'), 'fujiColor');
assert.equal(edgeStyleForFilmName('Fujicolor Pro 400H'), 'fujiColor');
// C200 prints "200", Superia X-TRA 400 "S-400", each with its own stripes.
assert.equal(edgeStyleForFilmName('Fujifilm Superia X-TRA 400'), 'fujiColor');
assert.equal(edgeTextForFilmName('FUJICOLOR SUPERIA X-TRA 400 CH 4th color layer X-TRA400'), 'S-400');
assert.equal(edgeTextForFilmName('Fujicolor C200 135'), '200');
assert.equal(edgeStyleForFilmName('Fujicolor Superia X-tra 800'), null, 'X-TRA 800 was not seen');
assert.equal(edgeStyleForFilmName('AGFA AGFACOLOR HDC200'), null);
assert.equal(edgeStyleForFilmName('Kodak C200'), null);
for (const stock of ['200', 'S-400']) {
  const stripes = edgeMarkingStyle('fujiColor').stripes[stock];
  // One continuous line and lines on for four perforations of eight.
  assert.ok(stripes.some((stripe) => stripe.on[1] - stripe.on[0] === stripe.period), stock);
  assert.ok(stripes.some((stripe) => stripe.period === 8 && Math.abs(stripe.on[1] - stripe.on[0] - 4) < 1e-9), stock);
}
assert.equal(edgeTextForFilmName('Fujicolor Pro 400H'), 'PRO400H');
assert.deepEqual(Object.keys(edgeMarkingStyle('fujiColor').stripes).sort(), ['200', 'PRO400H', 'S-200', 'S-400']);
assert.equal(edgeTextForFilmName('Kodak Tri-X 400'), 'KODAK 400TX');
assert.equal(edgeTextForFilmName('Kodak T-Max 400'), 'KODAK 400-2TMY');
assert.equal(edgeTextForFilmName('Kodak Portra 800'), 'KODAK PORTRA 800-3');
assert.equal(edgeTextForFilmName('Kodak Gold 200'), 'KODAK GB 200-7');
assert.equal(edgeTextForFilmName('Kodak ColorPlus 200'), 'KODAK 200-8');
assert.equal(edgeTextForFrame(edgeMarkingStyle('kodakColor'), 'KODAK GB 200-7', 17), 'GB 200-7 KODAK');
assert.equal(edgeTextForFrame(edgeMarkingStyle('kodakColor'), 'KODAK PORTRA 400', 17), 'KODAK PORTRA 400');
assert.equal(edgeStyleForFilmName('Kodak Vision3 500T'), 'kodakVision3');
assert.equal(edgeStyleForFilmName('Ilford HP5 PLUS 400 HP5+ (black box)'), 'ilford');
assert.equal(edgeStyleForFilmName('Kentmere 400'), 'kentmere');
// Kentmere: 400 prints "K 400" on most rolls to 2026 (the default) and
// "KENTMERE PAN 400" on some (a stock), 200 "KENTMERE PAN 200", 100 "K 100".
assert.equal(edgeTextForFilmName('Kentmere Pan 400'), 'K 400');
assert.equal(edgeTextForFilmName('Kentmere 400'), 'K 400');
assert.equal(edgeMarkingStyle('kentmere').text, 'K 400');
assert.ok(edgeMarkingStyle('kentmere').stocks.includes('KENTMERE PAN 400'));
assert.equal(edgeTextForFilmName('Kentmere Pan 100'), 'K 100');
assert.equal(edgeTextForFilmName('Kentmere Pan 200'), 'KENTMERE PAN 200');
assert.equal(edgeStyleForFilmName('Kentmere 100'), 'kentmere');
assert.equal(edgeStyleForFilmName('KENTMERE'), 'kentmere');
{
  const k = edgeMarkingStyle('kentmere');
  assert.ok(k.stocks.includes('K 400') && k.stocks.includes('K 100') && k.stocks.includes('KENTMERE PAN 200'));
  // Two prints of the name: one text element each, chosen by the stock.
  const [short, long] = k.elements.filter((e) => e.kind === 'text');
  assert.ok(short.exceptStocks.includes('KENTMERE PAN 400') && long.onlyStocks.includes('KENTMERE PAN 200'));
  assert.ok(long.from[1] - long.from[0] > short.from[1] - short.from[0], 'the KENTMERE PAN letters are the bigger ones');
  // The emulsion code after the numbers that leave 2 over three (8, 11, 14, 17, 20, 26).
  const code = k.elements.find((e) => e.kind === 'code');
  assert.deepEqual([code.every, code.onNumber], [3, 2]);
  assert.equal(k.codes['K 100'], '5598-11');
}
// Kentmere 400 is Ilford's current layout without the DX code.
const kentmere = edgeMarkingStyle('kentmere');
assert.equal(kentmere.dxEnabled, false);
assert.ok(!kentmere.elements.some((e) => e.kind === 'dx'));
for (const kind of ['triangle', 'halfNumber']) {
  assert.equal(kentmere.elements.find((e) => e.kind === kind).at, edgeMarkingStyle('ilford').elements.find((e) => e.kind === kind).at, kind);
}
assert.equal(edgeStyleForFilmName('FUJICHROME PROVIA 100F RDP III Professional RDPIII'), 'fujiSlide');
assert.equal(edgeStyleForFilmName(''), null);

// What each film prints, where the references show it.
assert.equal(edgeTextForFilmName('Kodak ULTRA MAX 400 Film GC400'), 'KODAK GC 400');
assert.equal(edgeTextForFilmName('Kodak EKTAR 100'), 'KODAK EKTAR 100');
assert.equal(edgeTextForFilmName('FUJICHROME PROVIA 100F RDP III Professional RDPIII'), 'FUJI RDPIII');
assert.equal(edgeTextForFilmName('Ilford HP5 PLUS 400 HP5+ (white box)'), 'ILFORD HP5 PLUS');
// Pan F Plus, XP2 Super and Ortho Plus: Ilford's layout with their own prints.
{
  const ilfordStyle = edgeMarkingStyle('ilford');
  assert.equal(edgeTextForFilmName('Ilford Pan F Plus 50'), 'ILFORD PAN F PLUS');
  assert.equal(edgeTextForFilmName('Ilford XP2 Super 400'), 'ILFORD XP2 SUPER');
  assert.equal(edgeTextForFilmName('Ilford Ortho Plus 80'), 'ILFORD ORTHO PLUS');
  assert.equal(edgeStyleForFilmName('Ilford Ortho Plus 80'), 'ilford');
  assert.deepEqual(edgeStyleDx(ilfordStyle, 'ILFORD PAN F PLUS'), [109, 13]);
  assert.deepEqual(edgeStyleDx(ilfordStyle, 'ILFORD XP2 SUPER'), [110, 4]);
  assert.equal(edgeStyleCode(ilfordStyle, 'ILFORD PAN F PLUS'), '3879-11');
  assert.equal(edgeStyleCode(ilfordStyle, 'ILFORD ORTHO PLUS'), '4034-12');
  assert.ok(ilfordStyle.elements.filter((e) => e.kind === 'dx').every((e) => e.exceptStocks.includes('ILFORD ORTHO PLUS')));
  assert.equal(edgeTextForFilmName('Kentmere Pan 400 Film'), 'K 400', 'a Kentmere name is not Pan F');
  // SFX 200 (2013 and 2024 rolls): HP5 Plus's layout, DX 108-7 decoded on frame 12.
  assert.equal(edgeStyleForFilmName('Ilford SFX 200'), 'ilford');
  assert.equal(edgeTextForFilmName('Ilford SFX 200'), 'ILFORD SFX 200');
  assert.deepEqual(edgeStyleDx(ilfordStyle, 'ILFORD SFX 200'), [108, 7]);
  assert.equal(edgeStyleCode(ilfordStyle, 'ILFORD SFX 200'), '5159-12');
}
// Lucky SHD 100: the name every frame, the number and a plain "nA", no DX.
{
  const lucky = edgeMarkingStyle('luckyShd');
  assert.equal(edgeStyleForFilmName('Lucky SHD 100'), 'luckyShd');
  assert.equal(edgeTextForFilmName('Lucky SHD100'), 'LUCKY SHD100 NEW');
  assert.equal(edgeStyleForFilmName('Lucky SHD 400'), null, 'SHD 400 prints another layout');
  assert.equal(lucky.dxEnabled, false);
  assert.deepEqual(lucky.elements.map((e) => e.kind), ['text', 'number', 'halfNumber']);
  assert.ok(EDGE_STYLE_MENU.includes('luckyShd'));
}
// Lomography Color Negative 100 and 800 (current print, Kodak's printer):
// "100-2" every frame, "CN 800-1" turned round after odd numbers.
{
  const lomo = edgeMarkingStyle('lomography');
  assert.equal(edgeStyleForFilmName('Lomography Color Negative 100'), 'lomography');
  assert.equal(edgeTextForFilmName('Lomography Color Negative 800 CN800'), 'CN 800-1');
  assert.equal(edgeStyleForFilmName('Lomography Color Negative 400 CN400'), null, 'CN 400 not settled');
  assert.equal(edgeStyleForFilmName('Lomography Lady Grey 400'), null);
  assert.equal(edgeTextForFrame(lomo, 'CN 800-1', 16), 'CN 800-1');
  assert.equal(edgeTextForFrame(lomo, 'CN 800-1', 17), '800-1 CN');
  assert.equal(edgeTextForFrame(lomo, '100-2', 17), '100-2');
  assert.deepEqual(edgeStyleDx(lomo, 'CN 800-1'), [87, 10]);
  assert.equal(edgeTextForFilmName('Kodak Portra 160'), 'KODAK PORTRA 160');
}
// Older Kodak prints: Kodacolor Gold 200's "GOLD 200-6" / "200-6 KODAK";
// Gold 400 and Max 400 print Ultra Max's "KODAK GC 400".
{
  const kodak = edgeMarkingStyle('kodakColor');
  assert.equal(edgeTextForFilmName('Kodak Kodacolor Gold 200'), 'GOLD 200-6');
  assert.equal(edgeTextForFilmName('Kodak Gold 200'), 'KODAK GB 200-7');
  assert.equal(edgeTextForFrame(kodak, 'GOLD 200-6', 16), 'GOLD 200-6');
  assert.equal(edgeTextForFrame(kodak, 'GOLD 200-6', 15), '200-6 KODAK');
  assert.equal(edgeTextForFilmName('Kodak Gold 400'), 'KODAK GC 400');
  assert.equal(edgeStyleForFilmName('Kodak Max 400'), 'kodakColor');
  assert.equal(edgeTextForFilmName('Kodak Max 400'), 'KODAK GC 400');
  assert.equal(edgeStyleForFilmName('Kodak T-Max 400'), 'kodakBw');
}
// Agfa Vista 200's and 400's last print (coated by Fujifilm): its own style,
// "200N" / "400N", each stock with its own codes and stripes.
assert.equal(edgeStyleForFilmName('Agfa Vista plus 200'), 'agfaVista');
assert.equal(edgeTextForFilmName('AGFA VISTA 200'), '200N');
assert.equal(edgeStyleForFilmName('Agfa Vista plus 400'), 'agfaVista');
assert.equal(edgeTextForFilmName('AgfaPhoto Vista Plus 400'), '400N');
{
  const vista = edgeMarkingStyle('agfaVista');
  assert.deepEqual(edgeStyleDx(vista, '400N'), [39, 4]);
  assert.equal(edgeStyleCode(vista, '400N'), 'H74');
  // One roll code per roll: the newest without a seed, the seed's choice otherwise.
  assert.equal(edgeStyleCode(vista, '200N'), 'C80');
  assert.equal(edgeStyleCode(vista, '200N', 'b'), 'C63');
  assert.equal(edgeStyleCode(vista, '200N', 'b'), edgeStyleCode(vista, '200n ', 'b'));
  assert.equal(edgeStyleCode(vista, 'NONE', 'b'), '');
  const label = (value) => vista.elements.find((e) => e.value === value);
  assert.deepEqual([label('CA24').onlyStocks, label('CH25').onlyStocks], [['200N'], ['400N']]);
  // Superia X-TRA 400's stripes: a continuous green line, a red band on four perforations of eight.
  assert.deepEqual(vista.stripes['400N'].map((stripe) => stripe.on[1] - stripe.on[0]), [8, 4]);
}
{
  const vista = edgeMarkingStyle('agfaVista');
  assert.deepEqual(vista.dx, [39, 1], 'DX decoded from a Vista 200 roll');
  assert.ok(!vista.elements.some((e) => e.edge === 'top' && e.kind === 'number'), 'no frame numbers on the text edge');
  assert.equal(vista.elements.find((e) => e.kind === 'label').every, 4);
  assert.equal(vista.stripes['200N'].length, 3);
}
// Rollei RPX: Harman's layout with its own wording and a serifed I.
assert.equal(edgeStyleForFilmName('Rollei RPX 400'), 'rolleiRpx');
assert.equal(edgeTextForFilmName('Rollei RPX 100'), 'ROLLEI RPX 100');
// Rollei's films not made by Harman: their own style, the name and code on cycles of their own.
assert.equal(edgeStyleForFilmName('Rollei RPX 25'), 'rolleiRetro');
assert.equal(edgeTextForFilmName('Rollei RPX 25'), 'ROLLEI RPX 25');
assert.equal(edgeStyleForFilmName('Rollei Retro 400S'), 'rolleiRetro');
assert.equal(edgeTextForFilmName('Rollei Superpan 200'), 'ROLLEI SUPERPAN 200');
assert.equal(edgeStyleForFilmName('Rollei Retro 80S'), null, 'Retro 80S prints the older layout, not drawn');
{
  const retro = edgeMarkingStyle('rolleiRetro');
  assert.deepEqual(retro.elements.filter((e) => e.cyclePerf).map((e) => [e.kind, e.cyclePerf]), [['code', 28], ['text', 14]]);
  assert.equal(edgeStyleCode(retro, 'ROLLEI RETRO 400S'), '8054');
  assert.ok(hasEdgeGlyphs('grotesk', 'ROLLEI SUPERPAN 200 5021'));
}
assert.ok(hasEdgeGlyphs('harmanSerif', 'ROLLEI RPX 400 3205-11'));
// Fujifilm Acros II: Harman's layout, "FUJI 100 ACROS Ⅱ" with a roman two.
assert.equal(edgeStyleForFilmName('Fujifilm Neopan 100 Acros II'), 'fujiAcros');
assert.equal(edgeTextForFilmName('Fujifilm Neopan 100 Acros II'), 'FUJI 100 ACROS II');
assert.equal(edgeGlyphText('grid', 'FUJI 100 ACROS II'), 'FUJI 100 ACROS Ⅱ');
assert.equal(edgeGlyphText('grid', 'FUJI RDPIII'), 'FUJI RDPⅢ');
assert.ok(hasEdgeGlyphs('grid', 'FUJI 100 ACROS II'));
// Each Delta stock draws its own DX number (decoded from the bars).
{
  const delta = edgeMarkingStyle('ilfordDelta');
  assert.deepEqual(edgeStyleDx(delta, 'DELTA 100 PROFESSIONAL'), [109, 15]);
  assert.deepEqual(edgeStyleDx(delta, 'delta 3200 professional'), [108, 10]);
  assert.deepEqual(edgeStyleDx(delta, 'DELTA 400 PROFESSIONAL'), [109, 8]);
  assert.deepEqual(edgeStyleDx(delta, 'MY ROLL'), delta.dx, 'other text: the style default');
  assert.deepEqual(edgeStyleDx(edgeMarkingStyle('ilford'), 'ILFORD FP4 PLUS'), [109, 12], 'FP4 Plus decoded');
  assert.deepEqual(edgeStyleDx(edgeMarkingStyle('ilford'), 'ILFORD HP5 PLUS'), [109, 9], 'HP5 Plus decoded');
  assert.deepEqual(edgeStyleDx(edgeMarkingStyle('kodakColor'), 'KODAK PORTRA 400'), [95, 7], 'a style without per-stock numbers');
}
// DX codes as each printer sets them: Fujifilm's wider modules (0.455 mm)
// than Kodak's (0.405), Harman's 0.424; stocks with their own decoded numbers.
assert.equal(edgeMarkingStyle('fujiColor').dxGeometry.moduleMm, 0.455);
assert.equal(edgeMarkingStyle('agfaVista').dxGeometry.moduleMm, 0.455);
assert.equal(edgeMarkingStyle('ilford').dxGeometry.moduleMm, 0.415);
assert.equal(edgeMarkingStyle('ilford').dxGeometry.barFill, undefined, 'HP5 bars run together into blocks');
assert.equal(edgeMarkingStyle('ilfordDelta').dxGeometry.moduleMm, 0.424);
assert.equal(edgeMarkingStyle('kodakColor').dxGeometry.moduleMm, 0.405);
assert.deepEqual(edgeStyleDx(edgeMarkingStyle('fujiColor'), 'S-200'), [39, 1], 'Superia 200 decoded');
assert.deepEqual(edgeStyleDx(edgeMarkingStyle('fujifilmUs'), 'FUJI 400'), [95, 7], 'Fujifilm 400 decoded');
assert.deepEqual([applyEdgeMarkingStyle({}, 'fujiColor').dx1, applyEdgeMarkingStyle({}, 'fujiColor').dx2], [39, 1], 'choosing a style puts in its default stock\'s DX');
// A stock that prints its code elsewhere: C200's "200" 2.01 perforations after the number.
assert.equal(edgeMarkingStyle('fujiColor').elements.find((e) => e.kind === 'text').atByStock['200'], 2.01);
// Harman's printer: the stepped wedge with a needle on every film it prints,
// and the emulsion code's "-11" printed smaller.
for (const id of ['ilford', 'ilfordDelta', 'kentmere', 'agfaApx', 'cineStill', 'rolleiRpx', 'fujiAcros']) {
  const wedge = edgeMarkingStyle(id).elements.find((e) => e.kind === 'triangle');
  assert.ok(wedge.steps.length === 5 && wedge.steps[0] === 1 && wedge.steps.at(-1) < 0.2, id);
  const code = edgeMarkingStyle(id).elements.find((e) => e.kind === 'code');
  if (code) assert.ok(code.suffixScale > 0.6 && code.suffixScale < 0.8, id);
}
// Fujicolor's numbers are the big ones the film prints (cap about 1.45 mm on
// the text edge, 1.5 mm on the DX edge).
{
  const fc = edgeMarkingStyle('fujiColor');
  const [top, bottom] = ['top', 'bottom'].map((edge) => fc.elements.find((e) => e.kind === 'number' && e.edge === edge));
  assert.ok(top.from[1] - top.from[0] > 1.4 && bottom.from[1] - bottom.from[0] > 1.4);
}
// Agfa Vista 200's text edge repeats every four numbers: the roll code after
// 2, 6, ..., "CA24" after 0, 4, ..., the roll length after 3, 7, ....
{
  const vista = edgeMarkingStyle('agfaVista');
  const on = (kind, value) => vista.elements.filter((e) => e.kind === kind && (value === undefined || e.value === value)).map((e) => [e.every, e.onNumber]);
  assert.deepEqual(on('code'), [[4, 2]]);
  assert.deepEqual(on('label', 'CA24'), [[4, 0]]);
  assert.deepEqual(on('label', '36'), [[4, 3]]);
}
// Delta prints its own line on a cycle of three frames (ilfordDelta).
assert.equal(edgeStyleForFilmName('Ilford Delta 400 Pro D400'), 'ilfordDelta');
assert.equal(edgeStyleForFilmName('ILFORD DELTA 3200 PROFESSIONAL'), 'ilfordDelta');
assert.equal(edgeStyleForFilmName('DELTA'), 'ilfordDelta');
assert.equal(edgeTextForFilmName('Ilford Delta 400 Pro D400'), 'DELTA 400 PROFESSIONAL');
assert.equal(edgeTextForFilmName('Ilford Delta 100 Professional'), 'DELTA 100 PROFESSIONAL');
assert.equal(edgeTextForFilmName('Ilford Delta 3200'), 'DELTA 3200 PROFESSIONAL');
assert.ok(!edgeMarkingStyle('ilford').stocks.some((stock) => stock.includes('DELTA')));
{
  const delta = edgeMarkingStyle('ilfordDelta');
  const hp5 = edgeMarkingStyle('ilford');
  // The DX edge is HP5 Plus's: the same marks at the same places.
  for (const kind of ['triangle', 'halfNumber', 'number']) {
    assert.deepEqual(delta.elements.filter((e) => e.kind === kind).map((e) => e.at), hp5.elements.filter((e) => e.kind === kind).map((e) => e.at), kind);
  }
  // The frame's DX code at the same place; HP5's half-frame code measured on
  // its own rolls (3.96-3.99 perforations on), Delta's not re-measured.
  assert.equal(delta.elements.find((e) => e.kind === 'dx' && !e.half).at, hp5.elements.find((e) => e.kind === 'dx' && !e.half).at);
  // The text edge: the line after numbers divisible by three, "ILFORD" and the code two numbers on.
  assert.ok(delta.elements.filter((e) => e.kind === 'text').every((e) => e.every === 3 && e.onNumber === 0));
  assert.ok(delta.elements.filter((e) => e.kind === 'label' || e.kind === 'code').every((e) => e.every === 3 && e.onNumber === 2));
  assert.deepEqual(delta.dx, [109, 8], 'DX decoded from a Delta 400 roll');
  assert.equal(delta.codes['DELTA 400 PROFESSIONAL'], '3446-11');
}
// Ilford current production: DX code, a wedge before "nA", the emulsion code after the text.
const ilford = edgeMarkingStyle('ilford');
assert.equal(ilford.dxEnabled, true);
assert.ok(ilford.elements.some((element) => element.kind === 'dx') && ilford.elements.some((element) => element.kind === 'triangle'));
assert.equal(edgeStyleCode(ilford, 'ILFORD HP5 PLUS'), '5051-11', 'without a roll, the first code');
// Codes read on several rolls: one per roll, every frame of it the same.
assert.deepEqual(ilford.codes['ILFORD HP5 PLUS'], ['5051-11', '4133-12', '5166-12']);
{
  const kent = edgeMarkingStyle('kentmere');
  assert.equal(edgeStyleCode(kent, 'K 400'), '4552-11');
  assert.equal(edgeStyleCode(kent, 'KENTMERE PAN 400'), '4715-12');
  const picked = new Set(['roll A 2025', 'roll B 2026', 'roll C', 'roll D', 'roll E', 'roll F', 'roll G', 'roll H'].map((seed) => edgeStyleCode(kent, 'K 400', seed)));
  assert.ok(picked.size >= 3 && [...picked].every((code) => kent.codes['K 400'].includes(code)));
  assert.equal(edgeStyleCode(kent, 'K 400', 'roll A 2025'), edgeStyleCode(kent, 'K 400', 'roll A 2025'));
}
assert.equal(ilford.letteringColor, '#ffffff');
// Kodak black-and-white and slide films print no DX code.
for (const id of ['kodakBw', 'kodakSlide']) assert.ok(!edgeMarkingStyle(id).elements.some((element) => element.kind === 'dx'), id);
// A 5 is open on its left between the stem and the bowl (it must not read as
// a 6 at a dozen pixels): somewhere in the left column between 0.45 and 0.75
// of the height a 5 shows film where a 6 is solid ink, in every set.
for (const set of ['grotesk', 'grid']) {
  const leftColumnMin = (char) => {
    const g = rasterizeEdgeGlyph(set, char, { capPx: 40, stroke: 0.28 });
    const x = g.originX + Math.round(g.advance * 0.1);
    let min = 1;
    for (let y = Math.round(40 * 0.45); y <= Math.round(40 * 0.75); y++) min = Math.min(min, g.mask[(g.originY + y) * g.width + x]);
    return min;
  };
  assert.ok(leftColumnMin('6') > 0.5 && leftColumnMin('5') < 0.2, `${set}: 5 and 6 differ on the left (${leftColumnMin('5')} vs ${leftColumnMin('6')})`);
}
// The grid 3 (Fujicolor, Harman, Delta, Vista numbers), as on the film: a
// middle bar thinner than the top and bottom bars and counters tall enough
// to stay open at a preview's dozen pixels, so it reads as a 3, not a
// mirrored E; an 8 and a 9 stay closed on the left above the middle.
for (const capPx of [13, 20, 40]) {
  const g = rasterizeEdgeGlyph('grid', '3', { capPx, stroke: 0.25 });
  const column = (fx) => Array.from({ length: capPx }, (_, y) => g.mask[(g.originY + y) * g.width + g.originX + Math.round(g.advance * fx)]);
  const runs = (values) => { const out = []; let run = 0; for (const v of values) { if (v >= 0.5) run++; else if (run) { out.push(run); run = 0; } } if (run) out.push(run); return out; };
  const [top, middle, bottom] = runs(column(0.6));
  assert.ok(capPx < 20 ? middle <= top && middle <= bottom : middle < top && middle < bottom, `grid 3 middle bar thinner than its top and bottom at ${capPx} px (${top}/${middle}/${bottom})`);
  const counter = column(0.6).slice(Math.round(capPx * 0.15), Math.round(capPx * 0.5)).filter((v) => v < 0.3).length;
  assert.ok(counter >= Math.max(2, capPx * 0.13), `grid 3 upper counter open at ${capPx} px (${counter} rows)`);
  const leftOpen = (char, from, to) => {
    const r = rasterizeEdgeGlyph('grid', char, { capPx, stroke: 0.25 });
    const x = r.originX + Math.max(1, Math.round(r.advance * 0.12));
    let min = 1;
    for (let y = Math.round(capPx * from); y <= Math.round(capPx * to); y++) min = Math.min(min, r.mask[(r.originY + y) * r.width + x]);
    return min;
  };
  assert.ok(leftOpen('3', 0.5, 0.5) < 0.3, `grid 3 open on the left at ${capPx} px`);
  assert.ok(leftOpen('8', 0.3, 0.7) > 0.5 && leftOpen('9', 0.25, 0.4) > 0.5, `grid 8 and 9 closed on the left at ${capPx} px`);
}
// Fujifilm's round digits at the sizes the Studio preview draws them (a
// contact sheet's 13 px, a preview's 22 px) and at 40 px: a 6 open at its
// upper right where an 8 is closed, a 9 open at its lower left, a 2 open on
// the left at mid height, a 0 with an open counter.
for (const capPx of [13, 22, 40]) {
  const column = (char, fx, from, to) => {
    const g = rasterizeEdgeGlyph('grid', char, { capPx, stroke: 0.24 });
    const x = g.originX + Math.round(g.advance * fx);
    let min = 1, max = 0;
    for (let y = Math.round(capPx * from); y <= Math.round(capPx * to); y++) { const v = g.mask[(g.originY + y) * g.width + x]; min = Math.min(min, v); max = Math.max(max, v); }
    return { min, max };
  };
  assert.ok(column('6', 0.88, 0.2, 0.36).min < 0.2 && column('8', 0.88, 0.2, 0.36).min > 0.8, `grid 6 open at the upper right, 8 closed, at ${capPx} px`);
  assert.ok(column('9', 0.12, 0.64, 0.8).min < 0.2 && column('8', 0.12, 0.64, 0.8).min > 0.8, `grid 9 open at the lower left, 8 closed, at ${capPx} px`);
  assert.ok(column('2', 0.12, 0.45, 0.62).min < 0.2, `grid 2 open on the left at ${capPx} px`);
  assert.ok(column('0', 0.5, 0.35, 0.65).max < 0.2 && column('8', 0.5, 0.45, 0.55).min > 0.8, `grid 0 open in the middle, 8 barred, at ${capPx} px`);
}
// Fujichrome's angular digits (Velvia 50 2011, Velvia 100 2015) at the
// number weight: the same openings as Fujicolor's round ones.
for (const capPx of [13, 22, 40]) {
  const column = (char, fx, from, to) => {
    const g = rasterizeEdgeGlyph('gridChrome', char, { capPx, stroke: 0.24, widthScale: 1.05 });
    const x = g.originX + Math.round(g.advance * fx);
    let min = 1, max = 0;
    for (let y = Math.round(capPx * from); y <= Math.round(capPx * to); y++) { const v = g.mask[(g.originY + y) * g.width + x]; min = Math.min(min, v); max = Math.max(max, v); }
    return { min, max };
  };
  assert.ok(column('6', 0.88, 0.2, 0.36).min < 0.2 && column('8', 0.88, 0.2, 0.36).min > 0.8, `gridChrome 6 open at the upper right, 8 closed, at ${capPx} px`);
  assert.ok(column('9', 0.12, 0.64, 0.8).min < 0.2, `gridChrome 9 open at the lower left at ${capPx} px`);
  assert.ok(column('2', 0.12, 0.45, 0.62).min < 0.2, `gridChrome 2 open on the left at ${capPx} px`);
  assert.ok(column('6', 0.5, 0.55, 0.75).min < 0.2 && column('9', 0.5, 0.25, 0.45).min < 0.2, `gridChrome 6 and 9 bowls open at ${capPx} px`);
}
assert.equal(edgeStyleForFilmName('Bergger Pancro 400'), 'bergger');
assert.equal(edgeTextForFilmName('Bergger Pancro 400'), 'BERGGER Pancro400');
assert.equal(edgeStyleCode(edgeMarkingStyle('bergger'), 'BERGGER Pancro400'), '4013-12');
// Bergger's lower case: as wide as the capitals, an x-height of 0.70 of the cap.
for (const char of 'ancro') {
  const g = rasterizeEdgeGlyph('grotesk', char, { capPx: 40, stroke: 0.17, widthScale: 0.88 });
  let top = g.height;
  for (let y = 0; y < g.height && top === g.height; y++) for (let x = 0; x < g.width; x++) if (g.mask[y * g.width + x] > 0.5) { top = y; break; }
  assert.ok(Math.abs(top - g.originY - 12) <= 1.5, `grotesk ${char}: x-height 0.70 of the cap (top at ${top - g.originY} px of 40)`);
}
assert.equal(edgeTextForFilmName('Kodak Pro Image 100'), 'KODAK PRO 100');
assert.equal(edgeStyleForFilmName('Kodak Pro Image 100'), 'kodakColor');
assert.equal(edgeTextForFilmName('Kodak T-Max P3200'), 'KODAK P3200TMZ');
assert.equal(edgeStyleForFilmName('Kodak T-Max P3200'), 'kodakBw');
assert.equal(edgeTextForFilmName('Kodak Elite Chrome Extra Color 100'), 'KODAK EBX');
assert.equal(edgeTextForFilmName('Kodak Elite Chrome 200'), 'KODAK ED-3');
assert.equal(edgeTextForFilmName('Kodak Elite Chrome 100'), 'KODAK EB-3');
assert.equal(edgeStyleForFilmName('Kodak Elite Chrome Extra Color 100'), 'kodakSlide');
assert.equal(edgeTextForFilmName('Fujichrome Velvia 50'), 'FUJI RVP50');
assert.equal(edgeTextForFilmName('Fujichrome Velvia 100 Professional'), 'FUJI RVP100');
assert.notEqual(edgeTextForFilmName('Fujichrome Velvia 100F'), 'FUJI RVP100', 'Velvia 100F is another film');
assert.equal(edgeStyleAnchor(edgeMarkingStyle('fujiSlide'), 'FUJI RVP50'), 0.1);
assert.equal(edgeStyleAnchor(edgeMarkingStyle('fujiSlide'), 'FUJI RDPIII'), 0.65);
// Harman's number 3 at the number weight (Phoenix 200 2025): arms to about
// a fifth of the height, so both counters are open on the left; the middle
// bar starts well in from the left. Its U has a flat bottom (HP5 Plus 2021
// "PLUS"), not the grid set's V-like chamfers.
for (const capPx of [13, 22, 40]) {
  const g = rasterizeEdgeGlyph('harman', '3', { capPx, stroke: 0.19 });
  const at = (fx, fy) => g.mask[(g.originY + Math.min(capPx - 1, Math.round(capPx * fy))) * g.width + g.originX + Math.round(g.advance * fx)];
  assert.ok(at(0.12, 0.38) < 0.3 && at(0.12, 0.62) < 0.3, `harman 3 open on the left above and below the middle at ${capPx} px`);
  assert.ok(at(0.2, 0.5) < 0.3 && at(0.7, 0.5) > 0.7, `harman 3 middle bar from the right, clear of the left at ${capPx} px`);
}
{
  const u = rasterizeEdgeGlyph('harman', 'U', { capPx: 40, stroke: 0.12 });
  const bottom = (fx) => u.mask[(u.originY + 38) * u.width + u.originX + Math.round(u.advance * fx)];
  assert.ok(bottom(0.25) > 0.7 && bottom(0.75) > 0.7, 'harman U: a flat bottom');
}
// Harman's 1: the stem at the middle, a short flag, a foot (Kentmere K 100 2025).
{
  const g = rasterizeEdgeGlyph('harman', '1', { capPx: 40, stroke: 0.17 });
  const at = (fx, fy) => g.mask[(g.originY + Math.round(40 * fy)) * g.width + g.originX + Math.round(g.advance * fx)];
  assert.ok(at(0.5, 0.6) > 0.8 && at(0.1, 0.97) > 0.8 && at(0.9, 0.97) > 0.8, 'stem and foot');
  assert.ok(at(0.12, 0.45) < 0.2, 'the flag ends above the middle');
}
assert.equal(edgeTextForFilmName('Kodak Portra 400'), 'KODAK PORTRA 400');
assert.equal(edgeTextForFilmName('Ilford FP4 Plus'), 'ILFORD FP4 PLUS');
assert.equal(edgeTextForFilmName('Kodak Gold Ultra 400 Film, GC135-36C-5'), 'KODAK GOLD ULTRA 400');

// Ultra Max turns its text round on odd frames (frames 21, 31 and 35 of the
// reference strips print "GC 400 KODAK", 30 and 36 "KODAK GC 400"); Ektar does not.
const kodak = edgeMarkingStyle('kodakColor');
assert.equal(edgeTextForFrame(kodak, 'KODAK GC 400', 31), 'GC 400 KODAK');
assert.equal(edgeTextForFrame(kodak, 'KODAK GC 400', 36), 'KODAK GC 400');
assert.equal(edgeTextForFrame(kodak, 'KODAK EKTAR 100', 31), 'KODAK EKTAR 100');
// Provia: "FUJI RDPⅢ" after frames 9, 11 and 35, "RDPⅢ-043" after 10 and 34.
const fuji = edgeMarkingStyle('fujiSlide');
assert.equal(edgeTextForFrame(fuji, 'FUJI RDPIII', 9), 'FUJI RDPIII');
assert.equal(edgeTextForFrame(fuji, 'FUJI RDPIII', 10), 'RDPIII-043');
assert.equal(edgeGlyphText('grid', 'FUJI RDPIII-043'), 'FUJI RDPⅢ-043');

// Fomapan (current print): a number every four perforations, no DX, no
// "A"; the name, speed and batch number once every 24 numbers, each from
// the number that leaves 3, the speed and batch digits at a fixed pitch.
const foma = edgeMarkingStyle('fomapan');
assert.equal(edgeStyleForFilmName('Foma Fomapan 400 ProfiLine Action T400'), 'fomapan');
assert.equal(edgeStyleForFilmName('Fomapan 100 Classic'), 'fomapan');
assert.equal(edgeStyleForFilmName('Foma Retropan 320'), null);
assert.equal(edgeTextForFilmName('Foma Fomapan 400 ProfiLine Action T400'), 'FOMAPAN 400');
assert.equal(edgeTextForFilmName('Fomapan 100 Classic'), 'FOMAPAN 100');
assert.equal(resolveAutoEdgeStyle({ filmNames: ['FOMAPAN'] }).style, 'fomapan');
assert.equal(foma.numberEvery, 4);
assert.equal(foma.dxEnabled, false);
assert.ok(!foma.elements.some((element) => ['dx', 'halfNumber', 'arrow', 'triangle'].includes(element.kind)));
for (const element of foma.elements.filter((e) => e.edge === 'top' && !e.onlyStocks)) assert.deepEqual([element.every, element.onNumber], [24, 3]);
assert.deepEqual(foma.elements.filter((e) => e.pitchPerf && !e.onlyStocks).map((e) => e.pitchPerf), [1.04, 1.65]);
// Fomapan 200 keeps its own print (2013-2026 rolls): numbers 3.5 and 4.5
// perforations apart in turn, the name, speed and batch every 40 perforations.
const foma200 = foma.elements.filter((e) => e.onlyStocks?.includes('FOMAPAN 200'));
assert.ok(foma.elements.filter((e) => !e.onlyStocks).every((e) => e.exceptStocks?.includes('FOMAPAN 200')));
assert.deepEqual(foma200.map((e) => e.kind), ['number', 'text', 'text', 'code']);
assert.ok(foma200.filter((e) => e.edge === 'top').every((e) => e.cyclePerf === 40));
assert.deepEqual(foma200.filter((e) => e.pitchPerf).map((e) => e.pitchPerf), [0.705, 0.71, 2.03]);
assert.equal(foma.oddNumberShiftByStock['FOMAPAN 200'], -0.5);
assert.equal(edgeStyleAnchor(foma, 'FOMAPAN 200'), 1.64);
assert.equal(edgeStyleCode(foma, 'FOMAPAN 200'), '0123');
assert.equal(edgeTextForFilmName('Fomapan 200 Creative'), 'FOMAPAN 200');
assert.equal(foma.codes['FOMAPAN 100'], '0216');
assert.equal(applyEdgeMarkingStyle({}, 'fomapan').dxEnabled, false);

// AgfaPhoto APX (Harman's print): the number on both edges, the name and
// the emulsion code taking turns, a wedge with a needle before "nA", no DX.
const apx = edgeMarkingStyle('agfaApx');
assert.equal(edgeStyleForFilmName('AgfaPhoto APX 100 (New)'), 'agfaApx');
assert.equal(edgeTextForFilmName('AgfaPhoto APX 400 (New Emulsion on box)'), 'AGFAPHOTO APX 400');
assert.equal(edgeStyleForFilmName('AGFA APX 100 Professional AGFAPAN'), null, 'the old Agfa APX print is not this one');
assert.equal(apx.dxEnabled, false);
assert.ok(!apx.elements.some((element) => element.kind === 'dx'));
assert.deepEqual(apx.elements.filter((e) => e.kind === 'number').map((e) => e.edge).sort(), ['bottom', 'top']);
assert.equal(apx.elements.find((e) => e.kind === 'text').parity, 'odd');
assert.equal(apx.elements.find((e) => e.kind === 'code').parity, 'even');
assert.ok(apx.elements.find((e) => e.kind === 'triangle').steps.at(-1) < 0.2, 'the wedge ends in a needle');
// The same printer as Ilford's: the same wedge and "nA" places.
for (const kind of ['triangle', 'halfNumber']) {
  assert.ok(Math.abs(apx.elements.find((e) => e.kind === kind).at - ilford.elements.find((e) => e.kind === kind).at) < 0.05, kind);
}

// Elite Chrome 100 prints "KODAK EB-3" in Ektachrome's places.
assert.equal(edgeStyleForFilmName('Kodak Elite Chrome 100'), 'kodakSlide');
assert.equal(edgeTextForFilmName('Kodak Elite Chrome 100'), 'KODAK EB-3');
assert.ok(edgeMarkingStyle('kodakSlide').stocks.includes('KODAK EB-3'));

// Fujifilm 200/400 (made in the USA): Kodak's numbering, "FUJI 200"/"FUJI 400" in light letters.
const fujiUs = edgeMarkingStyle('fujifilmUs');
assert.equal(edgeStyleForFilmName('Fujifilm 400'), 'fujifilmUs');
assert.equal(edgeTextForFilmName('Fujifilm 200'), 'FUJI 200');
assert.equal(edgeStyleForFilmName('Fujicolor Pro 400H'), 'fujiColor', 'Pro 400H is not the US-made film');
assert.equal(edgeStyleForFilmName('FUJIFILM 400H'), null);
assert.ok(!fujiUs.stripes);
for (const element of fujiUs.elements.filter((e) => ['dx', 'arrow', 'halfNumber'].includes(e.kind))) {
  assert.ok(edgeMarkingStyle('kodakColor').elements.some((k) => k.kind === element.kind && k.at === element.at && k.edge === element.edge), `${element.kind} at Kodak's place`);
}

// Kodak Vision3: one edge, a 64-perforation KeyKode cycle placed by the
// frame number, the key number with its count, the mid-foot "+32", the
// manufacturing line, bar codes and hyphens; no still-frame numbers.
const vision = edgeMarkingStyle('kodakVision3');
assert.equal(vision.numberEvery, 64);
assert.equal(vision.framePosition, true);
assert.ok(vision.elements.every((element) => element.edge === 'bottom'));
assert.ok(!vision.elements.some((element) => ['number', 'halfNumber', 'dx'].includes(element.kind)));
assert.deepEqual(vision.elements.filter((e) => e.kind === 'keyNumber').map((e) => [e.at, e.suffix]), [[0, '•'], [34.28, '+32 •']]);
// The two bar codes are 32 perforations apart, as Kodak's diagram has them.
assert.deepEqual(vision.elements.filter((e) => e.kind === 'barcode').map((e) => e.at), [6.04, 38.04]);
// The hyphens keep a four-perforation pitch.
for (const dash of vision.elements.filter((e) => e.kind === 'dash')) assert.ok(Math.abs(((dash.at - 1.35) % 4)) < 1e-9, dash.at);
assert.equal(edgeTextForFilmName('Kodak Vision3 500T 5219'), 'EJ 07 7020');
assert.equal(edgeTextForFilmName('Kodak Vision3 250D'), 'EN 18 1402');
assert.equal(edgeTextForFilmName('Kodak Vision3 50D'), 'ER 04 8812');
// CineStill's later rolls print their own edge (Harman's layout), not Vision3's.
assert.equal(edgeStyleForFilmName('CineStill 800T'), 'cineStill');
assert.equal(edgeStyleForFilmName('CineStill BWXX'), null);
assert.equal(edgeTextForFilmName('CineStill 50D'), 'CINESTILL 50D');
assert.equal(edgeTextForFilmName('CineStill 400D'), 'CINESTILL 400D');
const cine = edgeMarkingStyle('cineStill');
assert.equal(cine.dxEnabled, false);
assert.equal(cine.codes['CINESTILL 800T'], '8034-11');
assert.deepEqual(cine.elements.map((e) => `${e.edge}:${e.kind}`), ['top:text', 'top:code', 'bottom:number', 'bottom:triangle', 'bottom:halfNumber']);
assert.ok(hasEdgeGlyphs('grid', 'EJ 07 7020 4499+32 •'));

// Choosing a style fills its values; custom keeps them.
const before = { text: 'MY ROLL', letteringColor: '#123456', textEnabled: false, frameNumberEnabled: false, dxEnabled: false, dx1: 1, dx2: 2, style: 'custom' };
const kodakSettings = applyEdgeMarkingStyle(before, 'kodakColor');
assert.equal(kodakSettings.style, 'kodakColor');
assert.equal(kodakSettings.text, 'KODAK GC 400');
assert.equal(kodakSettings.letteringColor, kodak.letteringColor);
assert.equal(kodakSettings.textEnabled, true);
assert.equal(kodakSettings.frameNumberEnabled, true);
assert.equal(kodakSettings.dxEnabled, true);
assert.deepEqual([kodakSettings.dx1, kodakSettings.dx2], [95, 7]);
assert.equal(applyEdgeMarkingStyle(before, 'fujiSlide').dxEnabled, false, 'the Provia strips carry no DX code');
assert.deepEqual(applyEdgeMarkingStyle(before, 'custom'), { ...before, style: 'custom' });
assert.equal(before.style, 'custom', 'the input is not changed');

// Auto: the first name that has a style wins, with the read DX number.
assert.deepEqual(resolveAutoEdgeStyle({ filmNames: ['Kodak ULTRA MAX 400 Film GC400'], dxNumber: '95-7' }), {
  style: 'kodakColor', text: 'KODAK GC 400', letteringColor: kodak.letteringColor, dx: [95, 7], filmName: 'Kodak ULTRA MAX 400 Film GC400'
});
assert.equal(resolveAutoEdgeStyle({ filmNames: ['Lomography 400', 'Ilford HP5 PLUS'] }).style, 'ilford');
assert.equal(resolveAutoEdgeStyle({ filmNames: ['Lomography 400'] }), null, 'a brand without a style draws as before');
assert.equal(resolveAutoEdgeStyle({}), null);
assert.equal(resolveAutoEdgeStyle({ filmNames: ['Kodak Gold 200'], dxNumber: 'garbage' }).dx, null);

// Glyphs: every letter, digit and mark of both sets rasterises inside its box.
for (const [set, glyphs] of Object.entries(EDGE_GLYPH_SETS)) {
  for (const char of Object.keys(glyphs)) {
    const glyph = rasterizeEdgeGlyph(set, char, { capPx: 24, stroke: 0.2 });
    assert.ok(glyph && glyph.mask.length === glyph.width * glyph.height, `${set} ${char}`);
    const ink = glyph.mask.reduce((sum, v) => sum + v, 0);
    if (char === ' ') assert.equal(ink, 0);
    else assert.ok(ink > 3, `${set} ${char} draws something`);
    assert.ok(glyph.mask.every((v) => v >= 0 && v <= 1));
  }
  assert.equal(hasEdgeGlyphs(set, '中文'), false, 'CJK falls back to the pixel font');
}

{
  // Kodak colour negative: Ektar 100's own DX number (decoded on film), ColorPlus's and Pro Image's from the database.
  const kodak = edgeMarkingStyle('kodakColor');
  assert.deepEqual(['KODAK EKTAR 100', 'KODAK 200-8', 'KODAK PRO 100', 'KODAK GC 400'].map((t) => edgeStyleDx(kodak, t)), [[95, 11], [79, 7], [78, 9], [95, 7]]);
  assert.equal(edgeStyleForFilmName('Kodak Professional T-Max P3200'), 'kodakBw');
  assert.equal(edgeStyleForFilmName('Kodak P3200 TMZ'), 'kodakBw');
}
console.log('edgeMarkingStyles.test.mjs passed');
