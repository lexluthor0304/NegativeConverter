// Roll analysis smoke: four synthetic strips are imported together. Three are Ultra
// Max (one of them with denser frames), the fourth is a Portra strip. "Measure the
// roll again" must match the three to one film, record the exposure offset of the
// denser one and say that the Portra strip is another film, printed on its own;
// "Treat each on its own" must release them all.
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function runRollAnalysisSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port, root }) {
  const fixtures = ['negative-strip-dx.png', 'negative-strip-dx-dark.png', 'negative-strip-other.png']
    .map((name) => join(root, 'negative2positive', 'test-fixtures', name));
  // A film is matched from three photos on: the first strip comes in twice.
  const folder = await mkdtemp(join(tmpdir(), 'roll-analysis-'));
  fixtures.push(join(folder, 'negative-strip-dx-2.png'));
  await copyFile(fixtures[0], fixtures[3]);

  const previousOrigin = await evaluate('performance.timeOrigin');
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en` });
  await waitFor('roll analysis workspace boot', `performance.timeOrigin !== ${previousOrigin} && document.readyState === 'complete' && !!window.negativeConverter && (!!document.getElementById('fileInput') && !!document.getElementById('analyzeRollBtn'))`);
  await installDialogAutoAccept();
  await wait(300);
  const automaticRollWasEnabled = await evaluate(`(() => {
    // This scenario explicitly tests the manual analyse/clear buttons. Do not
    // let a slower background thumbnail pass turn it into a second analysis.
    const autoRoll = document.getElementById('autoRollOnImport');
    const automatic = autoRoll.checked; if (automatic) autoRoll.click();
    window.__rollToasts = [];
    new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1) window.__rollToasts.push(node.textContent);
    }).observe(document.getElementById('toastContainer'), { childList: true });
    return automatic;
  })()`);

  const doc = await send('DOM.getDocument');
  const input = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#fileInput' });
  if (!input.result?.nodeId) fail('#fileInput not found');
  await send('DOM.setFileInputFiles', { files: fixtures, nodeId: input.result.nodeId });
  const ready = `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`;
  await waitFor('roll strips imported', `${ready} && document.querySelectorAll('.file-list-item').length === 4`, 150_000);
  // The first by name is open; this scenario starts from the thinner strip.
  await evaluate(`document.querySelector('.file-list-name[data-index="0"]').click()`);
  await waitFor('first strip opened', `${ready} && document.getElementById('studioFilename').textContent === 'negative-strip-dx.png'`, 150_000);
  await wait(500);

  // The project file the menu writes, read back.
  const savedRoll = () => evaluate(`(async () => {
    const revoke = URL.revokeObjectURL, click = HTMLAnchorElement.prototype.click;
    let written = null; URL.revokeObjectURL = () => {};
    HTMLAnchorElement.prototype.click = function () { if (this.download.endsWith('.ncroll.json')) written = fetch(this.href).then(answer => answer.json()); else click.call(this); };
    try {
      document.getElementById('studioSaveProject').click();
      for (let tries = 0; !written && tries < 200; tries++) await new Promise(resolve => setTimeout(resolve, 25));
      return await written;
    } finally { URL.revokeObjectURL = revoke; HTMLAnchorElement.prototype.click = click; }
  })()`);

  const before = await evaluate(`(() => ({
    groupVisible: document.getElementById('rollAnalysisGroup').style.display !== 'none',
    analyzeEnabled: !document.getElementById('analyzeRollBtn').disabled,
    clearEnabled: !document.getElementById('clearRollAnalysisBtn').disabled,
    status: document.getElementById('rollAnalysisStatus').textContent,
    selected: document.querySelectorAll('.file-list-item').length
  }))()`);
  console.log('roll analysis before:', JSON.stringify(before));
  if (!before.groupVisible || !before.analyzeEnabled || before.clearEnabled) fail('roll analysis controls not in the expected initial state: ' + JSON.stringify(before));

  // These arrays are compared to the source fixture list, not visual order.
  const buttonsBySourceIndex = `[...document.querySelectorAll('.file-list-name')].sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index))`;
  const thumbnailUrls = `${buttonsBySourceIndex}.map(button => button.querySelector('img.file-list-thumbnail').src)`;
  const thumbnailMeans = `(async () => {
    const out = [];
    for (const button of ${buttonsBySourceIndex}) {
      const img = button.querySelector('img.file-list-thumbnail');
      const bitmap = await createImageBitmap(await (await fetch(img.src)).blob());
      const c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height;
      const ctx = c.getContext('2d'); ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 16) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      out.push([r / n, g / n, b / n].map(Math.round));
    }
    return out;
  })()`;
  const previewsReady = `document.querySelectorAll('.file-list-name[data-preview-state="ready"] img.file-list-thumbnail').length === 4 && document.querySelectorAll('.file-list-name[aria-busy="true"]').length === 0`;
  // Ordinary background previews are already converted positives; compare to
  // independently decoded source negatives, not to a now-obsolete raw tile.
  const rawMeans = await evaluate(`(async () => {
    const out = [];
    for (const name of ['negative-strip-dx.png', 'negative-strip-dx-dark.png', 'negative-strip-other.png']) {
      const bitmap = await createImageBitmap(await (await fetch('/test-fixtures/' + name)).blob(), { resizeWidth: 144, resizeQuality: 'low' });
      const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
      const context = canvas.getContext('2d'); context.drawImage(bitmap, 0, 0); bitmap.close();
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const sums = [0, 0, 0]; let count = 0;
      for (let i = 0; i < pixels.length; i += 16) { for (let c = 0; c < 3; c++) sums[c] += pixels[i + c]; count++; }
      out.push(sums.map(value => Math.round(value / count)));
    }
    return out;
  })()`);
  // Thumbnails intentionally yield to the active photo and import analysis.
  await waitFor('background processed roll thumbnails ready', previewsReady, 120_000);
  const thumbsBefore = await evaluate(thumbnailMeans);
  const urlsBefore = await evaluate(thumbnailUrls);
  await evaluate(`document.getElementById('analyzeRollBtn').click()`);
  await waitFor('roll analysis finished', `${ready} && document.getElementById('rollAnalysisStatus').dataset.matched === '3/4'`, 180_000);
  await waitFor('roll-adjusted processed thumbnails ready', `${ready} && ${previewsReady}`, 120_000);

  const after = await evaluate(`(() => ({
    status: document.getElementById('rollAnalysisStatus').textContent,
    frame: document.getElementById('rollAnalysisFrameStatus').textContent,
    filmBase: document.getElementById('filmBaseValues').textContent,
    badges: ${buttonsBySourceIndex}.map(button => [...button.closest('.file-list-item').querySelectorAll('.file-list-badge')].map(b => b.className.replace('file-list-badge', '').trim() + ':' + b.textContent)),
    toasts: window.__rollToasts.slice(),
    clearEnabled: !document.getElementById('clearRollAnalysisBtn').disabled
  }))()`);
  console.log('roll analysis after:', JSON.stringify(after));
  if (!/3 of 4 photos share one measurement/.test(after.status)) fail('roll summary missing: ' + after.status);
  if (!/Different from the rest: negative-strip-other\.png/.test(after.status)) fail('Portra strip was not flagged as the outlier: ' + after.status);
  // A photo that follows the roll has nothing to say about it.
  if (after.frame !== '') fail('current frame is not locked to the roll: ' + after.frame);
  if (!after.toasts.some((t) => /3 of 4 photos now share one color balance/.test(t))) fail('roll analysis toast missing: ' + JSON.stringify(after.toasts));
  // Another film is printed on its own measurement: said in the panel, and no question on the strip.
  if (after.badges.some((list) => list.some((b) => /needs-review/.test(b)))) fail('a photo of another film is to be checked: ' + JSON.stringify(after.badges));
  if (!after.clearEnabled) fail('clear button stays disabled after an analysis');
  // Before and after roll analysis every tile must be a positive. In addition,
  // the locked inliers must actually receive refreshed pixels, not just badges.
  const thumbsAfter = await evaluate(thumbnailMeans);
  const urlsAfter = await evaluate(thumbnailUrls);
  console.log('roll analysis thumbnails:', JSON.stringify({ sourceNegatives: rawMeans, before: thumbsBefore, after: thumbsAfter }));
  if (thumbsBefore.length !== 4 || thumbsAfter.length !== 4) fail('expected four thumbnails: ' + JSON.stringify({ thumbsBefore, thumbsAfter }));
  for (const index of [0, 1, 2]) {
    const redShare = (rgb) => rgb[0] / Math.max(1, rgb[0] + rgb[1] + rgb[2]);
    for (const [phase, thumbnails] of [['before analysis', thumbsBefore], ['after analysis', thumbsAfter]]) {
      if (redShare(thumbnails[index]) > redShare(rawMeans[index]) - 0.02) fail(`thumbnail ${index} still looks like the negative ${phase}: ` + JSON.stringify({ raw: rawMeans[index], actual: thumbnails[index] }));
    }
  }
  if (![0, 1].some(index => urlsBefore[index] !== urlsAfter[index])) fail('roll locking did not change either inlier thumbnail');
  const rollBase = after.filmBase.match(/(\d+) \/ (\d+) \/ (\d+)/);
  if (!rollBase) fail('film base values missing after roll analysis: ' + after.filmBase);

  // The denser strip shares the roll base and carries a negative exposure offset.
  await evaluate(`document.querySelector('.file-list-name[data-index="1"]').click()`);
  await waitFor('dark strip opened', `${ready} && document.getElementById('studioFilename').textContent === 'negative-strip-dx-dark.png'`, 150_000);
  await wait(600);
  const dark = await evaluate(`(() => ({
    frame: document.getElementById('rollAnalysisFrameStatus').textContent,
    filmBase: document.getElementById('filmBaseValues').textContent
  }))()`);
  console.log('roll analysis dark strip:', JSON.stringify(dark));
  const darkBase = dark.filmBase.match(/(\d+) \/ (\d+) \/ (\d+)/);
  if (!darkBase || darkBase[1] !== rollBase[1] || darkBase[2] !== rollBase[2] || darkBase[3] !== rollBase[3]) fail('locked frames do not share the roll film base: ' + JSON.stringify({ rollBase: rollBase.slice(1), darkBase: darkBase && darkBase.slice(1) }));
  if (dark.frame !== '') fail('the denser strip is not locked to the roll: ' + dark.frame);
  // What the saved roll says of them.
  const saved = await savedRoll();
  const place = (name) => saved.files.find((file) => file.name === name)?.settings?.rollFrame;
  const [first, denser, portra] = ['negative-strip-dx.png', 'negative-strip-dx-dark.png', 'negative-strip-other.png'].map(place);
  console.log('roll analysis saved:', JSON.stringify([first, denser, portra].map((frame) => frame && { locked: frame.locked, outlier: frame.outlier, offsetStops: frame.offsetStops })));
  if (!first?.locked || !denser?.locked || !(denser.offsetStops < first.offsetStops - .1) || portra?.locked) fail('denser strip should carry a negative exposure offset: ' + JSON.stringify([first, denser, portra]));

  // The Portra strip keeps its own analysis and says why.
  await evaluate(`document.querySelector('.file-list-name[data-index="2"]').click()`);
  await waitFor('other strip opened', `${ready} && document.getElementById('studioFilename').textContent === 'negative-strip-other.png'`, 150_000);
  await wait(600);
  const other = await evaluate(`document.getElementById('rollAnalysisFrameStatus').textContent`);
  if (!/differs from the roll \(another film\)/.test(other)) fail('outlier frame status missing: ' + other);

  // Clearing releases every frame.
  await evaluate(`document.getElementById('clearRollAnalysisBtn').click()`);
  await waitFor('cleared roll previews ready', `${ready} && ${previewsReady} && document.getElementById('rollAnalysisStatus').dataset.matched === ''`, 120_000);
  const cleared = await evaluate(`(() => ({
    status: document.getElementById('rollAnalysisStatus').textContent,
    frame: document.getElementById('rollAnalysisFrameStatus').textContent,
    clearEnabled: !document.getElementById('clearRollAnalysisBtn').disabled
  }))()`);
  console.log('roll analysis cleared:', JSON.stringify(cleared));
  if (!/Not matched yet/.test(cleared.status) || cleared.frame !== '' || cleared.clearEnabled) fail('clear roll analysis did not reset the roll: ' + JSON.stringify(cleared));
  const urlsCleared = await evaluate(thumbnailUrls);
  if (![0, 1].some(index => urlsCleared[index] !== urlsAfter[index])) fail('clearing roll analysis retained both locked inlier previews');
  if (automaticRollWasEnabled) await evaluate(`document.getElementById('autoRollOnImport').click()`);
  await rm(folder, { recursive: true, force: true });

  console.log('ok: roll analysis matches three strips of one film, offsets the denser one, names the Portra strip as another film and clears cleanly');
}
