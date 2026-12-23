import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Browser coverage of the shared UI only; it is not native Photos/Files,
// WebKit, iOS memory or physical-device acceptance.
export async function runMobileShellSmoke({ send, evaluate, waitFor, wait, fail, port, root, fixture }) {
  const output = join(root, 'output', 'mobile-shell');
  mkdirSync(output, { recursive: true });
  const capture = async name => {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(output, name + '.png'), Buffer.from(shot.result.data, 'base64'));
  };
  const tap = async selector => {
    const clicks = await evaluate(`(() => {
      if (window.__clicks === undefined) { window.__clicks = 0; addEventListener('click', () => { window.__clicks++; }, true); }
      return window.__clicks;
    })()`);
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })`);
    const point = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)}), r = el.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      const top = document.elementFromPoint(x, y);
      return { x, y, reachable: r.width > 0 && r.height > 0 && !el.disabled && el.contains(top), under: top && (top.closest('[id]')?.id + ' ' + top.className + ' ' + top.textContent.slice(0, 60)) };
    })()`);
    if (!point.reachable) await capture('unreachable');
    if (!point.reachable) fail('mobile control is covered or unreachable: ' + selector + ' ' + JSON.stringify(point));
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const heard = await evaluate(`new Promise(resolve => {
      const end = performance.now() + 2000, look = () => window.__clicks > ${clicks} ? resolve(true) : performance.now() > end ? resolve(false) : setTimeout(look, 10);
      look();
    })`);
    if (!heard) fail(`a tap made no click: ${selector}`);
  };
  // Real touches, which the browser may take for its own scrolling and zooming if the page lets it.
  const touch = (type, ...points) => send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  // A button answers at once after a quick finger has let go of something of the page's own
  // (ui/touchDrags.js). Chromium swallows that tap on Linux, Windows and Android, not on a Mac.
  const flickThenTap = async (selector, reach) => {
    const { x, y } = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await touch('touchStart', [x, y]);
    for (const part of [0.4, 0.7, 1]) await touch('touchMove', [x + reach * part, y + 4 * part]);
    await touch('touchEnd');
    for (const open of [true, false]) {
      await tap('#studioMenu > summary');
      await waitFor(`the menu answers after a flick on ${selector}`, `document.getElementById('studioMenu').open === ${open}`);
    }
  };
  const fingersOnThePhoto = async name => {
    await waitFor('the photo shows', `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`);
    const view = () => evaluate(`(() => {
      const box = document.getElementById('canvasContainer').getBoundingClientRect(), print = document.getElementById('canvasTransformWrapper').getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, left: print.x, top: print.y, width: print.width, page: visualViewport.scale,
        photo: document.querySelector('.file-list-item.active .file-list-name').dataset.index };
    })()`);
    const whole = await view(), { x, y } = whole;
    await touch('touchStart', [x - 30, y]);
    await touch('touchStart', [x - 30, y], [x + 30, y]);
    for (const reach of [45, 60, 75, 90]) await touch('touchMove', [x - reach, y], [x + reach, y]);
    await touch('touchEnd', [x - 90, y]);
    await touch('touchEnd');
    const large = await view();
    if (large.page !== 1 || Math.abs(large.width / whole.width - 3) > 0.15) fail('two fingers did not magnify the photo three times: ' + JSON.stringify({ name, whole, large }));
    await touch('touchStart', [x, y]);
    for (const step of [15, 40, 60]) await touch('touchMove', [x + step, y + step / 2]);
    await touch('touchEnd');
    const moved = await view();
    if (Math.abs(moved.left - large.left - 60) > 14 || moved.photo !== whole.photo) fail('one finger did not move the magnified photo: ' + JSON.stringify({ name, large, moved }));
    const doubleTap = async () => { for (let i = 0; i < 2; i++) { await touch('touchStart', [x, y]); await touch('touchEnd'); } };
    await doubleTap();
    await waitFor('a double tap shows the whole photo', `Math.abs(document.getElementById('canvasTransformWrapper').getBoundingClientRect().width - ${whole.width}) < 1`);
    await wait(500);
    await doubleTap();
    await waitFor('a double tap magnifies', `document.getElementById('canvasTransformWrapper').getBoundingClientRect().width > ${whole.width * 1.5}`);
    await wait(500);
    await doubleTap();
    await waitFor('and goes back', `Math.abs(document.getElementById('canvasTransformWrapper').getBoundingClientRect().width - ${whole.width}) < 1`);
    // The whole photo turns to its neighbour, there and back.
    const swipe = async by => {
      await touch('touchStart', [x, y]);
      for (const part of [0.2, 0.5, 0.8, 1]) await touch('touchMove', [x + by * part, y + 4 * part]);
      await touch('touchEnd');
    };
    const order = await evaluate(`[...document.querySelectorAll('.file-list-name')].map(frame => frame.dataset.index)`);
    const at = order.indexOf(whole.photo), by = at + 1 < order.length ? 1 : -1;
    const opens = index => `document.querySelector('.file-list-item.active .file-list-name')?.dataset.index === '${index}' && document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`;
    await swipe(-90 * by);
    await waitFor('a swipe opens the photo beside it', opens(order[at + by]));
    await swipe(90 * by);
    await waitFor('and back again', opens(whole.photo));
    await flickThenTap('#canvasContainer', 40);
    console.log('ok: two fingers magnify the photo, one moves it, a double tap goes there and back, a swipe turns to the next', name);
  };
  const sizes = [
    ['iphone-small', 375, 667, 20, 0],
    ['iphone-small-landscape', 667, 375, 0, 0],
    ['iphone', 390, 844, 59, 34],
    ['iphone-landscape', 844, 390, 0, 21, 59, 59],
    ['ipad-portrait', 820, 1180, 24, 20],
    ['ipad-landscape', 1180, 820, 24, 20],
    ['ipad-split', 540, 900, 24, 20]
  ];
  for (const lang of ['en', 'zh', 'ja']) {
    for (const [name, width, height, top, bottom, left = 0, right = 0] of sizes) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
      await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      const url = `http://127.0.0.1:${port}/?shell=mobile&lang=${lang}&mobileSmoke=${name}`;
      await send('Page.navigate', { url });
      await waitFor('mobile boot', `location.href === ${JSON.stringify(url)} && !!document.getElementById('studioAdd') && document.documentElement.classList.contains('shell-mobile')`);
      await evaluate(`for (const [edge, value] of Object.entries(${JSON.stringify({ top, bottom, left, right })})) document.documentElement.style.setProperty('--safe-' + edge, value + 'px')`);
      await wait(250);
      const hidden = await evaluate(`['uploadFolderBtn', 'studioWatchControls', 'desktopUpdateBanner'].every(id => !document.getElementById(id)?.getClientRects().length)`);
      if (!hidden) fail('mobile shows an unsupported control');
      if (lang === 'en' && name === 'iphone') await flickThenTap('.film-strip', 90);
      const doc = await send('DOM.getDocument');
      const input = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#fileInput' });
      await send('DOM.setFileInputFiles', { files: [fixture], nodeId: input.result.nodeId });
      await waitFor('mobile photo converted', `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`);
      await wait(300);
      await waitFor('import notifications settle', `!document.querySelector('.toast-visible')`);
      const layout = await evaluate(`(() => {
        const rect = id => { const r = document.getElementById(id).getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height, bottom:r.bottom }; };
        return { viewport:[innerWidth,innerHeight], scrollWidth:document.documentElement.scrollWidth,
          canvas:rect('canvasContainer'), panel:rect('controlsPanel'), add:rect('studioAdd'), export:rect('exportBtn') };
      })()`);
      if (layout.scrollWidth > width + 1 || layout.canvas.height < 60 || layout.panel.height < 100 || layout.panel.bottom > height + 1) fail('mobile layout clips the editor: ' + JSON.stringify({ name, lang, ...layout }));
      for (const control of ['add', 'export']) if (layout[control].height < 44 || layout[control].width < 44) fail('mobile primary touch target too small: ' + control + ' ' + JSON.stringify({ name, lang, ...layout[control] }));
      const withinScreen = async selector => {
        await waitFor('visible ' + selector, `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).opacity === '1'`);
        const rect = await evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)}), r = el.getBoundingClientRect();
          return { x:r.x, y:r.y, right:r.right, bottom:r.bottom, width:r.width, height:r.height, clientWidth:el.clientWidth, scrollWidth:el.scrollWidth };
        })()`);
        if (rect.width <= 0 || rect.height <= 0 || rect.x < left - 1 || rect.right > width - right + 1 || rect.y < top - 1 || rect.bottom > height - bottom + 1 || rect.scrollWidth > rect.clientWidth + 1) {
          await capture(`${name}-${lang}-clipped`);
          fail('mobile control or menu is clipped: ' + JSON.stringify({ name, lang, selector, ...rect }));
        }
      };
      await withinScreen('#studioMenu > summary');
      await tap('#studioMenu > summary');
      await waitFor('help menu opens', `document.getElementById('studioMenu').open`);
      await withinScreen('.studio-menu-content');
      await tap('#studioLinks > summary');
      await waitFor('help opens', `document.getElementById('studioLinks').open`);
      await withinScreen('.studio-menu-content');
      await evaluate(`document.getElementById('feedbackBtn').scrollIntoView({ block: 'nearest' })`);
      await withinScreen('#feedbackBtn');
      await evaluate(`document.getElementById('privacyDetailsLink').scrollIntoView({ block: 'nearest' })`);
      await withinScreen('#privacyDetailsLink');
      if (lang === 'en') await capture(`${name}-help`);
      await tap('#studioMenu > summary');
      await tap('#exportBtn');
      await waitFor('export menu opens', `document.getElementById('exportDropdownMenu').classList.contains('show')`);
      await withinScreen('#exportDropdownMenu');
      if (lang === 'en') await capture(`${name}-export`);
      await tap('#exportBtn');
      // One photo is no roll: nothing about it takes room. A second one brings the strip, folded where
      // the window is low or narrow, and the sheet of the whole roll.
      if (await evaluate(`!!document.getElementById('studioToggleLightTable').getClientRects().length`)) fail('one photo is offered as a roll');
      await evaluate(`(async () => {
        const blob = await (await fetch('/test-fixtures/negative-textured.png')).blob(), more = new DataTransfer();
        for (const n of [2, 3]) more.items.add(new File([blob], 'zz-' + n + '.png', { type: 'image/png', lastModified: n }));
        const input = document.getElementById('fileInput'); input.files = more.files; input.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await waitFor('two more photos added', `document.querySelectorAll('.file-list-item').length === 3 && document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`);
      await wait(300);
      await waitFor('notes about the photos settle', `!document.querySelector('.toast-visible')`);
      const folds = await evaluate(`!!document.getElementById('studioToggleStrip').getClientRects().length`);
      if (folds) {
        if (await evaluate(`document.getElementById('studioToggleStrip').getAttribute('aria-expanded') !== 'true'`)) await tap('#studioToggleStrip');
        await waitFor('photos expand', `document.getElementById('studioToggleStrip').getAttribute('aria-expanded') === 'true'`);
      }
      const strip = await evaluate(`!!document.getElementById('fileListItems').getClientRects().length`);
      // The grounds run on to the edge of the glass; what stands on them keeps to the safe area.
      const edges = async state => {
        const at = await evaluate(`(() => {
          const box = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom }; };
          const seen = selector => [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
          const across = selector => seen(selector).map(el => ({ id: el.id || el.textContent.trim().slice(0, 20), ...box(el) }));
          const grounds = [];
          for (const [x, y] of [[1, innerHeight / 2], [innerWidth - 2, innerHeight / 2], [2, innerHeight - 2], [innerWidth / 2, innerHeight - 2], [innerWidth - 2, innerHeight - 2]]) {
            const hit = document.elementFromPoint(x, y);
            grounds.push([Math.round(x), Math.round(y), !!hit?.closest('.app-main')]);
          }
          return { main: box(document.querySelector('.app-main')), grounds,
            held: across('#studioScope button, #studioTabs button, .pane-main > *, .studio-strip-header button, .file-list-items, .preview-toolbar button, #canvasContainer') };
        })()`);
        if (Math.round(at.main.x) !== 0 || Math.round(at.main.right) !== width || Math.round(at.main.bottom) !== height || at.grounds.some(([, , reached]) => !reached)) {
          await capture(`${name}-${lang}-${state}-edge`);
          fail('a ground ends short of the glass: ' + JSON.stringify({ name, lang, state, main: at.main, grounds: at.grounds }));
        }
        const out = at.held.filter(item => item.x < left - 1 || item.right > width - right + 1);
        if (out.length) {
          await capture(`${name}-${lang}-${state}-edge`);
          fail('a control lies outside the safe area: ' + JSON.stringify({ name, lang, state, out }));
        }
      };
      await edges('open');
      const bar = await evaluate(`document.body.hasAttribute('data-low') ? document.getElementById('studioHeader').getBoundingClientRect().height : 0`);
      if (bar > 52) fail('the bar of a phone on its side takes more than one row: ' + JSON.stringify({ name, lang, bar }));
      if (strip) {
        await withinScreen('.studio-strip-header');
        // The open frame is ringed in red, past its edges. It has a button of its own; a tap on
        // any other frame opens that photo, wherever on the frame it lands.
        await withinScreen('.file-list-item:not(.active)');
        await tap('.file-list-item:not(.active) .file-list-name');
        await waitFor('another photo opens', `document.querySelector('.file-list-item.active .file-list-name')?.dataset.index !== '0' && document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`);
      }
      if (lang === 'en' && (name === 'iphone' || name === 'ipad-landscape')) await fingersOnThePhoto(name);
      // The card may run on to the edge of the glass; what it holds comes to rest above the home indicator.
      const card = await evaluate(`(() => {
        const panel = document.getElementById('controlsPanel'), pane = panel.querySelector('.studio-pane:not([hidden])');
        const at = pane.scrollTop;
        pane.scrollTop = pane.scrollHeight;
        const end = Math.max(...[...pane.querySelectorAll('.pane-main > *, .pane-more > *')].filter(el => el.getClientRects().length).map(el => el.getBoundingClientRect().bottom));
        pane.scrollTop = at;
        const { x, y, right, bottom } = panel.getBoundingClientRect();
        return { x, y, right, bottom, end };
      })()`);
      if (card.x < left - 1 || card.y < top - 1 || card.bottom > height + 1 || card.end > height - bottom + 1) {
        fail('the end of the card is out of reach: ' + JSON.stringify({ name, lang, height, bottom, card }));
      }
      await withinScreen('#studioHeader');
      const viewer = await evaluate(`(() => { const r = document.getElementById('canvasContainer').getBoundingClientRect(); return { width: r.width, height: r.height }; })()`);
      if (viewer.height < 100 || viewer.width < 100) {
        await capture(`${name}-${lang}-viewer-clipped`);
        fail('the roll leaves no usable print: ' + JSON.stringify({ name, lang, viewer }));
      }
      if (lang === 'en') await capture(`${name}-photos`);
      await tap('#studioToggleLightTable');
      await waitFor('light table opens', `document.getElementById('studioToggleLightTable').getAttribute('aria-pressed') === 'true'`);
      await edges('lighttable');
      await withinScreen('.studio-strip-header');
      await withinScreen('#studioHeader');
      await withinScreen('.file-list-item:not(.active)');
      if (lang === 'en') await capture(`${name}-lighttable`);
      await tap('#studioToggleLightTable');
      if (folds) await tap('#studioToggleStrip');
      await tap('#studioTab-composition');
      await waitFor('composition tab', `document.getElementById('studioTab-composition').getAttribute('aria-selected') === 'true'`);
      // On every page of the card the words fit their buttons, and the lines between the drawers end where the card does.
      const pages = await evaluate(`(() => {
        const wrong = [], card = document.getElementById('controlsPanel').getBoundingClientRect();
        let buttons = 0, lines = 0;
        for (const tab of document.querySelectorAll('#studioTabs button')) {
          if (!tab.getClientRects().length) continue;
          tab.click();
          const pane = document.getElementById(tab.id.replace('Tab', 'Pane'));
          for (const button of pane.querySelectorAll('button')) {
            if (!button.getClientRects().length || !button.textContent.trim() || button.closest('.ring-around') || getComputedStyle(button).backgroundColor === 'rgba(0, 0, 0, 0)') continue;
            const range = document.createRange(), box = button.getBoundingClientRect();
            range.selectNodeContents(button);
            const words = range.getBoundingClientRect(), room = Math.min(words.left - box.left, box.right - words.right);
            buttons++;
            if (room < 5) wrong.push([tab.id, button.id || button.textContent.trim(), Math.round(room)]);
          }
          for (const drawer of pane.querySelectorAll('.studio-drawer')) {
            if (!drawer.getClientRects().length) continue;
            lines++;
            if (Math.abs(drawer.getBoundingClientRect().right - card.right) > 1) wrong.push([tab.id, drawer.id || 'drawer', Math.round(drawer.getBoundingClientRect().right), Math.round(card.right)]);
          }
        }
        return { wrong, buttons, lines };
      })()`);
      if (pages.wrong.length || !pages.buttons || !pages.lines) {
        await capture(`${name}-${lang}-card`);
        fail('a label does not fit its button, or a line ends short of the card: ' + JSON.stringify({ name, lang, ...pages }));
      }
      await tap('#studioTab-edit');
      await withinScreen('#studioHeader');
      await capture(`${name}-${lang}`);
      console.log('ok: mobile layout/import/touch tabs', name, lang, JSON.stringify(layout.viewport));
    }
  }
}
