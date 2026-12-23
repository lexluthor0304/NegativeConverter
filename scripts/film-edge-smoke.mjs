// Film edge reader smoke: a synthetic 35mm strip with DX edge barcodes
// (test-fixtures/negative-strip-dx.png, DX 95-7 = Kodak Ultra Max 400) is
// imported through the real file input. The import must decode the code, name
// the stock, offer its preset, print from the strip's own clear film and badge
// the file, and a plain frame without perforations (negative-plain.png) must
// report that no code was found. The older negative-sample fixtures carry the
// app's own rendered border with DX 82-3, so they are not usable as a negative
// control.
import { join } from 'node:path';

export async function runFilmEdgeSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port, root }) {
  const strip = join(root, 'negative2positive', 'test-fixtures', 'negative-strip-dx.png');
  const plain = join(root, 'negative2positive', 'test-fixtures', 'negative-plain.png');

  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en` });
  await waitFor('film edge workspace boot', `!!window.negativeConverter`);
  await installDialogAutoAccept();
  await wait(300);
  await evaluate(`(() => {
    window.__filmEdgeToasts = [];
    const container = document.getElementById('toastContainer');
    new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType === 1) window.__filmEdgeToasts.push(node.textContent);
      }
    }).observe(container, { childList: true });
  })()`);

  const setFiles = async (files) => {
    const doc = await send('DOM.getDocument');
    const input = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#fileInput' });
    if (!input.result?.nodeId) fail('#fileInput not found');
    await send('DOM.setFileInputFiles', { files, nodeId: input.result.nodeId });
  };

  const open = async (index, name) => {
    await evaluate(`document.querySelector('.file-list-name[data-index="${index}"]').click()`);
    await waitFor(`${name} opened`,
      `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy && document.getElementById('studioFilename').textContent === '${name}'`,
      150_000);
    await wait(500);
  };

  await setFiles([strip, plain]);
  // By name the plain frame stands first and is the one that opens.
  await waitFor('strip imported and converted',
    `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy && document.getElementById('studioFilename').textContent === 'negative-plain.png'`,
    150_000);
  await open(0, 'negative-strip-dx.png');
  await wait(300);

  const detected = await evaluate(`(() => ({
    toasts: window.__filmEdgeToasts.slice(),
    groupVisible: document.getElementById('filmEdgeGroup').style.display !== 'none',
    status: document.getElementById('filmEdgeStatus').textContent,
    preset: document.getElementById('filmPreset').value,
    filmType: document.querySelector('.film-type-btn.active')?.dataset.type,
    filmBase: document.getElementById('filmBaseValues').textContent,
    badges: [...document.querySelectorAll('.file-list-badge.film-stock')].map((el) => el.textContent),
    applyVisible: document.getElementById('applyFilmEdgePresetBtn').style.display !== 'none',
    baseVisible: document.getElementById('useFilmEdgeBaseBtn').style.display !== 'none'
  }))()`);
  console.log('film edge evidence:', JSON.stringify(detected));
  if (!detected.groupVisible) fail('film edge group is hidden after importing a strip with DX codes');
  if (!/95-7/.test(detected.status) || !/ULTRA MAX 400/i.test(detected.status)) fail('film edge status does not name DX 95-7 / Ultra Max: ' + detected.status);
  if (!/frames 30[–-]32/.test(detected.status)) fail('film edge status does not list the decoded frame range: ' + detected.status);
  if (!detected.toasts.some((t) => /The film’s edge says .*ULTRA MAX 400/i.test(t))) fail('detection toast missing: ' + JSON.stringify(detected.toasts));
  if (detected.toasts.some((t) => /Applied the|Film base taken/i.test(t))) fail('detection must only suggest, not apply: ' + JSON.stringify(detected.toasts));
  // Detection suggests a preset; its button applies it.
  if (detected.preset !== 'none') fail('the detected preset was applied on import: ' + detected.preset);
  if (detected.filmType !== 'color') fail('film type changed unexpectedly: ' + detected.filmType);
  // The synthetic rebate is (215,150,95): the print is made from the film's own clear
  // edge, so there is nothing for the button to take.
  const base = detected.filmBase.match(/(\d+) \/ (\d+) \/ (\d+)/)?.slice(1).map(Number);
  if (!base || [215, 150, 95].some((value, c) => Math.abs(base[c] - value) > 6)) fail('the film base is not the strip\'s clear film: ' + detected.filmBase);
  if (!detected.badges.some((t) => /ULTRA MAX/i.test(t))) fail('file list has no film stock badge: ' + JSON.stringify(detected.badges));
  if (!detected.applyVisible) fail('apply detected film button hidden');
  if (detected.baseVisible) fail('the film base of the edge is offered though it is the one in use');

  // The button applies the detected film.
  // Model preloading may publish an unrelated toast after the button's own
  // acknowledgement. Require a fresh matching message, not the newest toast.
  await evaluate(`window.__filmEdgeActionToastStart = window.__filmEdgeToasts.length; document.getElementById('applyFilmEdgePresetBtn').click()`);
  await waitFor('detected film applied', `document.getElementById('filmPreset').value === 'gold-warm'
    && window.__filmEdgeToasts.slice(window.__filmEdgeActionToastStart).some(text => /Applied the .*ULTRA MAX 400.* preset/i.test(text))`, 20_000);
  const applied = await evaluate(`window.__filmEdgeToasts.slice(window.__filmEdgeActionToastStart).find(text => /Applied the .*ULTRA MAX 400.* preset/i.test(text))`);
  if (!/Applied the .*ULTRA MAX 400.* preset/i.test(applied)) fail('apply button toast missing: ' + applied);

  // A frame without perforations reports no code and gets no badge.
  await open(1, 'negative-plain.png');
  const plainResult = await evaluate(`(() => ({
    groupVisible: document.getElementById('filmEdgeGroup').style.display !== 'none',
    status: document.getElementById('filmEdgeStatus').textContent,
    badges: [0, 1].map(index => document.querySelector('.file-list-name[data-index="' + index + '"]').closest('.file-list-item').querySelector('.file-list-badge.film-stock')?.textContent || null),
    applyVisible: document.getElementById('applyFilmEdgePresetBtn').style.display !== 'none'
  }))()`);
  console.log('film edge plain-frame evidence:', JSON.stringify(plainResult));
  if (!plainResult.groupVisible || !/No DX edge code found/.test(plainResult.status)) fail('plain frame did not report a missing code: ' + JSON.stringify(plainResult));
  if (plainResult.applyVisible) fail('apply button shown without a detected film');
  if (!plainResult.badges[0] || plainResult.badges[1]) fail('badges are not per file: ' + JSON.stringify(plainResult.badges));

  console.log('ok: film edge reader decodes DX 95-7 on import, prints from the clear film of the strip, offers the Ultra Max preset, badges the strip and stays quiet on a plain frame');
}
