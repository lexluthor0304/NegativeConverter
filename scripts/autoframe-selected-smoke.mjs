import { FILM_FRAMES } from './film-frames.mjs';

// #229 R1-098: four frames of B&W film. One of them, scanned askew under a bluish light, looks like
// a slide on its own, and only its roll says that it is B&W film. Its edges are still searched the way its
// own type asks for, on import and whenever the crop is measured again.
export async function runAutoFrameSelectedSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port }) {
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en&debug=1&sharedPlanes=0` });
  await waitFor('Selected boot', `!!window.__ncHiddenJobs?.forgetFrameSettings && !!window.negativeConverter`);
  await installDialogAutoAccept();
  await wait(1000);
  await evaluate(FILM_FRAMES);
  const previous = await evaluate(`localStorage.getItem('nc_auto_roll_import_v1')`);
  try {
    await evaluate(`(async () => {
      localStorage.setItem('nc_auto_roll_import_v1', 'on');
      document.getElementById('autoRollOnImport').checked = true;
      for (const id of ['importFilmTypeAuto', 'studioImportAutoCrop']) {
        const control = document.getElementById(id); if (!control.checked) control.click();
      }
      const p = window.__afSelected = { posts: [], projects: [] };
      const original = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function(message, transfer) {
        if (message?.type === 'analyze-import' && message.frame) p.posts.push({ width: message.width, height: message.height,
          frameFilmType: message.frame.frameFilmType, returnPlanes: Boolean(message.returnPlanes) });
        if (message?.type === 'analyze-frame') p.posts.push({ width: message.width, height: message.height, current: true,
          frameFilmType: message.options?.frameFilmType, scoringFilmType: message.options?.settings?.filmType });
        return original.call(this, message, transfer);
      };
      const revoke = URL.revokeObjectURL.bind(URL), pending = new Set();
      URL.revokeObjectURL = url => { if (!pending.has(url)) revoke(url); };
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function() {
        if (!this.download.endsWith('.ncroll.json')) return click.call(this);
        const url = this.href; pending.add(url);
        p.projects.push(fetch(url).then(response => response.json()).finally(() => { pending.delete(url); revoke(url); }));
      };
      const { detectFilmType } = await import('/src/analysis/filmTypeDetection.js');
      const { planLineSearch } = await import('/src/analysis/autoFramePreview.js');
      const files = new DataTransfer(), rad = 2 * Math.PI / 180, light = [1.08, 1, 1.23];
      for (const [n, picture] of [1, 3, 4, 5].entries()) {
        const odd = n === 2, height = 600;
        if (!odd) { files.items.add(await window.__filmFile('bw', picture, 'af-selected-' + n + '.png', { width: 910 + n * 10, height, lastModified: n })); continue; }
        const width = 900, print = await window.__filmFrame('bw', picture, { width: 540, height: 360 });
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.fillStyle = 'rgb(8, 8, 8)'; ctx.fillRect(0, 0, width, height);
        ctx.translate(width / 2, height / 2); ctx.rotate(rad); ctx.drawImage(print, -270, -180); ctx.setTransform(1, 0, 0, 1, 0, 0);
        const image = ctx.getImageData(0, 0, width, height);
        for (let i = 0; i < image.data.length; i += 4) for (let c = 0; c < 3; c++) image.data[i + c] *= light[c];
        p.own = { verdict: detectFilmType(image), lineSearch: planLineSearch(image, { enabled: true, filmType: 'positive' }).record };
        ctx.putImageData(image, 0, 0);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        files.items.add(new File([blob], 'af-selected-' + n + '.png', { type: 'image/png', lastModified: n }));
      }
      const input = document.getElementById('folderInput'); input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    const ready = `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`;
    await waitFor('Selected roll analysed', `${ready} && document.getElementById('rollAnalysisStatus').dataset.matched === '4/4'`, 180_000);
    const save = async () => {
      await evaluate(`document.getElementById('studioSaveProject').click()`);
      await waitFor('Selected recipe snapshot', `window.__afSelected.projects.length > 0`);
      return evaluate(`window.__afSelected.projects.shift()`);
    };
    const before = (await save()).files.find(file => file.name === 'af-selected-2.png');
    const own = await evaluate(`window.__afSelected.own`);
    if (own.verdict.filmType !== 'positive' || own.lineSearch.reason !== 'colour') {
      fail('Selected fixture has no own/roll gate disagreement: ' + JSON.stringify(own));
    }
    if (before?.settings?.filmType !== 'bw' || before.settings.filmTypeReason !== 'roll' || !before.settings.cropRegion) {
      fail('the imported frame was not cropped and automatically grouped as B&W: ' + JSON.stringify(before));
    }
    for (const unset of [false, true]) {
      const count = await evaluate(`window.__afSelected.posts.filter(post => post.width === 900).length`);
      if (unset && !await evaluate(`window.__ncHiddenJobs.forgetFrameSettings(2)`)) fail('could not unset the background frame recipe');
      await evaluate(`document.getElementById('scopeRoll').click(); document.getElementById('autoFrameBtn').click()`);
      await waitFor('Selected frame settled', `${ready} && !document.getElementById('autoFrameBtn').disabled && window.__afSelected.posts.filter(post => post.width === 900).length > ${count}`, 90_000);
      await evaluate(`document.getElementById('scopePhoto').click()`);
      const request = await evaluate(`window.__afSelected.posts.filter(post => post.width === 900).at(-1)`);
      if (request.frameFilmType !== 'positive' || !request.returnPlanes) fail('Selected lost the own-type gate or ownership: ' + JSON.stringify(request));
      const after = (await save()).files.find(file => file.name === 'af-selected-2.png');
      if (after.settings.filmType !== 'bw' || after.settings.filmTypeReason !== 'roll') fail('Selected erased automatic roll grouping');
      if (after.settings.rotationAngle !== before.settings.rotationAngle || JSON.stringify(after.settings.cropRegion) !== JSON.stringify(before.settings.cropRegion)) {
        fail('Selected/import geometry differs (unset=' + unset + '): ' + JSON.stringify([before.settings, after.settings]));
      }
    }
    const posts = await evaluate(`window.__afSelected.posts.filter(post => post.width === 900)`);
    if (posts.some(post => post.frameFilmType !== 'positive')) fail('import and Selected sent different gates: ' + JSON.stringify(posts));
    await evaluate(`document.querySelector('.file-list-name[data-index="2"]').click()`);
    await wait(1000);
    await waitFor('Current grouped frame opened', `${ready} && !document.getElementById('autoFrameBtn').disabled`);
    await evaluate(`document.getElementById('autoFrameBtn').click()`);
    await waitFor('Current frame settled', `${ready} && window.__afSelected.posts.some(post => post.width === 900 && post.current)`, 90_000);
    const current = await evaluate(`window.__afSelected.posts.filter(post => post.width === 900 && post.current).at(-1)`);
    if (current.frameFilmType !== 'positive' || current.scoringFilmType !== 'bw') {
      fail('Current changed the own gate or grouped scoring type at the Studio undo boundary: ' + JSON.stringify(current));
    }
    const afterCurrent = (await save()).files.find(file => file.name === 'af-selected-2.png');
    if (afterCurrent.settings.rotationAngle !== before.settings.rotationAngle
      || JSON.stringify(afterCurrent.settings.cropRegion) !== JSON.stringify(before.settings.cropRegion)) {
      fail('Current/Selected/import geometry differs: ' + JSON.stringify([before.settings, afterCurrent.settings]));
    }
    console.log('ok: import, Selected and Current use the own positive gate for a B&W-grouped frame; Studio edit boundary, crop and roll scoring preserved');
  } finally {
    await evaluate(`(() => { const before = ${JSON.stringify(previous)};
      if (before === null) localStorage.removeItem('nc_auto_roll_import_v1'); else localStorage.setItem('nc_auto_roll_import_v1', before);
    })()`).catch(() => {});
  }
}
