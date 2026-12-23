// Light table smoke: the film strip toggles into a thumbnail grid, the grid
// row grows, arrow keys move between tiles, badges stay visible, and the strip
// view comes back. A 39-photo roll also checks the actual scrollport: measuring
// the outer row alone missed the inherited 200px cap and unused lower half.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function runLightTableSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port, root }) {
  const fixtures = ['negative-strip-dx.png', 'negative-strip-dx-dark.png', 'negative-strip-other.png', 'negative-plain.png']
    .map((name) => join(root, 'negative2positive', 'test-fixtures', name));

  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en` });
  await waitFor('light table workspace boot', `!!window.negativeConverter && (!!document.getElementById('fileInput') && !!document.getElementById('studioToggleLightTable'))`);
  await installDialogAutoAccept();
  await wait(300);
  const doc = await send('DOM.getDocument');
  const input = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#fileInput' });
  if (!input.result?.nodeId) fail('#fileInput not found');
  await send('DOM.setFileInputFiles', { files: fixtures, nodeId: input.result.nodeId });
  const ready = `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`;
  // The first by name is open.
  await waitFor('light table strips imported', `${ready} && document.getElementById('studioFilename').textContent === 'negative-plain.png'`, 150_000);
  await waitFor('thumbnails decoded', `document.querySelectorAll('img.file-list-thumbnail').length === 4`, 30_000);

  const measure = `(() => {
    const items = document.getElementById('fileListItems');
    const strip = document.getElementById('studioFilmstrip');
    const button = document.getElementById('studioToggleLightTable');
    const tile = items.querySelector('.file-list-item'), picture = tile.querySelector('.file-list-thumbnail').getBoundingClientRect();
    const box = strip.getBoundingClientRect();
    return {
      lightTable: document.body.classList.contains('studio-lighttable'),
      display: getComputedStyle(items).display,
      columns: getComputedStyle(items).gridTemplateColumns.split(' ').filter(Boolean).length,
      where: document.body.dataset.roll,
      stripHeight: box.height, stripArea: box.width * box.height,
      inside: box.left >= -1 && box.top >= -1 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1,
      tileWidth: tile.getBoundingClientRect().width,
      tileHeight: tile.getBoundingClientRect().height,
      frame: [picture.width, picture.height],
      buttonText: button.textContent.trim(),
      pressed: button.getAttribute('aria-pressed'),
      badges: document.querySelectorAll('.file-list-badge.film-stock').length,
      thumbnails: document.querySelectorAll('img.file-list-thumbnail').length
    };
  })()`;
  const strip = await evaluate(measure);
  console.log('light table strip view:', JSON.stringify(strip));
  if (strip.lightTable || !strip.inside || strip.buttonText !== 'Whole roll' || strip.pressed !== 'false') fail('strip view is not the default: ' + JSON.stringify(strip));
  if (strip.badges < 1) fail('film stock badge missing on the open strip: ' + JSON.stringify(strip));

  await evaluate(`document.getElementById('studioToggleLightTable').click()`);
  await wait(600);
  const grid = await evaluate(measure);
  console.log('light table grid view:', JSON.stringify(grid));
  if (!grid.lightTable || grid.display !== 'grid' || !grid.inside || grid.buttonText !== 'Back to photo' || grid.pressed !== 'true') fail('light table did not switch on: ' + JSON.stringify(grid));
  // Four photos are few: they are shown as large as they fit.
  if (grid.columns < 2) fail('light table grid has too few columns for a 1440 px window: ' + JSON.stringify(grid));
  if (grid.stripArea < strip.stripArea * 2) fail('light table did not take the place of the print: ' + JSON.stringify({ before: strip.stripArea, after: grid.stripArea }));
  if (grid.tileWidth < strip.tileWidth + 30 || grid.tileHeight < strip.tileHeight + 20) fail('light table tiles are not larger: ' + JSON.stringify(grid));
  if (grid.badges < 1 || grid.thumbnails !== 4) fail('badges or thumbnails lost in the grid: ' + JSON.stringify(grid));

  // Keyboard: focus the first tile, ArrowRight moves to the second, End to the last, Home back.
  const keyboard = await evaluate(`(() => {
    const buttons = [...document.querySelectorAll('.file-list-name')];
    const items = document.getElementById('fileListItems');
    const press = (key) => items.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    buttons[0].focus();
    press('ArrowRight');
    const afterRight = buttons.indexOf(document.activeElement);
    press('End');
    const afterEnd = buttons.indexOf(document.activeElement);
    press('Home');
    const afterHome = buttons.indexOf(document.activeElement);
    press('ArrowLeft');
    const afterLeftAtStart = buttons.indexOf(document.activeElement);
    return { afterRight, afterEnd, afterHome, afterLeftAtStart, count: buttons.length };
  })()`);
  console.log('light table keyboard:', JSON.stringify(keyboard));
  if (keyboard.afterRight !== 1 || keyboard.afterEnd !== keyboard.count - 1 || keyboard.afterHome !== 0 || keyboard.afterLeftAtStart !== 0) fail('arrow key navigation failed: ' + JSON.stringify(keyboard));

  // Hiding the strip and turning the light table on again brings the strip back.
  await evaluate(`document.getElementById('studioToggleStrip').click()`);
  await wait(300);
  const hidden = await evaluate(`document.body.classList.contains('studio-strip-hidden')`);
  if (!hidden) fail('strip toggle stopped working with the light table on');
  await evaluate(`document.getElementById('studioToggleLightTable').click(); document.getElementById('studioToggleLightTable').click();`);
  await wait(400);
  const restored = await evaluate(measure);
  if (!restored.lightTable) fail('light table did not re-enable: ' + JSON.stringify(restored));
  const stripShown = await evaluate(`!document.body.classList.contains('studio-strip-hidden')`);
  if (!stripShown) fail('turning the light table on did not show the hidden strip');

  await evaluate(`document.getElementById('studioToggleLightTable').click()`);
  await wait(400);
  const back = await evaluate(measure);
  if (back.lightTable || back.where !== strip.where) fail('strip view did not come back: ' + JSON.stringify(back));

  // Close this roll: photos chosen while one is open are added to it.
  await evaluate(`document.getElementById('studioNewSession').click()`);
  await waitFor('roll closed', `!document.body.classList.contains('studio-loaded') && !document.querySelector('.file-list-item')`, 30_000);
  // Import real, small files through the same input as a 39-frame roll. Keep
  // layout coverage independent of RAW decode cost; the existing photo-session
  // smoke checks the canonical thumbnail pixels and whole-roll regeneration.
  await evaluate(`(async () => {
    for (const id of ['studioImportAutoCrop', 'importFilmTypeAuto', 'autoRollOnImport']) {
      const input = document.getElementById(id); if (input?.checked) input.click();
    }
    const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = 160;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 240, 160);
    gradient.addColorStop(0, '#d09165'); gradient.addColorStop(1, '#36241c');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, 240, 160);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const transfer = new DataTransfer();
    for (let index = 1; index <= 39; index++) {
      transfer.items.add(new File([blob], 'light-table-' + String(index).padStart(2, '0') + '.png', { type: 'image/png', lastModified: index }));
    }
    const input = document.getElementById('fileInput'); input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor('39 light-table photos imported', `${ready} && document.getElementById('studioFilename').textContent === 'light-table-01.png' && document.querySelectorAll('#fileListItems .file-list-item').length === 39`, 120_000);
  await waitFor('39 light-table thumbnails ready', `document.querySelectorAll('#fileListItems .file-list-thumbnail').length === 39 && [...document.querySelectorAll('#fileListItems .file-list-thumbnail')].every(img => img.complete && img.naturalWidth > 0) && !document.querySelector('#fileListItems .file-list-placeholder')`, 120_000);
  await evaluate(`document.getElementById('studioToggleLightTable').click()`);

  // The sheet takes the whole place of the print and of the roll beside or under it, its list
  // fills it below the header, and only the list scrolls, where the roll does not fit at once.
  const fillMeasure = `(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const strip = document.getElementById('studioFilmstrip'), header = strip.querySelector('.studio-strip-header');
    const items = document.getElementById('fileListItems'), viewer = document.querySelector('.preview-section').getBoundingClientRect();
    const stripRect = strip.getBoundingClientRect(), headerRect = header.getBoundingClientRect(), itemsRect = items.getBoundingClientRect();
    const itemsStyle = getComputedStyle(items), tiles = [...items.querySelectorAll('.file-list-item')];
    const first = tiles[0].getBoundingClientRect(), picture = tiles[0].querySelector('.file-list-thumbnail').getBoundingClientRect();
    const columns = itemsStyle.gridTemplateColumns.split(' ').map(parseFloat);
    const used = columns.reduce((sum, width) => sum + width, 0) + (columns.length - 1) * parseFloat(itemsStyle.columnGap);
    const room = items.clientWidth - parseFloat(itemsStyle.paddingLeft) - parseFloat(itemsStyle.paddingRight);
    return {
      width: innerWidth, height: innerHeight, count: tiles.length, where: document.body.dataset.roll,
      panelHidden: document.body.classList.contains('studio-panel-hidden'),
      display: itemsStyle.display, overflow: itemsStyle.overflowY, pageScrolls: document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth + 1,
      coversPrint: stripRect.left <= viewer.left + 1 && stripRect.top <= viewer.top + 1 && stripRect.right >= viewer.right - 1 && stripRect.bottom >= viewer.bottom - 1,
      stripHeight: stripRect.height, stripScrolls: strip.scrollHeight > strip.clientHeight + 1,
      bottomGap: stripRect.bottom - itemsRect.bottom, headerGap: itemsRect.top - headerRect.bottom,
      scrolls: items.scrollHeight > items.clientHeight, sideways: items.scrollWidth > items.clientWidth + 1,
      columns: columns.length, frameWidth: columns[0], tileWidth: first.width, picture: [picture.width, picture.height],
      spare: room - used,
      allInView: tiles.every(tile => { const rect = tile.getBoundingClientRect(); return rect.top >= itemsRect.top && rect.bottom <= itemsRect.bottom + 1; }),
      lowerAreaHasTiles: tiles.some(tile => {
        const rect = tile.getBoundingClientRect();
        return rect.bottom > itemsRect.top + itemsRect.height * .75 && rect.top < itemsRect.bottom;
      }),
      withinViewport: itemsRect.top >= 0 && itemsRect.bottom <= innerHeight + 1,
    };
  })()`;
  const assertFilledGrid = async label => {
    const result = await evaluate(fillMeasure);
    console.log('light table 39-photo layout ' + label + ':', JSON.stringify(result));
    if (result.count !== 39 || result.display !== 'grid' || result.overflow !== 'auto' || result.pageScrolls
      || !result.coversPrint || result.stripScrolls || Math.abs(result.bottomGap) > 1 || Math.abs(result.headerGap) > 1
      || (!result.scrolls && !result.allInView) || result.sideways || result.columns < 2
      || Math.abs(result.tileWidth - result.frameWidth) > 1 || Math.abs(result.picture[1] - result.picture[0] * 2 / 3) > 1
      || result.spare < -1 || result.spare > result.frameWidth + 11
      || !result.lowerAreaHasTiles || !result.withinViewport) {
      fail('light table leaves unused space, clips tiles or has nested scrolling at ' + label + ': ' + JSON.stringify(result));
    }
    // Reach the last frame through actual keyboard navigation, not a test-only
    // scrollTop assignment. It must fit inside both the list and the viewport.
    await evaluate(`(() => {
      const items = document.getElementById('fileListItems');
      items.querySelector('.file-list-name').focus();
      items.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    })()`);
    const lastVisible = await waitFor('last light-table tile visible at ' + label, `(() => {
      const items = document.getElementById('fileListItems');
      const last = [...items.querySelectorAll('.file-list-item')].at(-1);
      const rect = last.getBoundingClientRect(), viewport = items.getBoundingClientRect();
      return last.contains(document.activeElement) && (items.scrollTop > 0 || items.scrollHeight <= items.clientHeight)
        && rect.top >= Math.max(0, viewport.top) - 1 && rect.bottom <= Math.min(innerHeight, viewport.bottom) + 1;
    })()`, 10_000, { soft: true });
    const scrollState = await evaluate(`(() => {
      const items = document.getElementById('fileListItems');
      const tiles = [...items.querySelectorAll('.file-list-item')];
      const last = tiles.at(-1), button = last.querySelector('.file-list-name');
      const bounds = element => {
        const rect = element.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, height: rect.height };
      };
      const ancestors = [];
      for (let node = items; node; node = node.parentElement) {
        ancestors.push({ id: node.id, tag: node.tagName, scrollTop: node.scrollTop, scrollHeight: node.scrollHeight, clientHeight: node.clientHeight, overflow: getComputedStyle(node).overflowY, bounds: bounds(node) });
      }
      return { activeIndex: tiles.findIndex(tile => tile.contains(document.activeElement)), activeClass: document.activeElement?.className,
        itemScrollTop: items.scrollTop,
        viewportHeight: innerHeight, lastTile: bounds(last), lastButton: bounds(button), list: bounds(items), ancestors };
    })()`);
    console.log('light table final tile ' + label + ':', JSON.stringify(scrollState));
    if (!lastVisible) fail('last light-table tile is not fully visible at ' + label + ': ' + JSON.stringify(scrollState));
    await evaluate(`document.getElementById('fileListItems').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))`);
    await waitFor('first light-table row restored at ' + label, `document.getElementById('fileListItems').scrollTop <= 1`, 10_000);
  };

  const evidenceDir = join(root, 'output', 'playwright');
  mkdirSync(evidenceDir, { recursive: true });
  try {
    for (const [width, height] of [[2048, 1166], [1440, 900], [390, 844], [320, 844], [844, 390]]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 700 });
      const label = width + 'x' + height;
      await assertFilledGrid(label);
      if (width === 2048 || width === 390) {
        const shot = await send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(evidenceDir, 'light-table-39-' + label + '.png'), Buffer.from(shot.result.data, 'base64'));
      }
      await evaluate(`document.getElementById('studioTogglePanel').click()`);
      await assertFilledGrid(label + ' panel hidden');
      await evaluate(`document.getElementById('studioTogglePanel').click()`);
      await assertFilledGrid(label + ' panel restored');
      await evaluate(`document.getElementById('studioToggleLightTable').click()`);
      const compact = await evaluate(measure);
      // The roll beside or under the print again: whole frames in their proportion, the print shown.
      const print = await evaluate(`(() => { const r = document.getElementById('canvasContainer').getBoundingClientRect(); return { width: r.width, height: r.height, shown: getComputedStyle(document.getElementById('canvasContainer')).visibility }; })()`);
      if (compact.lightTable || !compact.inside || Math.abs(compact.frame[1] - compact.frame[0] * 2 / 3) > 1 || compact.frame[0] < 60
        || print.shown !== 'visible' || print.width < 160 || print.height < 160) {
        fail('the strip did not come back beside the print at ' + label + ': ' + JSON.stringify({ compact, print }));
      }
      await evaluate(`document.getElementById('studioToggleLightTable').click()`);
      await assertFilledGrid(label + ' grid restored');
    }
  } finally {
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  }

  // Closing the photos from the sheet leaves the empty welcome screen, not a ghost of the sheet.
  await evaluate(`document.getElementById('studioNewSession').click()`);
  await waitFor('photos closed from the light table', `!document.body.classList.contains('studio-loaded')`, 30_000);
  const empty = await evaluate(`({
    lightTable: document.body.classList.contains('studio-lighttable'),
    stripDisplay: getComputedStyle(document.getElementById('studioFilmstrip')).display,
    itemCount: document.querySelectorAll('#fileListItems .file-list-item').length,
    feedbackHidden: document.getElementById('studioPhotoSwitchFeedback').hidden,
    welcome: document.getElementById('uploadPlaceholder').getBoundingClientRect().height > innerHeight / 2,
  })`);
  console.log('light table empty workspace:', JSON.stringify(empty));
  if (empty.lightTable || empty.stripDisplay !== 'none' || empty.itemCount !== 0 || !empty.feedbackHidden || !empty.welcome) {
    fail('closing the photos leaves a light table or stale switch feedback: ' + JSON.stringify(empty));
  }

  console.log('ok: light table fills the available height for 39 photos at five viewport sizes, the final tile is reachable, keyboard/badges/thumbnails survive and the strip comes back beside the print');
}
