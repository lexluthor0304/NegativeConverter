import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FALLBACK_CODE_POINTS, LATIN_FACE, UI_FACES } from './ui-font-glyphs.mjs';
import { i18n } from '../negative2positive/src/app/i18n.js';

const UI_FAMILIES = [LATIN_FACE.family, LATIN_FACE.cjkFamily, ...UI_FACES.map(face => face.family)];
const POSTSCRIPT = Object.fromEntries(UI_FACES.map(face => [face.id, face.postScriptName]));
const OWN_FACES = [LATIN_FACE.postScriptName, ...UI_FACES.map(face => face.postScriptName)];
// What a first visit fetches for its type in zh and ja (#262): the letters the interface uses, not
// a whole face of several megabytes.
const COLD_UI_FONT_BUDGET = 200 * 1024;

export async function runWorkspaceUiSmoke({ send, sendTo, evaluate, waitFor, fail, port, root }) {
  const output = join(root, 'output', 'playwright');
  mkdirSync(output, { recursive: true });
  const capture = async name => {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(output, name), Buffer.from(shot.result.data, 'base64'));
  };
  await send('DOM.enable'); await send('CSS.enable');
  // Links to the workspaces there once were open the only one there is.
  for (const query of ['workspace=classic&lang=zh', 'workspace=studio&lang=en', 'lang=ja']) {
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/?${query}` });
    await waitFor('single workspace', `location.search === ${JSON.stringify('?' + query)} && !!window.negativeConverter`);
    if (!await evaluate(`document.body.classList.contains('studio') && !document.querySelector('.app-header,.app-footer,#studioPreviewLink,#noviceGuideSection,#controlStageBar,#panelModeToggle,.upload-seo-summary')`)) fail('old workspace markup remains');
    if (!await evaluate(`document.querySelector('.studio-mark')?.textContent === 'NeoAnalogLab' && !document.querySelector('.studio-mark').hasAttribute('aria-hidden')`)) fail('brand name is missing or inaccessible');
    const lang = new URLSearchParams(query).get('lang');
    const label = await evaluate(`document.getElementById('studioNotices')?.textContent`);
    if (label !== i18n[lang].navThirdPartyNotices) fail('third-party notices label in ' + lang + ': ' + JSON.stringify(label));
  }
  await runNoticesLinkSmoke({ send, sendTo, evaluate, fail });
  await runEmptyLayoutSmoke({ send, evaluate, fail, capture });
  await runMotionSmoke({ send, evaluate, fail });
  await runLetteringSmoke({ send, evaluate, fail });
  await runRenderedUiFontSmoke({ send, evaluate, waitFor, fail, port, root });
}

// The welcome screen at five sizes, in the longest language: everything inside the window, the ways
// in large enough for a finger, the public links in the bar or in the menu.
async function runEmptyLayoutSmoke({ send, evaluate, fail, capture }) {
  for (const [width, height] of [[2048, 1166], [1440, 900], [390, 844], [320, 568], [844, 390]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 900 });
    await send('Emulation.setTouchEmulationEnabled', { enabled: width < 900, maxTouchPoints: 5 });
    const layout = await evaluate(`(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const shown = node => node.getClientRects().length > 0;
      const box = node => { const r = node.getBoundingClientRect(); return { id: node.id || node.className, left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; };
      const ways = [...document.querySelectorAll('.studio-import-actions .upload-btn')].filter(shown).map(box);
      const bar = [...document.querySelectorAll('#studioHeader a, #studioHeader button, #studioHeader summary, .studio-mark')].filter(shown).filter(node => !node.closest('.studio-menu-content')).map(box);
      const links = document.querySelector('#studioPublicLinks').getClientRects().length > 0;
      return { ways, bar: bar.filter(part => part.left < 0 || part.right > innerWidth), links,
        linksInMenu: links || ['guideLink', 'offlineDownloadLink', 'shopLink'].every(id => document.getElementById(id).closest('#studioMenu')),
        canvasHidden: getComputedStyle(document.getElementById('canvasTransformWrapper')).display === 'none',
        title: box(document.querySelector('.studio-welcome h1')), noOverflow: document.documentElement.scrollWidth <= innerWidth,
        multiple: document.getElementById('fileInput').multiple };
    })()`);
    const upload = layout.ways.find(way => way.id === 'uploadBtn'), folder = layout.ways.find(way => way.id === 'uploadFolderBtn');
    if (!upload || !folder || layout.ways.some(way => way.left < 0 || way.right > width || way.height < (width < 900 ? 44 : 32)) || upload.height < 44
      || upload.top < layout.title.top || upload.top + upload.height > height || layout.title.left < 0 || layout.title.top < 0
      || layout.bar.length || !layout.linksInMenu || layout.links !== (width > 700) || !layout.canvasHidden || !layout.noOverflow || !layout.multiple) {
      await capture(`studio-empty-${width}.png`);
      fail('empty workspace layout ' + width + 'x' + height + ': ' + JSON.stringify(layout));
    }
    if (width === 1440 || width === 390) await capture(`studio-empty-${width}.png`);
  }
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  console.log('ok: the empty workspace keeps its ways in, its bar and its links inside the window at five sizes');
}

async function runMotionSmoke({ send, evaluate, fail }) {
  const wedge = `(async () => {
    const { getLoadingOverlay } = await import('/src/ui/LoadingOverlay.js');
    const overlay = getLoadingOverlay(); await overlay.show({ title: 'Loading' }); overlay.updateIndeterminate('Preview');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const style = getComputedStyle(document.querySelector('.loading-film-fill'));
    const result = { name: style.animationName, duration: style.animationDuration, count: style.animationIterationCount };
    overlay.hide(); return result;
  })()`;
  const moving = await evaluate(wedge);
  if (moving.name === 'none' || parseFloat(moving.duration) < 1 || moving.count !== 'infinite') fail('the step wedge does not move while there is work: ' + JSON.stringify(moving));
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const still = await evaluate(wedge);
  await send('Emulation.setEmulatedMedia', { features: [] });
  if (still.name !== 'none' && (parseFloat(still.duration) > .01 || still.count !== '1')) fail('reduced motion not respected: ' + JSON.stringify(still));
  console.log('ok: the step wedge moves while there is work, and stands still where motion is not wanted');
}

// The lettering a line resolves to in each language, the page's own stack deciding.
async function runLetteringSmoke({ send, evaluate, fail }) {
  for (const [lang, label, expected] of [
    ['zh', '负片裁切颜色批量照片', [POSTSCRIPT.sc]], ['zh', '导出 3 张 PNG', [LATIN_FACE.postScriptName, POSTSCRIPT.sc]],
    ['en', 'Negative Converter RGB 123', [LATIN_FACE.postScriptName]], ['ja', '写真の色を調整カーブ', [POSTSCRIPT.jp]],
  ]) {
    await evaluate(`(async()=>{
      document.documentElement.lang=${JSON.stringify(lang)};
      document.getElementById('letteringProbe')?.remove();
      const probe=document.createElement('div'); probe.id='letteringProbe';probe.textContent=${JSON.stringify(label)};
      probe.style.cssText='position:fixed;left:20px;top:150px;font-size:24px;padding:16px;z-index:50';
      document.body.append(probe);
      probe.getBoundingClientRect();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await document.fonts.ready;
    })()`);
    const fonts = await platformFonts(send, '#letteringProbe');
    if (fonts.map(font => font.postScriptName).sort().join() !== [...expected].sort().join() || fonts.some(font => !font.isCustomFont)) {
      fail('lettering of ' + lang + ' expected ' + expected.join('+') + ': ' + JSON.stringify(fonts));
    }
    console.log('ok: lettering', lang, JSON.stringify(fonts.map(f=>({ postScript:f.postScriptName, glyphs:f.glyphCount }))));
  }
  for (const className of ['zoom-indicator', 'loupe-info', 'film-base-values', 'debug-widget', 'loading-phase-text', 'slider-number-input']) {
    const family = await evaluate(`(() => {
      const probe = document.getElementById('letteringProbe'); probe.className = ${JSON.stringify(className)};
      return getComputedStyle(probe).fontFamily;
    })()`);
    if (!family.includes(LATIN_FACE.family)) fail('a readout leaves the interface lettering: ' + className + ' ' + family);
  }
  await evaluate(`document.getElementById('letteringProbe').remove()`);
}

// The RAW decoder's licence notices (LibRaw's CDDL-1.0, musl, libomp): the
// menu entry opens them in a new tab, so the session stays, and that tab shows
// the file. Its label follows a language switch. The page is on ja here.
async function runNoticesLinkSmoke({ send, sendTo, evaluate, fail }) {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const link = await evaluate(`(async () => {
    document.getElementById('studioMenu').open = document.getElementById('studioLinks').open = true;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const link = document.getElementById('studioNotices');
    link.scrollIntoView({ block: 'nearest' });
    const box = link.getBoundingClientRect();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    return { href: link.href, target: link.target, x, y, width: box.width, visible: link.checkVisibility(),
      inMenu: !!link.closest('#studioMenu[open] #studioLinks[open]'), hit: link.contains(document.elementFromPoint(x, y)), app: location.href };
  })()`);
  if (!link.visible || !link.inMenu || !link.hit || link.width < 20 || link.target !== '_blank' || !link.href.endsWith('/licenses/raw-decoder-notices.txt')) {
    fail('third-party notices link not usable in the open menu: ' + JSON.stringify(link));
  }
  const pages = async () => (await sendTo(undefined, 'Target.getTargets')).result?.targetInfos?.filter(info => info.type === 'page') || [];
  const known = new Set((await pages()).map(info => info.targetId));
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: link.x, y: link.y, button: 'left', clickCount: 1 });
  }
  let tab = null;
  for (let i = 0; i < 40 && !tab; i++) {
    tab = (await pages()).find(info => !known.has(info.targetId) && info.url === link.href) || null;
    if (!tab) await wait(250);
  }
  if (!tab) fail('clicking the third-party notices link opened no tab with ' + link.href);
  // The tab starts on about:blank: read it once it shows the notices' URL.
  let shown = '', seen = '';
  const sessionId = (await sendTo(undefined, 'Target.attachToTarget', { targetId: tab.targetId, flatten: true })).result?.sessionId;
  for (let i = 0; i < 40 && sessionId && !shown; i++) {
    const response = await sendTo(sessionId, 'Runtime.evaluate', { returnByValue: true,
      expression: `[location.href, document.readyState, document.contentType, document.body?.innerText || ''].join('\\n')` });
    seen = response.result?.result?.value || '';
    const [href, readyState, ...rest] = seen.split('\n');
    if (href === link.href && readyState === 'complete') shown = rest.join('\n');
    else await wait(250);
  }
  if (sessionId) await sendTo(undefined, 'Target.detachFromTarget', { sessionId });
  await sendTo(undefined, 'Target.closeTarget', { targetId: tab.targetId });
  if (!shown.startsWith('text/plain\n') || !['RAW decoder notices', 'COMMON DEVELOPMENT AND DISTRIBUTION LICENSE', 'https://github.com/LibRaw/LibRaw', 'Arm Limited', 'Sun Microsystems'].every(text => shown.includes(text))) {
    fail('the third-party notices tab does not show the notices: ' + JSON.stringify(seen.slice(0, 300)));
  }
  if (await evaluate(`location.href`) !== link.app || !await evaluate(`!!document.getElementById('studioBasic')`)) fail('opening the third-party notices left the app');
  // A language switch relabels it; the remembered language is put back.
  const relabelled = await evaluate(`(() => {
    const stored = localStorage.getItem('nc_lang_v1');
    Object.assign(document.getElementById('languageSelect'), { value: 'zh' }).dispatchEvent(new Event('change'));
    const label = document.getElementById('studioNotices').textContent;
    Object.assign(document.getElementById('languageSelect'), { value: 'ja' }).dispatchEvent(new Event('change'));
    if (stored === null) localStorage.removeItem('nc_lang_v1'); else localStorage.setItem('nc_lang_v1', stored);
    document.getElementById('studioMenu').open = document.getElementById('studioLinks').open = false;
    return label;
  })()`);
  if (relabelled !== i18n.zh.navThirdPartyNotices) fail('third-party notices label after switching to zh: ' + JSON.stringify(relabelled));
  console.log('ok: the Studio menu opens the third-party notices in a new tab (' + shown.length + ' characters of text/plain), labelled in zh, en and ja');
}

async function platformFonts(send, selector) {
  const doc = await send('DOM.getDocument');
  const node = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector });
  if (!node.result?.nodeId) return null;
  const result = await send('CSS.getPlatformFontsForNode', { nodeId: node.result.nodeId });
  return result.result?.fonts || [];
}

// Everything the Studio draws in en, zh and ja, with a photo loaded, every pane shown and the menu
// open, must lie in the subsets it is served from (or be a character the system's type draws); no
// whole face may be requested, and ja must never fetch the Chinese face (#262). This reads
// rendered text, so it also catches UI strings the static glyph scan misses.
async function runRenderedUiFontSmoke({ send, evaluate, waitFor, fail, port, root }) {
  const fixture = join(root, 'negative2positive', 'test-fixtures', 'negative-sample.jpg');
  // The dev server's modules overflow the default 250-entry resource buffer,
  // and a memory-cache hit from an earlier scenario would leave no entry.
  const script = await send('Page.addScriptToEvaluateOnNewDocument', { source: 'performance.setResourceTimingBufferSize(100000)' });
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  // Which @font-face rules this document actually used, independent of caching.
  const usedFaces = `[...document.fonts].filter(face => face.status !== 'unloaded').map(face => face.family.trim().replace(/^["']|["']$/g, ''))`;
  const fontRequests = `performance.getEntriesByType('resource').filter(entry => /\\.(woff2?|ttf|otf)(\\?|$)/.test(entry.name))
    .map(entry => ({ file: decodeURIComponent(new URL(entry.name).pathname.split('/').pop()), bytes: entry.encodedBodySize || entry.decodedBodySize }))`;
  const settle = `document.body.getBoundingClientRect();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await document.fonts.ready;`;
  const capturePhoto = async lang => {
    await evaluate(`document.getElementById('studioMenu').open = false`);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(root, 'output', 'playwright', `studio-${lang}.png`), Buffer.from(shot.result.data, 'base64'));
  };
  try {
    // zh last: the page is left in the language the scenario used to end with.
    for (const lang of ['en', 'ja', 'zh']) {
      await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=${lang}` });
      await waitFor('studio ' + lang, `!!window.negativeConverter && document.documentElement.lang === ${JSON.stringify(lang)}`);
      const { requests: cold, faces: coldFaces } = await evaluate(`(async () => { ${settle} return { requests: ${fontRequests}, faces: ${usedFaces} }; })()`);
      const files = { en: [/^national-park-latin/], zh: [/^national-park-latin/, /^studio-sc-ui/], ja: [/^national-park-latin/, /^studio-jp-ui/] }[lang];
      if (cold.some(request => !files.some(file => file.test(request.file)))) fail('cold ' + lang + ' load requested a face it has no use for: ' + JSON.stringify({ cold, coldFaces }));
      const coldBytes = cold.reduce((sum, request) => sum + request.bytes, 0);
      if (!cold.length || coldBytes > (lang === 'en' ? 40 * 1024 : COLD_UI_FONT_BUDGET)) fail('cold ' + lang + ' UI fonts: ' + JSON.stringify(cold));
      const title = await platformFonts(send, '.studio-welcome h1');
      if (!title?.length || title.some(font => !OWN_FACES.includes(font.postScriptName))) fail('the welcome title is not in the interface lettering: ' + lang + ' ' + JSON.stringify(title));

      const doc = await send('DOM.getDocument');
      const input = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#fileInput' });
      await send('DOM.setFileInputFiles', { files: [fixture], nodeId: input.result.nodeId });
      await waitFor('photo ready ' + lang, `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`, 150_000);
      const report = await evaluate(`(async () => {
        const fallback = ${JSON.stringify(FALLBACK_CODE_POINTS)};
        const uiFamilies = ${JSON.stringify(UI_FAMILIES)};
        const unquote = family => family.trim().replace(/^["']|["']$/g, '');
        const parseRange = value => value.split(',').map(part => part.trim()).filter(Boolean).map(part => {
          const [first, last = first] = part.replace(/^U\\+/i, '').split('-');
          return [parseInt(first, 16), parseInt(last, 16)];
        });
        const served = new Map();
        for (const face of document.fonts) {
          const family = unquote(face.family);
          if (uiFamilies.includes(family)) served.set(family, [...(served.get(family) || []), ...parseRange(face.unicodeRange)]);
        }
        const outside = new Map();
        let scanned = 0;
        const describe = element => element.id ? '#' + element.id : element.tagName.toLowerCase() + [...element.classList].map(name => '.' + name).join('');
        const visit = (text, style, where) => {
          const ui = style.fontFamily.split(',').map(unquote).filter(family => served.has(family));
          if (!ui.length) return; // drawn in another type on purpose
          const ranges = ui.flatMap(family => served.get(family));
          for (const char of text) {
            const code = char.codePointAt(0);
            if (code < 0x20 || (code >= 0x7f && code < 0xa0) || fallback.includes(code)) continue;
            scanned++;
            if (!ranges.some(([first, last]) => code >= first && code <= last) && !outside.has(char)) outside.set(char, where + ' [' + ui.join(', ') + ']');
          }
        };
        const scan = () => {
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let node; (node = walker.nextNode());) {
            const element = node.parentElement;
            if (!element || !node.data.trim() || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(element.tagName) || !element.checkVisibility()) continue;
            visit(node.data, getComputedStyle(element), describe(element));
          }
          for (const element of document.body.querySelectorAll('*')) {
            if (!element.checkVisibility()) continue;
            for (const pseudo of ['::before', '::after']) {
              const style = getComputedStyle(element, pseudo);
              if (style.display === 'none' || !style.content || style.content === 'none' || style.content === 'normal') continue;
              const strings = [...style.content.matchAll(/"((?:[^"\\\\]|\\\\.)*)"/g)].map(match => match[1].replace(/\\\\(.)/g, '$1'));
              visit(strings.join(''), style, describe(element) + pseudo);
            }
            if ((element.tagName === 'INPUT' && ['text', 'search', 'number'].includes(element.type)) || element.tagName === 'TEXTAREA') {
              visit(element.value || element.placeholder || '', getComputedStyle(element), describe(element));
            }
            if (element.tagName === 'SELECT' && element.selectedOptions[0]) visit(element.selectedOptions[0].text, getComputedStyle(element), describe(element));
          }
        };
        const tabs = ['edit', 'composition', 'repair', 'conversion']
          .map(key => document.getElementById('studioTab-' + key)).filter(tab => tab?.checkVisibility());
        for (const drawer of document.querySelectorAll('#controlsPanel .studio-drawer')) drawer.open = true;
        for (const tab of tabs) { tab.click(); ${settle} scan(); }
        document.getElementById('studioTab-edit')?.click();
        // Last: a click outside the menu closes it.
        for (const part of document.querySelectorAll('#studioMenu, #studioMenu details')) part.open = true;
        ${settle}
        scan();
        return { outside: [...outside].slice(0, 20), scanned, served: [...served.keys()], tabs: tabs.length,
          console: !!document.getElementById('consoleSection')?.checkVisibility(), requests: ${fontRequests}, faces: ${usedFaces} };
      })()`);
      if (!report.console || report.tabs < 2) fail('rendered-text check: console or panes not shown ' + JSON.stringify(report));
      if (UI_FAMILIES.some(family => !report.served.includes(family)) || report.scanned < 200) {
        fail('rendered-text check: UI subsets not served or nothing scanned ' + JSON.stringify(report));
      }
      if (report.outside.length) fail('UI text outside the served UI font ranges (' + lang + '): ' + JSON.stringify(report.outside));
      // The menu names each language in its own letters, which is all the other two faces are for.
      const kept = [/^national-park-latin/, /^studio-sc-ui/, /^studio-jp-ui/];
      if (report.requests.some(request => !kept.some(file => file.test(request.file)))) fail(lang + ' requested another face after an import: ' + JSON.stringify(report.requests));
      for (const selector of ['#studioMenu > summary', '#consoleSection', '#studioTabs', '#zoomOutBtn', '#studioFilename']) {
        const fonts = await platformFonts(send, selector);
        if (fonts) checkLettering(fail, lang + ' ' + selector, fonts, await evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent || ''`));
      }
      await capturePhoto(lang);
      await evaluate(`document.getElementById('studioMenu').open = false`);
      console.log('ok: ui fonts', lang, `cold ${coldBytes} B`, JSON.stringify(report.faces), JSON.stringify(report.requests.map(request => request.file)),
        `${report.scanned} rendered characters in ${report.served.join(' + ')}`);
    }
  } finally {
    await send('Network.setCacheDisabled', { cacheDisabled: false });
    await send('Network.disable');
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script.result.identifier });
  }
}

// Only the interface's own faces, except where the system draws a character neither of them has.
function checkLettering(fail, label, fonts, text) {
  if (!fonts?.length) return;
  const fallback = [...text].filter(char => FALLBACK_CODE_POINTS.includes(char.codePointAt(0))).length;
  const others = fonts.filter(font => !OWN_FACES.includes(font.postScriptName));
  if (others.reduce((sum, font) => sum + font.glyphCount, 0) > fallback) fail('another font in ' + label + ': ' + JSON.stringify(fonts));
}
