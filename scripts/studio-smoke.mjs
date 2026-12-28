import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { runRealtimePreviewSmoke } from './realtime-preview-smoke.mjs';
import { pressControl } from './studio-page.mjs';
const UPNG = createRequire(import.meta.url)('upng-js');

// 実際の読み込み・変換・色同期を検証する。画面を偽の状態で描画しない。
export async function runStudioSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port, fixtures, root }) {
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=zh` });
  await waitFor('studio boot', `!!window.negativeConverter && (!!document.getElementById('studioBasic'))`);
  await installDialogAutoAccept();
  await wait(400);
  const output = join(root, 'output', 'playwright');
  mkdirSync(output, { recursive: true });
  const capture = async name => {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    if (!shot.result?.data) fail('studio screenshot failed');
    writeFileSync(join(output, name), Buffer.from(shot.result.data, 'base64'));
  };
  const assertPreviewVisible = async () => {
    const rect = await evaluate(`(() => { const r = document.getElementById('canvasTransformWrapper').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { ...rect, scale: 1 } });
    const png = UPNG.decode(Buffer.from(shot.result.data, 'base64'));
    const rgba = new Uint8Array(UPNG.toRGBA8(png)[0]);
    let min = 255, max = 0, sum = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      const value = (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3;
      min = Math.min(min, value); max = Math.max(max, value); sum += value;
    }
    if (max - min < 40 || sum / (rgba.length / 4) < 10) fail('studio preview is blank after layout resize');
  };
  await capture('studio-empty.png');
  if (!await evaluate(`document.getElementById('studioImportAutoCrop').checked`)) fail('auto crop is not enabled by default');
  // 既存の裁切・履歴シナリオは自動取景を明示的に無効化。自動取景は末尾で別途検証。
  await evaluate(`document.getElementById('studioImportAutoCrop').click()`);
  // This scenario tests negative-only controls, not classifier accuracy. Its
  // synthetic mask does not model a physical stock; import the known type.
  // Mixed automatic imports are covered by positive-import-smoke.mjs.
  await evaluate(`document.getElementById('importFilmTypeAuto').checked && document.getElementById('importFilmTypeAuto').click()`);
  if (!await evaluate(`(() => {
    // The empty Studio shows GitHub, the public links and the languages in the bar.
    const link = document.querySelector('#studioPublicLinks .github-star-btn-main');
    return link?.href === 'https://github.com/lexluthor0304/NegativeConverter' && link.getBoundingClientRect().width > 0
      && [...document.querySelectorAll('#studioPublicLinks .header-link-btn')].map(node => node.id).join() === 'guideLink,offlineDownloadLink,shopLink'
      && document.querySelectorAll('#studioPublicLinks .lang-selector option').length === 10;
  })()`)) fail('GitHub link is not visible in the empty studio header');
  if (!await evaluate(`['toneSection', 'colorSection', 'cmySection', 'histogramContainer', 'additionalSection', 'consoleSection', 'dustRemovalSection', 'filmSettingsSection', 'advancedSection'].every(id => document.getElementById(id)?.isConnected)`)) fail('professional controls were removed');
  // 既存の JPEG は正像なので、既知の反転と色マスクから合成ネガを作る。
  // 実フィルムの色再現評価ではなく、入力→変換→調色の回帰用データ。
  await evaluate(`(async () => {
    const transfer = new DataTransfer();
    for (const [index, path] of ${JSON.stringify(fixtures.map(file => '/test-fixtures/' + file.split('/').at(-1)))}.entries()) {
      const bitmap = await createImageBitmap(await (await fetch(path)).blob());
      const surface = document.createElement('canvas');
      surface.width = bitmap.width; surface.height = bitmap.height;
      if (index === 0) window.__studioSourceSize = [bitmap.width, bitmap.height];
      const context = surface.getContext('2d'); context.drawImage(bitmap, 0, 0); bitmap.close();
      const pixels = context.getImageData(0, 0, surface.width, surface.height);
      const base = [230, 185, 145];
      for (let i = 0; i < pixels.data.length; i += 4) {
        for (let c = 0; c < 3; c++) pixels.data[i + c] = Math.round(base[c] * (1 - pixels.data[i + c] / 255));
      }
      context.putImageData(pixels, 0, 0);
      const blob = await new Promise(resolve => surface.toBlob(resolve, 'image/png'));
      transfer.items.add(new File([blob], 'synthetic-negative-sample-' + (index + 1) + '.png', { type: 'image/png' }));
      if (index === 1) transfer.items.add(new File([blob], 'synthetic-negative-sample-3.png', { type: 'image/png' }));
    }
    const input = document.getElementById('fileInput'); input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor('studio auto-conversion', `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`, 120_000);
  await wait(1000);
  const startup = await evaluate(`(() => ({
    sliders: document.querySelectorAll('#studioSliders input[type=range]').length,
    model: document.getElementById('coreColorModelStep2').value,
    queue: document.querySelectorAll('.file-list-item').length,
    basicVisible: document.getElementById('studioBasic').getBoundingClientRect().width > 200,
    conversionClosed: document.getElementById('studioPane-conversion').hidden,
    drawersOpen: document.querySelectorAll('#controlsPanel .studio-drawer[open]').length,
    dialogs: document.querySelectorAll('dialog[open]').length
  }))()`);
  if (startup.sliders !== 6 || startup.model !== 'print' || startup.queue !== 3 || !startup.basicVisible || !startup.conversionClosed || startup.drawersOpen || startup.dialogs) {
    fail(`studio initial state: ${JSON.stringify(startup)}`);
  }
  console.log('ok: studio imports three synthetic negatives, automatically converts, shows six controls with every drawer closed and nothing to dismiss');
  // The card's order: the histogram, the test prints to pick from, the four looks, the sliders; the
  // filter keys are the first drawer under them.
  const card = await evaluate(`(() => {
    const shown = ['histogramCanvas', 'ringAround', 'studioSliders', 'studioColorActions', 'studioColorCorrect', 'studioConsole'].map(id => {
      const r = document.getElementById(id).getBoundingClientRect(); return { id, top: Math.round(r.top), height: Math.round(r.height), width: Math.round(r.width) };
    });
    return { shown, looks: [...document.querySelectorAll('.studio-looks [data-model]')].map(node => node.getAttribute('aria-pressed')).join(),
      prints: document.querySelectorAll('#ringAround button').length };
  })()`);
  if (card.shown.some((part, index) => !part.height || !part.width || (index && part.top < card.shown[index - 1].top)) || card.looks !== 'true,false,false,false' || !(card.prints > 1)) {
    fail('the print page does not lead with its histogram, test prints, looks and sliders: ' + JSON.stringify(card));
  }
  await capture('studio-desktop.png');
  // The continuous-preview check counts the WebGL display's uploads. A
  // rescued photo keeps the CPU display until the GPU display modes pass
  // their self-test, and for good on a software renderer (#253; CI's
  // headless Chrome), so the check runs with the rescue off for this photo
  // (as a new photo is) and what it had is put back afterwards.
  const settledFrame = `!window.__ncAnalysis.converting() && !document.body.dataset.studioBusy && !document.querySelector('.loading-overlay.visible')`;
  const rescue = async (enabled, label) => {
    await evaluate(`(() => { const el = document.getElementById('expiredEnabled'); if (el.checked !== ${enabled}) el.click(); })()`);
    await waitFor(`studio rescue ${label}`, `document.getElementById('expiredEnabled').checked === ${enabled} && ${settledFrame}`, 60_000);
    await wait(500);
  };
  const rescued = await evaluate(`document.getElementById('expiredEnabled').checked`);
  await rescue(false, 'off for the display check');
  await runRealtimePreviewSmoke({ send, evaluate, wait, fail });
  await rescue(rescued, 'as it was');

  // 設定 DOM の存在だけでなく、タブから到達でき、実画布に枠が描画されることを確認。
  const clickVisible = id => pressControl({ send, evaluate, fail }, id);
  const closeMenus = () => evaluate(`document.querySelectorAll('.studio-actions details[open]').forEach(node => { node.open = false; })`);
  await clickVisible('sprocketPreviewBtn');
  // #253: the border is drawn around the photo on whichever canvas shows it
  // (the GL display draws it as an underlay).
  await waitFor('film border preview', `document.getElementById('sprocketPreviewBtn').getAttribute('aria-pressed') === 'true' && !!window.__ncDisplay.shownFrame().photo`);
  await clickVisible('sprocketTextEnabledInput');
  await clickVisible('sprocketFrameNumberEnabledInput');
  await clickVisible('sprocketDxEnabledInput');
  await wait(1000);
  // The frame on screen holds the display-size photo in its border (#242,
  // #253): the band is what the frame adds around the displayed photo.
  const borderPreview = await evaluate(`(() => {
    const frame = window.__ncDisplay.shownFrame();
    const data = frame.data;
    let holes = 0, markings = 0;
    const shown = window.__ncDisplay.frame().display;
    const band = Math.floor((frame.height - shown[1]) / 2);
    for (let i = 0; i < frame.width * band * 4; i += 4) {
      if (data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) holes++;
      // Warm print on the dark rebate: the custom amber, or a brand style's
      // pale gold when "auto" recognises the film (this fixture's own border
      // reads as a Kodak code).
      if (data[i] > 100 && data[i] >= data[i + 1] && data[i + 1] > data[i + 2] * 1.2 && !(data[i + 2] > 240)) markings++;
    }
    return { surface: frame.surface, width: frame.width, height: frame.height, source: shown, holes, markings };
  })()`);
  if (borderPreview.height <= borderPreview.source[1] || borderPreview.width < borderPreview.source[0] || borderPreview.holes < 100 || borderPreview.markings < 50) fail('film border was not composited: ' + JSON.stringify(borderPreview));
  await assertPreviewVisible();
  await evaluate(`document.getElementById('controlsPanel').scrollTop = 0`);
  await capture('studio-border.png');
  // Edge styles by film: one dropdown at the top of the border panel, the
  // films grouped by brand. Choosing a film puts its edge text in the field
  // and redraws the film band in its layout and letters at the same frame
  // size; another film of the same brand draws its own print; going back to
  // custom with the earlier text and colour draws the band above again.
  const bandHash = `(() => { const f = window.__ncDisplay.shownFrame(); const shown = window.__ncDisplay.frame().display;
    const band = Math.floor((f.height - shown[1]) / 2); let h = 2166136261;
    for (let i = 0; i < f.width * band * 4; i += 3) h = Math.imul(h ^ f.data[i], 16777619);
    return [f.width, f.height, h >>> 0].join(':'); })()`;
  const startStyle = await evaluate(`({ style: document.getElementById('sprocketStyleSelect').value, auto: document.querySelector('#sprocketStyleSelect option[value=auto]').textContent })`);
  if (startStyle.style !== 'auto' || !/^自动（.+）$/.test(startStyle.auto)) fail('a new session starts on the auto edge style, which names what it draws: ' + JSON.stringify(startStyle));
  if (!await evaluate(`(() => { const r = document.getElementById('sprocketStyleSelect').getBoundingClientRect(); return r.width > 0 && r.height > 0; })()`)) fail('edge style dropdown is not visible');
  const chooseStyle = (id) => evaluate(`(() => { const s = document.getElementById('sprocketStyleSelect'); s.value = '${id}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await chooseStyle('custom');
  await wait(1000);
  const customBand = await evaluate(bandHash);
  const customValues = await evaluate(`({ text: document.getElementById('sprocketTextInput').value, color: document.getElementById('sprocketLetteringColorInput').value })`);
  const films = await evaluate(`[...document.querySelectorAll('#sprocketStyleSelect optgroup')].map((g) => [g.label, g.querySelectorAll('option').length])`);
  if (films.length < 10 || films.find((g) => g[0] === 'Kodak')?.[1] < 15 || films.find((g) => g[0] === 'Ilford')?.[1] < 9) fail('the edge style dropdown lists the films by brand: ' + JSON.stringify(films));
  await chooseStyle('leicaMonopan|LEICA MONOPAN 50');
  await waitFor('Leica MONOPAN 50 edge without DX', `document.getElementById('sprocketTextInput').value === 'LEICA MONOPAN 50'
    && !document.getElementById('sprocketDxEnabledInput').checked && ${bandHash} !== ${JSON.stringify(customBand)}`, 30_000);
  const leicaBand = await evaluate(bandHash);
  await capture('studio-border-monopan.png');
  await chooseStyle('kodakColor|KODAK GC 400');
  await waitFor('Kodak edge style drawn', `document.getElementById('sprocketTextInput').value === 'KODAK GC 400' && ${bandHash} !== ${JSON.stringify(leicaBand)}`, 30_000);
  const styledBand = await evaluate(bandHash);
  // Ektar 100 is another film of the same print: its own name and DX number.
  await chooseStyle('kodakColor|KODAK EKTAR 100');
  await waitFor('Ektar drawn as itself', `document.getElementById('sprocketTextInput').value === 'KODAK EKTAR 100' && document.getElementById('sprocketDx2Input').value === '11' && ${bandHash} !== ${JSON.stringify(styledBand)}`, 30_000);
  // A stock typed in the text field is that film in the dropdown.
  await evaluate(`(() => { const text = document.getElementById('sprocketTextInput'); text.value = 'KODAK PORTRA 400'; text.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await waitFor('typed stock shown as its film', `document.getElementById('sprocketStyleSelect').value === 'kodakColor|KODAK PORTRA 400'`, 10_000);
  await chooseStyle('kodakColor|KODAK GC 400');
  await waitFor('Ultra Max drawn again', `${bandHash} === ${JSON.stringify(styledBand)}`, 30_000);
  if (styledBand.split(':').slice(0, 2).join(':') !== customBand.split(':').slice(0, 2).join(':')) fail(`a style changed the frame size: ${styledBand} vs ${customBand}`);
  await capture('studio-border-kodak.png');
  await chooseStyle('custom');
  await evaluate(`(() => {
    const text = document.getElementById('sprocketTextInput'); text.value = ${JSON.stringify(customValues.text)}; text.dispatchEvent(new Event('input', { bubbles: true }));
    const color = document.getElementById('sprocketLetteringColorInput'); color.value = ${JSON.stringify(customValues.color)}; color.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor('custom edge drawn again', `${bandHash} === ${JSON.stringify(customBand)}`, 30_000);
  console.log('ok: edge styles redraw the film band at the same size and custom draws it as before');
  // The neighbouring frames, one switch: the film runs on past the photo by
  // the 1.7 mm between frames and 4 mm of the photos before and after it in
  // the roll (rendered in the background); the film keeps its width.
  const frameShape = `(() => { const f = window.__ncDisplay.shownFrame(), p = f.photo; return p ? { width: f.width, height: f.height, x: p.x, y: p.y, w: p.width, h: p.height } : null; })()`;
  // A new session has them on; the comparison starts from the film without them.
  if (!await evaluate(`document.getElementById('sprocketNeighbourFramesInput').checked`)) throw new Error('a new session shows the neighbouring frames');
  const onShape = await evaluate(frameShape);
  await clickVisible('sprocketNeighbourFramesInput');
  await waitFor('neighbouring frames off', `(() => { const f = window.__ncDisplay.shownFrame(); return !!f.photo && f.width < ${onShape.width}; })()`, 30_000);
  const plainShape = await evaluate(frameShape);
  await clickVisible('sprocketNeighbourFramesInput');
  await waitFor('neighbouring frames drawn', `(() => {
    const f = window.__ncDisplay.shownFrame(), p = f.photo;
    if (!p || f.width <= ${plainShape.width}) return false;
    const mm = p.height / 24;
    const column = (x) => { let sum = 0, n = 0; for (let y = p.y; y < p.y + p.height; y += 3) { const i = (y * f.width + x) * 4; sum += f.data[i] + f.data[i + 1] + f.data[i + 2]; n++; } return sum / n; };
    const film = column(Math.round(p.x - mm)), left = column(Math.round(mm)), right = column(f.width - 1 - Math.round(mm));
    window.__ncNeighbourProbe = { film, left, right };
    return Math.abs(left - film) > 30 || Math.abs(right - film) > 30;
  })()`, 90_000);
  const wideShape = await evaluate(frameShape);
  const extraMm = (wideShape.width - plainShape.width) / (wideShape.h / 24);
  if (wideShape.height !== plainShape.height || wideShape.w !== plainShape.w || Math.abs(extraMm - 9.4) > 0.6 || wideShape.x - plainShape.x !== (wideShape.width - plainShape.width) / 2) {
    fail('neighbouring frames: the film should run on 4.7 mm more each side at the same height: ' + JSON.stringify({ plainShape, wideShape, extraMm, probe: await evaluate('window.__ncNeighbourProbe') }));
  }
  await capture('studio-border-neighbours.png');
  await clickVisible('sprocketNeighbourFramesInput');
  await waitFor('border without neighbours again', `(() => { const f = window.__ncDisplay.shownFrame(); return f.width === ${plainShape.width}; })()`, 30_000);
  console.log('ok: the neighbouring frames switch widens the film by the gap and a sliver of the photos beside it, and back');
  await clickVisible('sprocketPreviewBtn');
  await wait(500);
  await clickVisible('studioTab-edit');
  console.log('ok: the film border is one drawer of the frame page; real clicks render sprockets and enable text, frame numbers and DX');

  // The tools few people need wait for the switch in the settings.
  if (!await evaluate(`['enlargerSection', 'studioTestStrip', 'studioDodgeBurn', 'studioEngine'].every(id => !document.getElementById(id).getClientRects().length)`)) fail('the rare tools are on the card before they are asked for');
  if (!await evaluate(`document.getElementById('studioAdvancedPanels').checked`)) await clickVisible('studioAdvancedPanels');
  await closeMenus();
  // 色・構図・修復・変換の主要コントロールを実際に開く。
  for (const [tab, drawers, ids] of [
    ['edit', ['studioConsole', 'studioCurves', 'studioLooks', 'studioMore', 'studioTestStrip'], ['histogramCanvas', 'consoleSection', 'curveCanvas', 'coreColorModelStep2', 'filmPreset', 'coreHighlights', 'enlargerSection', 'testStripSection']],
    ['composition', ['studioAutoFrame', 'studioBorder'], ['autoFrameBtn', 'studioRestoreFrame', 'sprocketStyleSelect', 'studioConfirmAnalysis']],
    ['repair', ['studioLens', 'studioDodgeBurn', 'studioFlatField'], ['dustRemovalEnabled', 'aiBrushEnabled', 'focusRecovery', 'lensEnableInput', 'dodgeBurnSection', 'flatFieldSection']],
    ['conversion', ['studioFilmBase', 'studioRollMatch', 'studioMetadata', 'studioRecipe', 'studioEngine'], ['sampleBaseBtn', 'autoDetectBtn', 'maskAreaBtn', 'analyzeRollBtn', 'recipeCopyBtn', 'coreCurvePrecision', 'coreUseWebGL', 'studioRetry', 'studioRestart']]
  ]) {
    await clickVisible('studioTab-' + tab);
    await evaluate(`${JSON.stringify(drawers)}.forEach(id => { document.getElementById(id).open = true; })`);
    await wait(150);
    for (const id of ids) {
      if (!await evaluate(`(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return r.width > 0 && r.height > 0; })()`)) fail('professional control has no visible entry: ' + id);
    }
  }
  await clickVisible('studioTab-edit');
  await evaluate(`document.getElementById('studioCurves').scrollIntoView({ block: 'start' })`);
  await wait(200);
  if (!await evaluate(`document.getElementById('curveCanvas').width > 100 && document.getElementById('curveCanvas').height > 100`)) fail('curve canvas did not redraw after opening');
  await capture('studio-curves.png');
  await evaluate(`document.querySelectorAll('.studio-drawer').forEach(el => { el.open = false; }); document.getElementById('controlsPanel').scrollTop = 0;`);
  // スペースを広げても画布が消えず、操作を元に戻せる。
  const previewBeforeHide = await evaluate(`document.getElementById('canvasContainer').getBoundingClientRect().width`);
  // One press leaves nothing but the print: the card and the roll step aside together.
  await clickVisible('studioTogglePanel');
  await wait(200);
  if (!await evaluate(`document.getElementById('canvasContainer').getBoundingClientRect().width > ${previewBeforeHide}`)) fail('hiding controls did not give space back to the image');
  if (!await evaluate(`!document.getElementById('fileListItems').getClientRects().length && !document.getElementById('studioTabs').getClientRects().length`)) fail('the roll or the card stayed beside the print alone');
  await assertPreviewVisible();
  await clickVisible('studioTogglePanel');
  await wait(200);
  if (!await evaluate(`document.getElementById('fileListItems').getClientRects().length && document.getElementById('studioTabs').getClientRects().length`)) fail('the roll or the card did not come back');
  console.log('ok: the four parts of the card hold every professional control; curves redraw and panels collapse without losing the preview');

  // 調色の非同期更新直後に切り抜きを開始しても、編集中の画布を奪わない。
  // Crop mode draws on its own canvas (#245); the develop canvases stay hidden.
  await evaluate(`(() => {
    // 読み込み直後の表示は低解像度でも、切り抜きは元の寸法で評価する。
    window.__cropUncroppedSize = window.__studioSourceSize;
    const slider = document.getElementById('coreTemperature');
    slider.value = '12'; slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('cropBtn').click();
    const canvas = document.getElementById('cropCanvas');
    window.__cropDraftSize = [canvas.width, canvas.height];
  })()`);
  await wait(3500);
  const stableCrop = await evaluate(`(() => {
    const canvas = document.getElementById('cropCanvas');
    return { active: document.getElementById('canvasContainer').classList.contains('crop-mode'),
      canvasVisible: getComputedStyle(canvas).display !== 'none',
      glHidden: getComputedStyle(document.getElementById('glCanvas')).display === 'none',
      mainHidden: getComputedStyle(document.getElementById('canvas')).display === 'none',
      sizeStable: JSON.stringify([canvas.width, canvas.height]) === JSON.stringify(window.__cropDraftSize) };
  })()`);
  if (!stableCrop.active || !stableCrop.canvasVisible || !stableCrop.glHidden || !stableCrop.mainHidden || !stableCrop.sizeStable) fail(`crop draft overwritten by background render: ${JSON.stringify(stableCrop)}`);
  await evaluate(`document.getElementById('cancelCropBtn').click()`);
  await wait(500);
  // The frame's full-resolution size: #canvas holds a display-size frame (#242).
  const frameSize = `(() => { const f = window.__ncDisplay.frame(); return [f.width, f.height]; })()`;
  if (!await evaluate(`JSON.stringify(${frameSize}) === JSON.stringify(window.__cropUncroppedSize)`)) fail('crop cancel did not restore the image dimensions: ' + JSON.stringify(await evaluate(`({ actual: ${frameSize}, expected: window.__cropUncroppedSize })`)));

  await evaluate(`document.getElementById('cropBtn').click()`);
  const corner = await evaluate(`(() => {
    const r = document.getElementById('cropOverlay').getBoundingClientRect();
    return { x: r.x + 2, y: r.y + 2, toX: r.x + r.width * .2, toY: r.y + r.height * .15 };
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: corner.x, y: corner.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: corner.toX, y: corner.toY, button: 'left', buttons: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: corner.toX, y: corner.toY, button: 'left', clickCount: 1 });
  const expectedCrop = await evaluate(`(() => {
    const rect = document.getElementById('cropOverlay').getBoundingClientRect();
    const image = document.getElementById('canvasTransformWrapper').getBoundingClientRect();
    return [rect.width / image.width * window.__cropUncroppedSize[0], rect.height / image.height * window.__cropUncroppedSize[1]];
  })()`);
  await capture('studio-crop.png');
  await evaluate(`document.getElementById('applyCropBtn').click()`);
  await waitFor('crop applied and converted', `document.body.classList.contains('studio-ready') && !document.getElementById('canvasContainer').classList.contains('crop-mode')`, 120_000);
  // 通常の原寸化は 2500ms のアイドル後。固定 1500ms では高速なプレビューを誤判定する。
  await waitFor('crop full-resolution dimensions', `window.__ncDisplay.frame().exact && ${frameSize}.every((size, index) => Math.abs(size - ${JSON.stringify(expectedCrop)}[index]) <= 2)`, 120_000);
  const appliedCrop = await evaluate(frameSize);
  if (appliedCrop.some((size, index) => Math.abs(size - expectedCrop[index]) > 2)) fail(`crop dimensions differ from dragged region: ${appliedCrop} vs ${expectedCrop}`);
  await assertPreviewVisible();
  await evaluate(`document.getElementById('undoBtn').click()`);
  await waitFor('undo crop original dimensions', `JSON.stringify(${frameSize}) === JSON.stringify(window.__cropUncroppedSize)`, 120_000);
  await evaluate(`document.getElementById('redoBtn').click()`);
  await waitFor('redo crop full-resolution dimensions', `JSON.stringify(${frameSize}) === ${JSON.stringify(JSON.stringify(appliedCrop))}`, 120_000);
  const redoneCrop = await evaluate(frameSize);
  if (JSON.stringify(redoneCrop) !== JSON.stringify(appliedCrop)) fail('redo crop did not restore the crop');
  await evaluate(`document.getElementById('undoBtn').click()`);
  await waitFor('restore uncropped dimensions', `JSON.stringify(${frameSize}) === JSON.stringify(window.__cropUncroppedSize)`, 120_000);
  console.log('ok: crop survives background render; real pointer drag, apply, cancel, undo and redo preserve geometry');

  // An edit made for the whole roll reaches the photos that were never opened.
  await clickVisible('scopeRoll');
  await evaluate(`(() => {
    const slider = document.getElementById('coreTemperature');
    slider.value = '24'; slider.dispatchEvent(new Event('input', { bubbles: true })); slider.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await wait(1200);
  await clickVisible('scopePhoto');
  await evaluate(`document.querySelector('.file-list-name[data-index="1"]').click()`);
  await waitFor('studio second photo', `document.getElementById('studioFilename').textContent.includes('negative-sample-2') && document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`, 120_000);
  const restored = await evaluate(`Number(document.getElementById('coreTemperature').value)`);
  if (restored !== 24) fail(`an edit for the roll did not reach the unopened photo: ${restored}`);
  await wait(500);
  await evaluate(`document.getElementById('studioReset').click()`);
  if (await evaluate(`document.getElementById('coreColorModelStep2').value`) !== 'print') fail('studio reset did not restore the default look');
  if (await evaluate(`Number(document.getElementById('coreTemperature').value)`) !== 0) fail('studio reset did not reset color');
  await evaluate(`document.getElementById('undoBtn').click()`);
  await wait(1200);
  if (await evaluate(`Number(document.getElementById('coreTemperature').value)`) !== 24) fail('studio reset is not undoable');
  console.log('ok: an edit for the whole roll reaches an unopened photo; reset and undo of one photo leave it standing');

  // 開いたことがある写真に戻っても、自動変換が保存済みの調色を上書きしない。
  await evaluate(`document.querySelector('.file-list-name[data-index="0"]').click()`);
  await waitFor('studio first photo restored', `document.getElementById('studioFilename').textContent.endsWith('negative-sample-1.png') && document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`, 120_000);
  if (await evaluate(`Number(document.getElementById('coreTemperature').value)`) !== 24) fail('studio switching lost color settings');
  await wait(1000);
  await assertPreviewVisible();
  await capture('studio-batch.png');

  // ダウンロードの起動だけを捕捉し、変換と PNG/ZIP エンコードは実行する。
  await evaluate(`(() => {
    window.__studioDownloads = [];
    const revoke = URL.revokeObjectURL.bind(URL);
    const held = new Set();
    URL.revokeObjectURL = url => { if (!held.has(url)) revoke(url); };
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download || !this.href.startsWith('blob:')) return click.call(this);
      const url = this.href, name = this.download; held.add(url);
      window.__studioDownloads.push(fetch(url).then(response => response.arrayBuffer()).then(buffer => {
        held.delete(url); revoke(url); return { name, size: buffer.byteLength, head: [...new Uint8Array(buffer.slice(0, 8))] };
      }));
    };
    // 保存先の選択ではなく、ブラウザーの互換書き出し経路を検証する。
    window.showSaveFilePicker = undefined;
    document.getElementById('exportBtn').click();
  })()`);
  await capture('studio-export.png');
  // A border neighbour is drawn with the recipe and measurements of the
  // photo's own export: the unopened photo's neighbour edges are the same
  // before its export (which measures it and keeps the measurement) and after.
  const neighbourEdges = `window.__ncBorderNeighbours.render('synthetic-negative-sample-3.png').then(r => JSON.stringify({ hashes: r.parts.map(p => p.hash), matchesExport: r.matchesExport, measuredFirst: r.measuredFirst }))`;
  const neighbourBefore = await evaluate(neighbourEdges);
  if (!JSON.parse(neighbourBefore).matchesExport) fail(`a border neighbour was drawn without its export's measurements: ${neighbourBefore}`);
  await evaluate(`document.getElementById('exportZipBtn').click()`);
  await waitFor('studio batch export', `document.querySelectorAll('.file-list-status.done').length === 3`, 180_000);
  await waitFor('studio downloads', `window.__studioDownloads.length >= 1`, 60_000);
  const files = await evaluate(`Promise.all(window.__studioDownloads)`);
  if (!files.length || files.some(file => file.size < 10000 || !(file.head[0] === 137 || (file.head[0] === 80 && file.head[1] === 75)))) fail('studio batch export did not produce valid images or ZIP');
  const neighbourAfter = await evaluate(neighbourEdges);
  if (JSON.stringify(JSON.parse(neighbourAfter).hashes) !== JSON.stringify(JSON.parse(neighbourBefore).hashes)) fail(`a border neighbour changed when its photo was exported: ${neighbourBefore} then ${neighbourAfter}`);
  console.log('ok: studio batch export encodes the whole roll, including a photo that was never opened; its border neighbour is the same before and after');

  // 枠を書き出しに含める指定が、通常の「書き出し」を押しても解除されない。
  const beforeBorderDownloads = await evaluate('window.__studioDownloads.length');
  await clickVisible('exportSprocketBtn');
  if (!await evaluate(`document.getElementById('studioExportBorder').checked && document.getElementById('exportDropdownMenu').classList.contains('show')`)) fail('border export action did not open unified export options');
  await clickVisible('exportSingleBtn');
  await waitFor('border export download', `window.__studioDownloads.length > ${beforeBorderDownloads}`, 120_000);
  const framedFile = (await evaluate(`Promise.all(window.__studioDownloads)`)).at(-1);
  if (!framedFile.name.includes('_sprocket') || framedFile.size < 10000) fail('border export missing sprocket output');
  await clickVisible('exportBtn');
  if (!await evaluate(`document.getElementById('studioExportBorder').checked`)) fail('normal export button reset border mode');
  await clickVisible('studioExportBorder');
  if (!await evaluate(`document.getElementById('exportDropdownMenu').classList.contains('show') && !document.getElementById('studioExportBorder').checked`)) fail('export checkbox closed the menu or did not change mode');
  await clickVisible('exportBtn');
  await clickVisible('studioTab-edit');
  console.log('ok: border export produces a sprocket file and unified export retains its explicit border setting');

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await wait(500);
  const mobile = await evaluate(`(() => {
    const image = document.getElementById('canvasContainer').getBoundingClientRect();
    const strip = document.getElementById('studioFilmstrip').getBoundingClientRect();
    const panel = document.getElementById('controlsPanel').getBoundingClientRect();
    return { overflow: document.documentElement.scrollWidth > innerWidth, imageHeight: image.height, stripTop: strip.top, panelTop: panel.top, panelBottom: panel.bottom, viewport: innerHeight };
  })()`);
  if (mobile.overflow || mobile.imageHeight < 100 || mobile.panelTop <= mobile.stripTop || mobile.panelBottom > mobile.viewport + 2) fail(`studio mobile layout: ${JSON.stringify(mobile)}`);
  await assertPreviewVisible();
  await capture('studio-mobile.png');
  // With a photo open the header is a work bar: GitHub and the public links wait in the menu.
  if (!await evaluate(`(() => {
    const menu = document.getElementById('studioMenu'), about = document.getElementById('studioLinks');
    menu.open = about.open = true;
    const shown = ['guideLink', 'offlineDownloadLink', 'feedbackBtn', 'privacyDetailsLink', 'shopLink'].map(id => document.getElementById(id)).concat(document.querySelector('.github-star-btn-main'))
      .every(link => link.closest('#studioLinks') && link.getBoundingClientRect().width > 0);
    menu.open = about.open = false;
    return shown && !document.querySelector('.studio-public-links').getClientRects().length;
  })()`)) fail('GitHub and the public links are not in the menu while a photo is open');
  await evaluate(`document.getElementById('cropBtn').click()`);
  // The print takes the room the bars and the roll had: measure once it stands.
  await wait(500);
  const mobileCorner = await evaluate(`(() => {
    const r = document.getElementById('cropOverlay').getBoundingClientRect();
    return { x: r.x + 2, y: r.y + 2, endX: r.x + r.width * .2, endY: r.y + r.height * .2, width: r.width };
  })()`);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: mobileCorner.x, y: mobileCorner.y }] });
  await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: mobileCorner.endX, y: mobileCorner.endY }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const mobileCropWidth = await evaluate(`document.getElementById('cropOverlay').getBoundingClientRect().width`);
  if (mobileCropWidth >= mobileCorner.width - 5) { await capture('studio-mobile-crop-failure.png'); fail('mobile touch did not resize the crop: ' + JSON.stringify({ mobileCorner, mobileCropWidth })); }
  await evaluate(`document.getElementById('cancelCropBtn').click()`);
  await wait(500);
  await assertPreviewVisible();
  console.log('ok: mobile touch crop and cancel work; GitHub and professional controls remain available');
  await send('Emulation.clearDeviceMetricsOverride');
  await wait(300);
  // Step 1 に戻る UI に依存せず、自動取景を実行して調色へ復帰する。
  await clickVisible('autoFrameBtn');
  await waitFor('studio auto frame returns to editing', `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy && !document.getElementById('autoFrameBtn').disabled`, 120_000);
  await assertPreviewVisible();
  await clickVisible('scopeRoll');
  await clickVisible('autoFrameBtn');
  await waitFor('studio batch auto frame returns to editing', `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy && !document.getElementById('autoFrameBtn').disabled`, 180_000);
  await assertPreviewVisible();
  await clickVisible('scopePhoto');
  await clickVisible('studioTab-edit');
  console.log('ok: auto frame for one photo and for the whole roll both finish back in the workspace');
  console.log(`ok: studio mobile layout has no horizontal overflow; screenshots in ${output}`);
}
