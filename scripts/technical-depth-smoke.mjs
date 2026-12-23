// Technical-depth smoke: a 16-bit export with Step-3 adjustments carries real
// 16-bit samples (thousands of levels per channel), and the linear DNG export
// writes a LinearRaw file with the DNG tags.
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { parseTiff, TIFF_TAGS } from '../negative2positive/src/codecs/tiffWriter.js';
import { DNG_TAGS, PHOTOMETRIC_LINEAR_RAW } from '../negative2positive/src/codecs/linearDng.js';
import { runExportCancelSmoke } from './export-cancel-smoke.mjs';
import { forgetRolls } from './studio-page.mjs';

const UPNG = createRequire(import.meta.url)('upng-js');
const ready = `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`;

async function installDownloadCapture(evaluate) {
  await evaluate(`(() => {
    window.__downloads = [];
    const pendingUrls = new Set();
    const origRevoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url) => { if (!pendingUrls.has(url)) origRevoke(url); };
    HTMLAnchorElement.prototype.click = function () {
      if (this.download && this.href.startsWith('blob:')) {
        const href = this.href; const name = this.download;
        pendingUrls.add(href);
        window.__downloads.push(fetch(href).then((r) => r.blob()).then((blob) => new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => { pendingUrls.delete(href); origRevoke(href); resolve({ name, type: blob.type, dataUrl: reader.result }); };
          reader.readAsDataURL(blob);
        })));
      }
    };
    return true;
  })()`);
}

async function takeDownload(evaluate, waitFor, description) {
  await waitFor(description, `window.__downloads.length > 0`, 120_000);
  const entry = await evaluate(`window.__downloads.shift()`);
  return { name: entry.name, type: entry.type, bytes: new Uint8Array(Buffer.from(entry.dataUrl.split(',')[1], 'base64')) };
}

// Distinct 16-bit values per channel over the middle row of a decoded PNG.
function levelsPerChannel(png) {
  if (png.depth !== 16) return null;
  const channels = png.ctype === 6 ? 4 : png.ctype === 2 ? 3 : 1;
  const rowBytes = png.width * channels * 2;
  const y = png.height >> 1;
  const row = new Uint8Array(png.data.buffer, png.data.byteOffset + y * rowBytes, rowBytes);
  const sets = [new Set(), new Set(), new Set()];
  for (let x = 0; x < png.width; x++) {
    for (let c = 0; c < 3; c++) {
      const o = (x * channels + c) * 2;
      sets[c].add((row[o] << 8) | row[o + 1]);
    }
  }
  return sets.map((s) => s.size);
}

