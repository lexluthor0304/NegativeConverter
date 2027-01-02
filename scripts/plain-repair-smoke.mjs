// A copy from the China mainland App Store in a real browser: the shell says `aiRepair: false`
// (storefront.rs), and the Studio does its repairs without the generative model (plainRepair.js).
// Dust removal, the repair brush and the export work; no model file is asked for, no model worker
// is started, and nothing on the page speaks of one, the search and the professional tools included.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { forgetRolls } from './studio-page.mjs';

const ready = `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`;

// The shell, as far as an export to a file needs it.
function installMainlandShell() {
  const probe = window.__mainland = { workers: [], files: [], chunks: [] };
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(url, options) { super(url, options); probe.workers.push(String(url)); }
  };
  const answers = {
    get_platform_info: () => ({ shell: 'tauri', os: 'macos', arch: 'aarch64', capabilities: { nativeDialogs: true, externalLinks: true, aiRepair: false } }),
    get_memory_info: () => ({ totalBytes: 16 * 1024 ** 3, availableBytes: 8 * 1024 ** 3, os: 'macos' }),
    get_app_version: () => 'plain-repair-smoke',
    native_raw_info: () => ({ available: false }),
    get_webview_compositing: () => ({}),
    desktop_usage_status: () => ({ enabled: false, preview: false }),
    pick_export_file_path: () => '/tmp/mainland.png',
    check_export_destination: () => true,
    begin_export_write: () => { probe.chunks = []; return 1; },
    append_export_chunk: bytes => { probe.chunks.push(new Uint8Array(bytes).slice()); return null; },
    finish_export_write: () => { probe.files.push(new Blob(probe.chunks)); return { saved: true, path: '/tmp/mainland.png' }; },
  };
  window.__TAURI__ = { core: { invoke: async (command, args) => answers[command]?.(args) ?? null } };
}

// Every text and name on the page that could be shown: closed drawers and the other tabs count.
const modelWords = `(() => {
  const about = text => /(?<![A-Za-z])AI(?![A-Za-z])|MI-GAN/.test(text) || /onnx|repair model|修复模型/i.test(text);
  const away = element => { for (let at = element; at; at = at.parentElement) {
    if (at.matches('script, style, template') || (at.hidden && !at.matches('.studio-pane'))) return true; } return false; };
  const found = [];
  for (const element of document.body.querySelectorAll('*')) {
    const own = [...element.childNodes].filter(node => node.nodeType === 3).map(node => node.data);
    for (const text of [...own, element.title, element.getAttribute('aria-label'), element.placeholder]) {
      if (text && about(text) && !away(element)) found.push(element.tagName + '#' + element.id + ': ' + text.trim());
    }
  }
  return found;
})()`;