export async function runTechnicalDepthSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port, root }) {
  const fixture = join(root, 'negative2positive', 'test-fixtures', 'negative-gradient-16.png');
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en` });
  await waitFor('technical workspace boot', `!!window.negativeConverter && (!!document.getElementById('fileInput') && !!document.querySelector('.format-btn[data-format="dng"]'))`);
  await installDialogAutoAccept();
  await installDownloadCapture(evaluate);
  await wait(300);
  const doc = await send('DOM.getDocument');
  const input = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#fileInput' });
  await send('DOM.setFileInputFiles', { files: [fixture], nodeId: input.result.nodeId });
  await waitFor('16-bit negative converted', `${ready} && document.getElementById('studioFilename').textContent === 'negative-gradient-16.png'`, 150_000);
  await wait(800);

  // ---- 1. True 16-bit: cyan shift + a curve edit, exported as 16-bit PNG. ----
  const setSlider = (id, value) => evaluate(`(() => { const el = document.getElementById(${JSON.stringify(id)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await evaluate(`document.getElementById('studioTab-edit').click(); document.getElementById('studioMore').open = true;`);
  await setSlider('cyan', '15');
  await wait(300);
  await setSlider('coreExposure', '12');
  await waitFor('adjustments applied', `document.getElementById('coreExposureValue').value === '12'`, 10_000);
  await wait(1500);
  await runExportCancelSmoke({ evaluate, waitFor, fail });
  const note = await evaluate(`!!document.getElementById('exportBitDepthDowngradeNote')`);
  if (note) fail('the 8-bit-data warning must be gone: the export is true 16-bit now');
  await evaluate(`document.querySelector('.format-btn[data-format="png"]').click(); document.querySelector('.bitdepth-btn[data-bitdepth="16"]').click();`);
  await evaluate(`document.getElementById('exportSingleBtn').click()`);
  const png16 = await takeDownload(evaluate, waitFor, '16-bit PNG captured');
  const decoded = UPNG.decode(png16.bytes.buffer.slice(png16.bytes.byteOffset, png16.bytes.byteOffset + png16.bytes.byteLength));
  const levels = levelsPerChannel(decoded);
  console.log('technical 16-bit export:', JSON.stringify({ name: png16.name, depth: decoded.depth, ctype: decoded.ctype, levels }));
  if (!/_16bit\.png$/.test(png16.name)) fail('16-bit export is not named as such: ' + png16.name);
  if (decoded.depth !== 16 || !levels) fail('export is not a 16-bit PNG');
  // 8-bit data widened to 16 bits could never exceed 256 distinct values on a row.
  if (!levels.every((n) => n > 320)) fail('16-bit export with adjustments holds too few levels per channel (8-bit data?): ' + JSON.stringify(levels));

  // ---- 2. Linear DNG: LinearRaw, 16-bit RGB, DNG tags, named _linear.dng. ----
  await evaluate(`document.querySelector('.format-btn[data-format="dng"]').click()`);
  const ui = await evaluate(`({ bitDepthHidden: getComputedStyle(document.getElementById('exportBitDepthSection')).display === 'none', label: document.getElementById('exportSingleBtn').textContent, sprocketDisabled: document.getElementById('exportSprocketBtn').disabled, note: getComputedStyle(document.getElementById('exportDngNote')).display !== 'none' })`);
  if (!ui.bitDepthHidden || !/DNG/.test(ui.label) || !ui.sprocketDisabled || !ui.note) fail('DNG export UI wrong: ' + JSON.stringify(ui));
  await evaluate(`document.getElementById('exportSingleBtn').click()`);
  const dng = await takeDownload(evaluate, waitFor, 'DNG captured');
  const { ifd0 } = parseTiff(dng.bytes);
  const tags = { photometric: ifd0[TIFF_TAGS.PhotometricInterpretation]?.values[0], bits: ifd0[TIFF_TAGS.BitsPerSample]?.values, samples: ifd0[TIFF_TAGS.SamplesPerPixel]?.values[0], version: ifd0[DNG_TAGS.DNGVersion] ? Array.from(ifd0[DNG_TAGS.DNGVersion].raw) : null, matrix: ifd0[DNG_TAGS.ColorMatrix1]?.count, white: ifd0[DNG_TAGS.WhiteLevel]?.values, size: [ifd0[TIFF_TAGS.ImageWidth]?.values[0], ifd0[TIFF_TAGS.ImageLength]?.values[0]] };
  console.log('technical dng:', JSON.stringify({ name: dng.name, type: dng.type, bytes: dng.bytes.length, ...tags }));
  if (!/_linear\.dng$/.test(dng.name)) fail('DNG name wrong: ' + dng.name);
  if (tags.photometric !== PHOTOMETRIC_LINEAR_RAW || String(tags.bits) !== '16,16,16' || tags.samples !== 3 || String(tags.version) !== '1,4,0,0' || tags.matrix !== 9) fail('DNG tags wrong: ' + JSON.stringify(tags));
  if (tags.size[0] !== 900 || tags.size[1] !== 600) fail('DNG size wrong: ' + JSON.stringify(tags.size));
  // The DNG is a linear positive: the fixture's bright bar (negative
  // transmittance 0.22 + 0.78 * 0.08) against its dim corner (0.22 + 0.78 * 0.90)
  // must come out at the linear ratio of the two, about 3.26, with the bar at white.
  const stripOffset = ifd0[TIFF_TAGS.StripOffsets].values[0];
  const sample = (x, y, c) => dng.bytes[stripOffset + ((y * 900 + x) * 3 + c) * 2] | (dng.bytes[stripOffset + ((y * 900 + x) * 3 + c) * 2 + 1] << 8);
  const bar = sample(680, 150, 1); const shadow = sample(20, 20, 1);
  const ratio = bar / Math.max(1, shadow);
  console.log('technical dng samples:', JSON.stringify({ bar, shadow, ratio: Number(ratio.toFixed(2)) }));
  if (!(bar >= 65000)) fail(`DNG bright bar should sit at white: ${bar}`);
  if (!(ratio > 2.9 && ratio < 3.6)) fail(`DNG is not a linear inversion of the negative: ratio ${ratio}`);
  await evaluate(`document.querySelector('.format-btn[data-format="png"]').click(); document.querySelector('.bitdepth-btn[data-bitdepth="8"]').click();`);
  console.log('ok: a 16-bit export with cyan and exposure adjustments keeps thousands of levels per channel, and the linear DNG is a LinearRaw positive with the DNG tags');

  await runAiRepairScenario({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port, root });
}

// ---- 3. AI repair: the controls and the TELEA fallback always; the learned
// bundled MI-GAN model, with an optional AI_INPAINT_MODEL override. ----
async function runAiRepairScenario({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port, root }) {
  const fixture = join(root, 'negative2positive', 'test-fixtures', 'negative-sample.jpg');
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en` });
  await waitFor('ai repair workspace boot', `!!window.negativeConverter && document.getElementById('dustAiStatus')?.dataset.state === 'idle'`);
  await installDialogAutoAccept();
  await wait(300);
  if (!await evaluate(`document.getElementById('dustAiEnabled').checked`)) fail('AI dust removal must be enabled by default');
  await evaluate(`document.getElementById('dustAiEnabled').click()`);
  await evaluate(`(() => {
    window.__aiToasts = [];
    new MutationObserver((records) => { for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) window.__aiToasts.push(n.textContent); }).observe(document.getElementById('toastContainer'), { childList: true });
  })()`);
  const doc = await send('DOM.getDocument');
  const input = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#fileInput' });
  await send('DOM.setFileInputFiles', { files: [fixture], nodeId: input.result.nodeId });
  await waitFor('sample converted', `${ready} && document.getElementById('studioFilename').textContent === 'negative-sample.jpg'`, 150_000);
  // MI-GAN loads on intent (#236): importing a photo with dust removal off
  // must leave it unloaded; opening the Repair tab loads it.
  await wait(2000);
  const afterImport = await evaluate(`document.getElementById('dustAiStatus').dataset.state`);
  if (afterImport !== 'idle') fail('A photo import must not load the repair model: ' + afterImport);
  await evaluate(`document.getElementById('studioTab-repair').click()`);
  await waitFor('model loads when the Repair tab opens', `document.getElementById('dustAiStatus').dataset.state === 'ready'`, 180_000);
  await wait(600);
  // The sample has no dust on it: at the highest sensitivity its smallest highlights stand in.
  await evaluate(`(() => { const strength = document.getElementById('dustStrengthValue'); strength.value = '10'; strength.dispatchEvent(new Event('change')); })()`);
  await evaluate(`document.getElementById('dustRemovalEnabled').click();`);
  await waitFor('dust detected with TELEA', `document.getElementById('dustStatus').dataset.state === 'done'`, 60_000);
  const idle = await evaluate(`({ ...document.getElementById('dustAiStatus').dataset })`);
  console.log('technical ai repair idle:', JSON.stringify(idle));
  if (idle.state !== 'ready' || Number(idle.tiles)) fail('The Repair tab should load the model without repairing when AI dust is off: ' + JSON.stringify(idle));
  if (await evaluate(`window.__aiToasts.some((t) => /AI repair model loaded/.test(t))`)) fail('An implicit model load must not toast');

  // Invalid local bytes exercise real runtime failure without depending on a 404.
  await evaluate(`(() => {
    const input = document.getElementById('dustAiModelInput');
    const transfer = new DataTransfer();
    transfer.items.add(new File(['invalid model'], 'broken.onnx'));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor('invalid model rejected', `document.getElementById('dustAiStatus').dataset.state === 'error'`);
  // Model replacement refreshes the repair asynchronously. The worker may
  // still be finishing TELEA when the model's error state becomes visible.
  await waitFor('basic repair settled after invalid model',
    `['done', 'failed'].includes(document.getElementById('dustStatus').dataset.state)`, 60_000);
  const fallback = await evaluate(`document.getElementById('dustStatus').textContent`);
  if (!await evaluate(`document.getElementById('dustStatus').dataset.state === 'done'`)) fail('Basic repair lost after invalid model: ' + fallback);

  await installDownloadCapture(evaluate);
  await evaluate(`document.querySelector('.format-btn[data-format="png"]').click(); document.querySelector('.bitdepth-btn[data-bitdepth="8"]').click(); document.getElementById('exportSingleBtn').click()`);
  const beforeAi = await takeDownload(evaluate, waitFor, 'basic repair PNG');

  const modelPath = process.env.AI_INPAINT_MODEL;
  const loadStart = Date.now();
  if (modelPath) {
    const pick = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#dustAiModelInput' });
    await send('DOM.setFileInputFiles', { files: [modelPath], nodeId: pick.result.nodeId });
  } else {
    await evaluate(`document.getElementById('dustAiLoadBtn').click()`);
  }
  await waitFor('model ready', `document.getElementById('dustAiStatus').dataset.state === 'ready'`, 600_000);
  const loadMs = Date.now() - loadStart;
  await evaluate(`document.getElementById('dustAiEnabled').click()`);
  await waitFor('model inpainted the mask', `Number(document.getElementById('dustAiStatus').dataset.tiles) > 0`, 600_000);
  const result = await evaluate(`({ status: document.getElementById('dustAiStatus').textContent, dust: document.getElementById('dustStatus').textContent, toasts: window.__aiToasts.filter((t) => /AI repair/.test(t)) })`);
  console.log('technical ai repair with model:', JSON.stringify({ loadMs, ...result }));
  const run = await evaluate(`({ tiles: Number(document.getElementById('dustAiStatus').dataset.tiles), ms: Number(document.getElementById('dustAiStatus').dataset.ms) })`);
  if (!run.tiles || !run.ms) fail('AI repair did not report its run: ' + result.status);
  console.log(`ok: the learned inpainter loaded in ${Math.round(loadMs / 1000)} s and filled ${run.tiles} tile(s) in ${run.ms} ms (${Math.round(run.ms / run.tiles)} ms per 512-px tile)`);
  await evaluate(`(() => {
    window.__aiBrushRuns = 0;
    new MutationObserver(() => { window.__aiBrushRuns++; }).observe(document.getElementById('dustAiStatus'), { childList: true });
    if (!document.getElementById('dustShowMask').checked) document.getElementById('dustShowMask').click();
    // A shown mask keeps the GL display (#253): paint on the canvas on screen,
    // with pointer events, which the dust brush takes since #254.
    const canvas = document.getElementById(document.getElementById('glCanvas').style.display === 'block' ? 'glCanvas' : 'canvas');
    const rect = canvas.getBoundingClientRect();
    const options = { bubbles: true, cancelable: true, pointerId: 9, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1,
      clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2, altKey: true };
    canvas.dispatchEvent(new PointerEvent('pointerdown', options));
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...options, buttons: 0 }));
  })()`);
  await waitFor('MI-GAN replaces brush preview', `window.__aiBrushRuns > 0 && document.getElementById('dustAiStatus').dataset.state === 'ready' && Number(document.getElementById('dustAiStatus').dataset.tiles) > 0`, 120_000);
  await evaluate(`document.getElementById('dustShowMask').click()`);
  console.log('ok: brush release runs MI-GAN');
  await evaluate(`document.getElementById('exportSingleBtn').click()`);
  const afterAi = await takeDownload(evaluate, waitFor, 'MI-GAN repaired PNG');
  const decode = (entry) => UPNG.decode(entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength));
  const before = decode(beforeAi); const after = decode(afterAi);
  if (before.width !== after.width || before.height !== after.height) fail('AI repair changed export dimensions');
  const a = new Uint8Array(UPNG.toRGBA8(before)[0]); const b = new Uint8Array(UPNG.toRGBA8(after)[0]);
  if (!a.some((value, index) => value !== b[index])) fail('AI export equals basic repair; model result was not used');
  console.log('ok: full-resolution PNG export contains the MI-GAN result');

  // Exercise CPU fallback with real weights, and verify compositing preserves all
  // unmasked pixels including 16-bit values not representable by 8-bit samples.
  const cpu = await evaluate(`(async () => {
    const ai = await import('/src/inference/aiInpaint.js');
    const worker = await import('/src/app/aiInpaintWorkerClient.js');
    const bytes = await ai.fetchModelBytes(ai.DEFAULT_MODEL_URL);
    // The low-level worker creator never falls back to the main thread.
    const session = await worker.createInpaintWorkerSession(bytes, { prefer: 'wasm' });
    let heartbeatTimer;
    try {
      const width = 64; const source = new ImageData(width, width);
      source.data.fill(128);
      const plane = new Uint16Array(width * width * 4).fill(32891);
      source.__image16 = { width, height: width, data: plane };
      const mask = new Uint8Array(width * width);
      for (let y = 29; y < 35; y++) for (let x = 29; x < 35; x++) {
        const i = y * width + x; mask[i] = 255;
        source.data.fill(255, i * 4, i * 4 + 3);
        plane.fill(65535, i * 4, i * 4 + 3);
      }
      let heartbeatTicks = 0; let maxHeartbeatGapMs = 0; let lastBeat = performance.now();
      heartbeatTimer = setInterval(() => {
        const now = performance.now();
        maxHeartbeatGapMs = Math.max(maxHeartbeatGapMs, now - lastBeat);
        lastBeat = now; heartbeatTicks++;
      }, 10);
      const started = performance.now();
      const { imageData: result } = await ai.inpaintWithModel(source, mask, session.run, { feather: 0 });
      const ms = Math.round(performance.now() - started);
      clearInterval(heartbeatTimer);
      // The worker's tile memo (#246): the same tile again is a hit with the
      // same pixels; a lookup-only run (batch lanes) stores nothing.
      const again = await ai.inpaintWithModel(source, mask, session.run, { feather: 0 });
      const memo = await session.trim(Infinity);
      const memoSame = again.imageData.data.every((value, i) => value === result.data[i])
        && again.imageData.__image16.data.every((value, i) => value === result.__image16.data[i]);
      const laneMask = new Uint8Array(width * width); laneMask.fill(255, 3 * width + 3, 3 * width + 9);
      await ai.inpaintWithModel(source, laneMask, session.run, { feather: 0, memoInsert: false });
      const afterLane = await session.trim(Infinity);
      let changed = 0; let outsideChanges = 0;
      for (let i = 0; i < mask.length; i++) for (let c = 0; c < 3; c++) {
        if (mask[i]) changed += result.data[i * 4 + c] !== source.data[i * 4 + c] ? 1 : 0;
        else outsideChanges += result.__image16.data[i * 4 + c] !== plane[i * 4 + c] ? 1 : 0;
      }
      await session.release();
      const direct = await ai.createInpaintSession(bytes, { prefer: 'wasm', warmUp: false });
      let equalsDirect;
      try {
        const baseline = await ai.inpaintWithModel(source, mask, direct.run, { feather: 0 });
        equalsDirect = result.data.every((value, i) => value === baseline.imageData.data[i])
          && result.__image16.data.every((value, i) => value === baseline.imageData.__image16.data[i]);
      } finally { await direct.release(); }
      return { provider: session.provider, ms, changed, outsideChanges, equalsDirect,
        heartbeatTicks, maxHeartbeatGapMs: Math.round(maxHeartbeatGapMs),
        memoHits: memo.hits, memoEntries: memo.entries, memoSame, laneEntries: afterLane.entries };
    } finally { clearInterval(heartbeatTimer); await session.release(); }
  })()`);
  if (cpu.provider !== 'wasm' || !cpu.changed || cpu.outsideChanges || !cpu.equalsDirect || (cpu.ms > 50 && !cpu.heartbeatTicks)) fail('MI-GAN CPU worker/compositing regression: ' + JSON.stringify(cpu));
  if (cpu.memoHits < 1 || cpu.memoEntries !== 1 || !cpu.memoSame || cpu.laneEntries !== 1) fail('MI-GAN tile memo regression: ' + JSON.stringify(cpu));
  console.log('ok: real MI-GAN CPU worker matches direct pixels and keeps UI responsive:', JSON.stringify(cpu));

  await runManualBrushSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port, root });
}

async function runManualBrushSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port, root }) {
  await forgetRolls({ send, evaluate, waitFor }, port);
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en` });
  await waitFor('manual brush boot', `!!window.negativeConverter && document.getElementById('dustAiStatus')?.dataset.state === 'idle'`);
  await installDialogAutoAccept();
  await wait(300);
  await evaluate(`document.getElementById('studioImportAutoCrop').click()`);
  const doc = await send('DOM.getDocument');
  const input = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#fileInput' });
  await send('DOM.setFileInputFiles', { files: [join(root, 'negative2positive/test-fixtures/negative-sample.jpg')], nodeId: input.result.nodeId });
  await waitFor('manual brush photo', `${ready} && document.getElementById('studioFilename').textContent === 'negative-sample.jpg'`, 150_000);
  await evaluate(`document.getElementById('studioTab-repair').click()`);
  const entry = await evaluate(`({ visible: document.getElementById('aiBrushSection').getBoundingClientRect().height > 0,
    dust: document.getElementById('dustRemovalEnabled').checked })`);
  if (!entry.visible || entry.dust) fail('Manual brush must be visible without enabling dust: ' + JSON.stringify(entry));
  await evaluate(`document.getElementById('aiBrushEnabled').click()`);
  await waitFor('manual brush model ready', `document.getElementById('dustAiStatus').dataset.state === 'ready'`, 120_000);
  if (await evaluate(`document.getElementById('dustRemovalEnabled').checked || Number(document.getElementById('dustAiStatus').dataset.tiles) > 0`)) fail('Enabling the brush must not detect or repair anything');
  await installDownloadCapture(evaluate);
  await evaluate(`document.querySelector('.format-btn[data-format="png"]').click(); document.querySelector('.bitdepth-btn[data-bitdepth="8"]').click()`);
  const exportPixels = async () => {
    await evaluate(`document.getElementById('exportSingleBtn').click()`);
    const entry = await takeDownload(evaluate, waitFor, 'manual brush PNG');
    const png = UPNG.decode(entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength));
    return { width: png.width, height: png.height, data: new Uint8Array(UPNG.toRGBA8(png)[0]) };
  };
  const before = await exportPixels();
  // A settled repair is exported as it is on screen (#246): no MI-GAN tile
  // runs between the export click and the download.
  const exportWithoutRepair = async (label) => {
    await evaluate(`(() => {
      const seen = window.__exportInference = { tiles: 0, texts: [] };
      seen.observer = new MutationObserver(records => {
        for (const { target } of records) if (['running', 'filling'].includes(target.dataset.state)) { seen.tiles++; seen.texts.push(target.textContent); }
      });
      for (const id of ['dustAiStatus', 'dustStatus']) seen.observer.observe(document.getElementById(id), { childList: true });
    })()`);
    const pixels = await exportPixels();
    const seen = await evaluate(`(() => { const seen = window.__exportInference; seen.observer.disconnect();
      delete window.__exportInference; return { tiles: seen.tiles, texts: seen.texts.slice(0, 5) }; })()`);
    if (seen.tiles) fail(`${label}: export re-ran MI-GAN on a settled repair: ` + JSON.stringify(seen));
    console.log(`ok: ${label} exported without inference`);
    return pixels;
  };
  await evaluate(`document.getElementById('zoomInBtn').click(); document.getElementById('zoomInBtn').click(); document.getElementById('zoomInBtn').click()`);
  await wait(500);
  await evaluate(`document.getElementById('aiBrushEnabled').click()`);
  const center = await evaluate(`(() => { const r = document.getElementById('canvasContainer').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...center, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: center.x + 40, y: center.y + 25, button: 'left', buttons: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: center.x + 40, y: center.y + 25, button: 'left', clickCount: 1 });
  await evaluate(`document.getElementById('aiBrushEnabled').click()`);
  const location = await evaluate(`(() => {
    const surface = [...document.querySelectorAll('#canvas, #glCanvas')].find(el => getComputedStyle(el).display !== 'none');
    const rect = surface.getBoundingClientRect();
    const box = document.getElementById('canvasContainer').getBoundingClientRect();
    const x = box.x + box.width / 2; const y = box.y + box.height / 2;
    return { x, y, endX: x + 35, nx: (x - rect.x) / rect.width, ny: (y - rect.y) / rect.height,
      endNx: (x + 35 - rect.x) / rect.width, transform: document.getElementById('canvasTransformWrapper').style.transform };
  })()`);
  if (!location.transform || location.transform.startsWith('matrix(1,')) fail('Zoom regression requires a magnified photo');
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: location.x, y: location.y, button: 'left', clickCount: 1 });
  for (let i = 1; i <= 5; i++) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: location.x + 7 * i, y: location.y, button: 'left', buttons: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: location.endX, y: location.y, button: 'left', clickCount: 1 });
  await waitFor('zoomed manual brush inferred', `Number(document.getElementById('dustAiStatus').dataset.tiles) > 0`, 120_000);
  const transform = await evaluate(`document.getElementById('canvasTransformWrapper').style.transform`);
  if (transform !== location.transform) fail('Painting panned the image');
  const after = await exportPixels();
  let changed = 0; let outside = 0;
  const radius = Math.min(after.width, after.height) * 0.02 / 2 + 7;
  for (let y = 0; y < after.height; y++) for (let x = 0; x < after.width; x++) {
    const o = (y * after.width + x) * 4;
    if (after.data[o] === before.data[o] && after.data[o + 1] === before.data[o + 1] && after.data[o + 2] === before.data[o + 2]) continue;
    changed++;
    if (x < location.nx * after.width - radius || x > location.endNx * after.width + radius || Math.abs(y - location.ny * after.height) > radius) outside++;
  }
  if (!changed || outside) fail('Zoomed repair changed wrong pixels: ' + JSON.stringify({ changed, outside, location }));
  await evaluate(`document.getElementById('undoBtn').click()`);
  await wait(600);
  const undone = await exportPixels();
  if (undone.data.some((v, i) => v !== before.data[i])) fail('Undo did not restore the unpainted photo');
  // Export has its own repair pass: its completion does not imply that the
  // independent background brush pass has released pointer admission. Observe
  // a fresh processing/completion cycle instead of reusing an old run's
  // figures or waiting a fixed number of milliseconds before the next gesture.
  await evaluate(`(() => {
    const status = document.getElementById('dustStatus');
    const probe = window.__manualBrushUi = { cycle: null, events: [] };
    probe.arm = label => { probe.cycle = { label, processing: false, done: false, error: null }; };
    probe.observer = new MutationObserver(() => {
      const text = status.textContent, state = status.dataset.state;
      probe.events.push({ label: probe.cycle?.label, state, text });
      if (!probe.cycle) return;
      if (state === 'working') { probe.cycle.processing = true; probe.cycle.done = false; }
      // Painted repairs without dust removal end with nothing to say about dust.
      else if (state === 'failed') probe.cycle.error = text;
      else if (probe.cycle.processing && state !== 'filling') probe.cycle.done = true;
    });
    probe.observer.observe(status, { childList: true, subtree: true, characterData: true });
    probe.arm('redo');
  })()`);
  // #254: the stroke is drawn on the view's feedback overlay at the next frame.
  const brushDiagnostics = `(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const surface = [...document.querySelectorAll('#canvas, #glCanvas')].find(el => getComputedStyle(el).display !== 'none');
    const points = [{ x: ${location.x}, y: ${location.y + 55} }, { x: ${location.x + 30}, y: ${location.y + 55} }];
    const overlay = document.getElementById('brushFeedback');
    let alpha = 0;
    if (overlay.width && overlay.height) {
      const pixels = overlay.getContext('2d').getImageData(0, 0, overlay.width, overlay.height).data;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) alpha++;
    }
    const rect = surface?.getBoundingClientRect();
    return { cycle: window.__manualBrushUi?.cycle, events: window.__manualBrushUi?.events,
      model: document.getElementById('dustAiStatus').textContent, dust: document.getElementById('dustStatus').textContent,
      enabled: document.getElementById('aiBrushEnabled').checked,
      repairTab: document.getElementById('studioTab-repair').getAttribute('aria-selected'),
      loading: !!document.querySelector('.loading-overlay.visible'), exportDisabled: document.getElementById('exportBtn').disabled,
      surface: surface?.id, bounds: rect && { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      points: points.map(point => { const hit = document.elementFromPoint(point.x, point.y);
        return { ...point, hit: hit?.id || hit?.tagName + '.' + hit?.className, hitsSurface: hit === surface }; }),
      toasts: [...document.querySelectorAll('.toast-message')].map(t => ({ text: t.textContent.slice(0, 120), box: JSON.stringify(t.getBoundingClientRect()) })),
      canvasSize: [document.getElementById('canvas').width, document.getElementById('canvas').height],
      overlaySize: [overlay.width, overlay.height], alpha,
      transform: document.getElementById('canvasTransformWrapper').style.transform };
  })()`;
  const awaitBrushCycle = async label => {
    const settled = await waitFor(label, `window.__manualBrushUi?.cycle?.error || (
      window.__manualBrushUi?.cycle?.done && ${ready}
      && document.getElementById('dustAiStatus').dataset.state === 'ready'
      && !document.querySelector('.loading-overlay.visible') && !document.getElementById('exportBtn').disabled)`, 120_000, { soft: true });
    const diagnostics = await evaluate(brushDiagnostics);
    console.log('manual brush UI readiness:', JSON.stringify(diagnostics));
    if (!settled || diagnostics.cycle?.error) fail(label + ': ' + JSON.stringify(diagnostics));
  };
  try {
    await evaluate(`document.getElementById('redoBtn').click()`);
    await awaitBrushCycle('redo background repair completed before export');
    const redone = await exportWithoutRepair('redo repair');
    if (!redone.data.some((v, i) => v !== before.data[i])) fail('Redo lost manual repair');
    await awaitBrushCycle('manual brush ready after redo export');
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
    const beforeTouch = await evaluate(brushDiagnostics);
    console.log('manual brush touch target:', JSON.stringify(beforeTouch));
    if (!beforeTouch.enabled || beforeTouch.repairTab !== 'true' || beforeTouch.loading
      || beforeTouch.exportDisabled || !beforeTouch.points.every(point => point.hitsSurface)
      || beforeTouch.alpha !== 0) {
      fail('Touch brush target is not ready at its original coordinates: ' + JSON.stringify(beforeTouch));
    }
    const touchTransform = beforeTouch.transform;
    await evaluate(`window.__manualBrushUi.arm('touch'); window.__ncBrush.resetCounters()`);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: location.x, y: location.y + 55 }] });
    const touchStart = await evaluate(brushDiagnostics);
    if (!touchStart.alpha) fail('Touch start was not admitted by the brush: ' + JSON.stringify(touchStart));
    await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: location.x + 30, y: location.y + 55 }] });
    const touchMove = await evaluate(brushDiagnostics);
    if (touchMove.alpha <= touchStart.alpha) fail('Touch move did not extend the admitted brush stroke: ' + JSON.stringify({ touchStart, touchMove }));
    // #254: the stroke is drawn on the feedback overlay only; #canvas takes no
    // put or draw between pointerdown and pointerup, and the overlay is at most
    // the view's size at device resolution.
    const aiStroke = await evaluate(`window.__ncBrush.state()`);
    if (aiStroke.canvasWrites.put || aiStroke.canvasWrites.draw) fail('the AI brush wrote into #canvas while painting: ' + JSON.stringify(aiStroke.canvasWrites));
    const aiView = await evaluate(`(() => { const c = document.getElementById('canvasContainer'); const d = window.devicePixelRatio || 1; return Math.ceil(c.clientWidth * d) * Math.ceil(c.clientHeight * d); })()`);
    if (aiStroke.feedback.width * aiStroke.feedback.height > aiView) fail('the AI brush overlay is larger than the view: ' + JSON.stringify(aiStroke.feedback));
    console.log('manual brush touch admitted:', JSON.stringify({ startAlpha: touchStart.alpha, moveAlpha: touchMove.alpha, writes: aiStroke.canvasWrites, overlay: [aiStroke.feedback.width, aiStroke.feedback.height] }));
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await awaitBrushCycle('touch background repair completed before export');
    const touched = await exportWithoutRepair('touch repair');
    if (!touched.data.some((v, i) => v !== redone.data[i])) fail('Touch brush did not repair the photo');
    const afterTouchTransform = await evaluate(`document.getElementById('canvasTransformWrapper').style.transform`);
    if (afterTouchTransform !== touchTransform) fail('Touch brush panned the photo: ' + JSON.stringify({ before: touchTransform, after: afterTouchTransform }));
  } finally {
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await evaluate(`window.__manualBrushUi?.observer.disconnect(); delete window.__manualBrushUi`);
  }
  await evaluate(`document.getElementById('aiBrushClear').click()`);
  await wait(500);
  const cleared = await exportPixels();
  if (cleared.data.some((v, i) => v !== before.data[i])) fail('Clear repairs did not restore the original');
  await evaluate(`(() => { const e = document.getElementById('coreExposure'); e.value = '24'; e.dispatchEvent(new Event('input', { bubbles:true })); e.dispatchEvent(new Event('change', { bubbles:true })); })()`);
  await wait(1200);
  const adjusted = await exportPixels();
  if (!adjusted.data.some((v, i) => v !== before.data[i])) fail('Exposure change after clearing was not applied');
  await send('Input.dispatchMouseEvent', { type:'mousePressed', x:location.x, y:location.y, button:'left', clickCount:1 });
  await send('Input.dispatchMouseEvent', { type:'mouseReleased', x:location.x, y:location.y, button:'left', clickCount:1 });
  await wait(1500);
  const repainted = await exportPixels();
  let repairedAgain = 0, rolledBack = 0;
  for (let y = 0; y < repainted.height; y++) for (let x = 0; x < repainted.width; x++) {
    const i = (y * repainted.width + x) * 4;
    if ([0,1,2].every(c => repainted.data[i+c] === adjusted.data[i+c])) continue;
    repairedAgain++;
    if (Math.abs(x-location.nx*repainted.width)>radius || Math.abs(y-location.ny*repainted.height)>radius) rolledBack++;
  }
  if (!repairedAgain || rolledBack) fail('Repainting after clear reverted later edits: '+JSON.stringify({repairedAgain,rolledBack}));
  console.log('ok: clear repairs, adjust exposure and repaint preserves every pixel outside the new selection');
  if (!await evaluate(`document.getElementById('dustAiEnabled').checked`)) fail('Manual brush must preserve default AI dust removal');
  await evaluate(`document.getElementById('dustRemovalEnabled').click()`);
  await waitFor('AI dust remains usable with manual strokes', `document.getElementById('dustStatus').dataset.state === 'done'`, 120_000);
  console.log('ok: independent manual AI brush, zoom/pan coordinates, mouse and touch, localized export, undo/redo and AI dust together:', JSON.stringify({ changed, outside }));
  await evaluate(`document.getElementById('dustRemovalEnabled').click(); document.getElementById('studioRestart').click()`);
  await waitFor('restart from original converted', `${ready} && document.getElementById('coreExposure').value === '0'`, 120_000);
  const restarted = await exportPixels();
  if (restarted.width !== before.width || restarted.height !== before.height
      || restarted.data.some((v,i) => v !== before.data[i])) fail('Reprocess from original retained discarded repairs or adjustments');
  console.log('ok: reprocess from original discards manual repairs and restores the original conversion pixels');
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en` });
  await waitFor('default AI dust boot', `!!window.negativeConverter && document.getElementById('dustAiStatus')?.dataset.state === 'idle'`);
  await installDialogAutoAccept();
  await wait(300);
  const dustDoc = await send('DOM.getDocument');
  const dustInput = await send('DOM.querySelector', { nodeId: dustDoc.result.root.nodeId, selector: '#fileInput' });
  await send('DOM.setFileInputFiles', { files: [join(root, 'negative2positive/test-fixtures/negative-sample.jpg')], nodeId: dustInput.result.nodeId });
  await waitFor('default AI dust photo', `${ready} && document.getElementById('studioFilename').textContent === 'negative-sample.jpg'`, 150_000);
  // No dust on the sample: the highest sensitivity again (a new page starts at the default).
  await evaluate(`(() => { const strength = document.getElementById('dustStrengthValue'); strength.value = '10'; strength.dispatchEvent(new Event('change')); })()`);
  await evaluate(`document.getElementById('studioTab-repair').click(); document.getElementById('dustRemovalEnabled').click()`);
  await waitFor('default AI dust automatically loads and repairs', `document.getElementById('dustAiStatus').dataset.state === 'ready' && Number(document.getElementById('dustAiStatus').dataset.tiles) > 0`, 180_000);
  console.log('ok: enabling dust alone automatically loads MI-GAN and repairs with AI');
}