export async function runPlainRepairSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port, root }) {
  const fixture = join(root, 'negative2positive', 'test-fixtures', 'negative-sample.jpg');
  const output = join(root, 'output', 'plain-repair');
  mkdirSync(output, { recursive: true });
  const shoot = async name => writeFileSync(join(output, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  const speaksOfNoModel = async where => {
    for (const language of ['en', 'zh']) {
      await evaluate(`(() => { const select = document.getElementById('languageSelect'); select.value = '${language}'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await wait(150);
      const words = await evaluate(modelWords);
      if (words.length) fail(`${where} (${language}) speaks of a model: ` + JSON.stringify(words));
      await shoot(`${where.replaceAll(' ', '-')}-${language}`);
    }
  };
  // The search (Cmd K) lists what it finds for a word, hidden tools too.
  const search = async word => {
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }))`);
    await waitFor('the search opens', `!!document.querySelector('dialog.finder[open]')`, 5_000);
    return evaluate(`(() => { const dialog = document.querySelector('dialog.finder'), input = dialog.querySelector('input');
      input.value = ${JSON.stringify(word)}; input.dispatchEvent(new Event('input', { bubbles: true }));
      const found = [...dialog.querySelectorAll('li')].map(row => row.textContent); dialog.close(); return found; })()`);
  };
  const exportPng = async label => {
    const count = await evaluate('window.__mainland.files.length');
    await evaluate(`document.querySelector('.format-btn[data-format="png"]').click(); document.querySelector('.bitdepth-btn[data-bitdepth="8"]').click();
      document.getElementById('exportSingleBtn').click()`);
    await waitFor(`${label} is written`, `window.__mainland.files.length > ${count} && ${ready} && !document.getElementById('exportSingleBtn').disabled
      && !document.querySelector('.loading-overlay.visible')`, 90_000);
  };
  const paint = (across, down) => evaluate(`(() => {
    const surface = [...document.querySelectorAll('#canvas, #glCanvas')].find(el => getComputedStyle(el).display !== 'none');
    const rect = surface.getBoundingClientRect();
    const at = dx => ({ bubbles: true, cancelable: true, pointerId: 12, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1,
      clientX: rect.x + rect.width * ${across} + dx, clientY: rect.y + rect.height * ${down} });
    surface.dispatchEvent(new PointerEvent('pointerdown', at(0)));
    for (const dx of [6, 12]) surface.dispatchEvent(new PointerEvent('pointermove', at(dx)));
    surface.dispatchEvent(new PointerEvent('pointerup', { ...at(12), buttons: 0 }));
  })()`);
  const repaired = (label, strokes) => waitFor(label, `${ready} && (() => { const s = window.__ncAiRepair.state();
    return s.strokes === ${strokes} && s.status === 'ready' && s.provider === 'opencv' && !s.repairing && !s.marked && !s.queued; })()`, 60_000);

  await forgetRolls({ send, evaluate, waitFor }, port);
  const script = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${installMainlandShell})()` });
  try {
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en&debug=1` });
    await waitFor('the mainland copy opens', `!!window.negativeConverter && !!window.__ncAiRepair`);
    await installDialogAutoAccept();
    await speaksOfNoModel('start page');

    const doc = await send('DOM.getDocument');
    const input = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#fileInput' });
    await send('DOM.setFileInputFiles', { files: [fixture], nodeId: input.result.nodeId });
    await waitFor('the photo is developed', `${ready} && document.getElementById('studioFilename').textContent === 'negative-sample.jpg'`, 90_000);

    // Dust removal, as it has always worked without the model.
    await evaluate(`document.getElementById('studioTab-repair').click();
      // The sample has no dust on it: at the highest sensitivity its smallest highlights stand in.
      { const strength = document.getElementById('dustStrengthValue'); strength.value = '10'; strength.dispatchEvent(new Event('change')); }
      document.getElementById('dustRemovalEnabled').click()`);
    await waitFor('dust is removed', `${ready} && document.getElementById('dustStatus').dataset.state === 'done'`, 60_000);
    await exportPng('the photo without its dust');

    // The repair brush: a stroke, and another after the session was released.
    await evaluate(`document.getElementById('aiBrushEnabled').click()`);
    await waitFor('the brush can paint', `getComputedStyle(document.getElementById('canvasContainer')).cursor === 'crosshair'`, 10_000);
    await paint(0.3, 0.4);
    await repaired('the stroke is repaired', 1);
    await exportPng('the photo with the stroke');
    const change = await evaluate(`(async () => {
      const [before, after] = await Promise.all(window.__mainland.files.slice(-2).map(async file => {
        const bitmap = await createImageBitmap(file), canvas = new OffscreenCanvas(bitmap.width, bitmap.height), context = canvas.getContext('2d');
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height);
      }));
      const box = { left: 1, top: 1, right: 0, bottom: 0, pixels: 0, size: [after.width, after.height], same: before.width === after.width && before.height === after.height };
      for (let i = 0; i < after.data.length; i += 4) {
        if (before.data[i] === after.data[i] && before.data[i + 1] === after.data[i + 1] && before.data[i + 2] === after.data[i + 2]) continue;
        const x = (i / 4 % after.width) / after.width, y = Math.floor(i / 4 / after.width) / after.height;
        box.pixels++;
        box.left = Math.min(box.left, x); box.right = Math.max(box.right, x); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y);
      }
      return box;
    })()`);
    if (!change.same || !change.pixels || change.left < 0.2 || change.right > 0.45 || change.top < 0.3 || change.bottom > 0.5) {
      fail('the export does not hold the repaired stroke, and nothing else: ' + JSON.stringify(change));
    }
    if (await evaluate(`window.__ncAiRepair.release()`) !== true) fail('the session was not released');
    await paint(0.6, 0.6);
    await repaired('the stroke after a release is repaired', 2);

    // Every text, the professional tools and the search: a speck's size is there, a model is not.
    await speaksOfNoModel('retouch tab');
    await evaluate(`if (!document.getElementById('studioAdvancedPanels').checked) document.getElementById('studioAdvancedPanels').click()`);
    await waitFor('the professional tools show', `document.getElementById('studioAiModel').hidden === false`, 5_000);
    await evaluate(`document.getElementById('studioAiModel').open = true; document.getElementById('dustMaxSize').scrollIntoView({ block: 'center' })`);
    await speaksOfNoModel('professional tools');
    const drawer = await evaluate(`({ name: document.querySelector('#studioAiModel > summary').textContent.trim(),
      shown: [...document.querySelectorAll('#studioAiModel input, #studioAiModel button')].filter(control => control.getClientRects().length).map(control => control.id) })`);
    if (drawer.name !== '除尘' || !drawer.shown.includes('dustMaxSize') || drawer.shown.some(id => !id.startsWith('dustMaxSize'))) fail('the drawer of the speck size: ' + JSON.stringify(drawer));
    for (const word of ['AI', 'model', 'onnx', '模型']) {
      const found = (await search(word)).filter(text => /(?<![A-Za-z])AI(?![A-Za-z])|onnx|修复模型|repair model/.test(text));
      if (found.length) fail(`the search finds a model for "${word}": ` + JSON.stringify(found));
    }
    if (!(await search('dust size')).length) fail('the search does not find the size of a speck');

    const used = await evaluate(`({ workers: window.__mainland.workers.filter(url => /aiInpaint/i.test(url)),
      files: performance.getEntriesByType('resource').map(entry => entry.name).filter(name => /migan.*onnx/i.test(name)) })`);
    if (used.workers.length || used.files.length) fail('the model was asked for: ' + JSON.stringify(used));
    console.log(`ok: a mainland store copy removes dust, repairs two strokes and exports them without a model (${change.pixels} pixels), and never speaks of one`);
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script.result.identifier });
  }
}
