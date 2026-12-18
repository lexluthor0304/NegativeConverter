// The automatic colour correction is the user's choice: a new photo has none,
// the Edit pane's "One-click color correction" is the open photo's switch
// (off again brings the automatic gray point back, so the export is the one
// of a photo that was never corrected), "whole roll" carries the choice to
// every photo, opened or not, in one undo step, the roll's choice is what a
// photo added later starts with, and it is saved with the project.
export async function runColorCorrectionSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port }) {
  const ready = `document.body.classList.contains('studio-ready')&&!document.body.dataset.studioBusy`;
  // Settled includes the semantic pass: it moves the automatic gray point
  // (or, on a corrected photo, the measurement) a moment after the photo opens.
  const settled = `${ready}&&!window.__ncAnalysis.pendingDetection()&&!window.__ncAnalysis.converting()&&!window.__ncTwoStage.status().pending&&!window.__ncTwoStage.status().provisional&&!window.__ncTwoStage.status().semanticPending`;
  const settle = async what => { await waitFor(what, settled, 120000); await wait(1200); await waitFor(`${what}, settled`, settled, 120000); };
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en` });
  await waitFor('colour correction boot', `!!document.getElementById('studioColorCorrect')&&!!document.getElementById('autoRollOnImport')`);
  await installDialogAutoAccept();
  await wait(1500);
  const rollImport = await evaluate(`localStorage.getItem('nc_auto_roll_import_v1')`);
  try {
    await evaluate(`(async () => {
      // The roll analysis has smokes of its own: here each photo is measured when it is opened or exported.
      localStorage.setItem('nc_auto_roll_import_v1', 'off'); document.getElementById('autoRollOnImport').checked = false;
      const crop = document.getElementById('studioImportAutoCrop'); if (crop.checked) crop.click();
      window.__projects = []; window.__exports = []; window.__toasts = [];
      const revoke = URL.revokeObjectURL.bind(URL), pending = new Set();
      URL.revokeObjectURL = url => { if (!pending.has(url)) revoke(url); };
      const create = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => { if (blob instanceof Blob && blob.type === 'image/png') window.__exports.push(blob); return create(blob); };
      HTMLAnchorElement.prototype.click = function () {
        if (!this.download.endsWith('.ncroll.json')) return;
        const url = this.href; pending.add(url);
        window.__projects.push(fetch(url).then(r => r.json()).finally(() => { pending.delete(url); revoke(url); }));
      };
      new MutationObserver(records => { for (const record of records) for (const node of record.addedNodes) {
        if (node.classList?.contains('toast-message')) window.__toasts.push(node.firstChild?.textContent || node.textContent);
      } }).observe(document.getElementById('toastContainer'), { childList: true });
      const bytes = await (await fetch('/test-fixtures/negative-strip-dx.png')).arrayBuffer();
      window.__photo = (name, n) => new File([bytes], name, { type: 'image/png', lastModified: n });
      const dt = new DataTransfer();
      for (let n = 1; n <= 3; n++) dt.items.add(window.__photo('correct-' + n + '.png', n));
      const input = document.getElementById('folderInput'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitFor('colour correction roll', `${ready}&&document.getElementById('studioFilename').textContent==='correct-1.png'`, 120000);
    await settle('first photo');

    const view = () => evaluate(`(() => {
      const button = document.getElementById('studioColorCorrect'), roll = document.getElementById('studioColorCorrectRoll');
      return { pressed: button.getAttribute('aria-pressed'), disabled: button.disabled, status: !document.getElementById('studioColorCorrectStatus').hidden,
        roll: roll.hidden ? null : roll.textContent, checkbox: document.getElementById('expiredEnabled').checked,
        diagnosis: document.getElementById('expiredDiagnosis').dataset.state, tabHidden: document.getElementById('studioTab-expired').hidden,
        wb: window.__ncAnalysis.whiteBalance(), analysed: !!window.__ncAnalysis.expiredAnalysis(), correction: window.__ncAnalysis.colorCorrection(),
        film: document.querySelector('.film-type-btn.active')?.dataset.type, file: document.getElementById('studioFilename').textContent };
    })()`);
    const press = async (id, what, until) => { await evaluate(`document.getElementById('${id}').click()`); await waitFor(what, until, 120000); await settle(what); };
    const pressed = value => `document.getElementById('studioColorCorrect').getAttribute('aria-pressed')==='${value}'`;
    const exportPixels = async () => {
      const count = await evaluate('window.__exports.length');
      await evaluate(`document.getElementById('exportSingleBtn').click()`);
      await waitFor('colour correction export', `window.__exports.length > ${count} && !document.getElementById('exportSingleBtn').disabled && ${ready}`, 120000);
      return evaluate(`(async () => {
        const bitmap = await createImageBitmap(window.__exports.at(-1));
        const c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height;
        c.getContext('2d').drawImage(bitmap, 0, 0); bitmap.close();
        return c.width + 'x' + c.height + ':' + c.toDataURL();
      })()`);
    };
    const project = async () => {
      await evaluate(`document.getElementById('studioSaveProject').click()`);
      await waitFor('colour correction project', `window.__projects.length > 0`);
      return evaluate(`window.__projects.shift()`);
    };
    const corrected = saved => saved.files.map(file => Boolean(file.settings ? file.settings.expiredEnabled : file.studioColors?.expiredEnabled));
    const same = (a, b) => ['wbR', 'wbG', 'wbB'].every(key => Math.abs(a[key] - b[key]) < 0.011) && a.wbAutoConfidence === b.wbAutoConfidence;
    const neutral = wb => wb.wbR === 1 && wb.wbG === 1 && wb.wbB === 1 && !wb.wbAutoConfidence;

    // A new photo: no correction, the switch not pressed, no roll button.
    const start = await view();
    if (start.pressed !== 'false' || start.disabled || start.status || start.checkbox || start.diagnosis !== 'off' || start.roll !== null
      || !start.tabHidden || start.correction.roll || start.correction.photos.some(Boolean)) fail('a new photo starts with the colour correction: ' + JSON.stringify(start));
    if (start.film !== 'color') fail('the fixture is not typed colour: ' + JSON.stringify(start));
    const plain = await exportPixels();

    // One press corrects the open photo: measured, the automatic gray point
    // dropped, the roll's button offered because the other photos differ.
    await press('studioColorCorrect', 'the correction switched on', `${pressed('true')}&&!!window.__ncAnalysis.expiredAnalysis()`);
    const on = await view();
    if (on.pressed !== 'true' || !on.status || !on.checkbox || !on.analysed || !neutral(on.wb)) fail('one press did not correct the open photo: ' + JSON.stringify(on));
    if (on.correction.photos.join() !== 'true,false,false' || on.correction.roll) fail('the press reached other photos: ' + JSON.stringify(on.correction));
    if (on.roll !== 'Correct the whole roll') fail('the roll button after the press: ' + JSON.stringify(on.roll));
    const rescued = await exportPixels();
    if (rescued === plain) fail('the correction did not change the exported pixels');

    // A second press switches it off: the gray point is the one the photo
    // had, and the export is the uncorrected one again.
    await press('studioColorCorrect', 'the correction switched off', pressed('false'));
    const off = await view();
    if (off.pressed !== 'false' || off.status || off.checkbox || off.roll !== null) fail('a second press did not switch the correction off: ' + JSON.stringify(off));
    if (!same(off.wb, start.wb)) fail(`the automatic gray point did not come back: ${JSON.stringify(start.wb)} -> ${JSON.stringify(off.wb)}`);
    if (await exportPixels() !== plain) fail('off again is not the uncorrected export');

    // On again is the same picture (the measurement is kept), then the whole roll.
    await press('studioColorCorrect', 'the correction switched on again', pressed('true'));
    if (await exportPixels() !== rescued) fail('on again is not the corrected export');
    await press('studioColorCorrectRoll', 'the roll corrected', `window.__ncAnalysis.colorCorrection().roll`);
    const roll = await view();
    if (!roll.correction.roll || !roll.correction.photos.every(Boolean) || roll.roll !== null) fail('the whole roll was not corrected: ' + JSON.stringify(roll));
    if (!(await evaluate('window.__toasts')).some(text => /on for all 3 photos/.test(text))) fail('no toast for the roll: ' + JSON.stringify(await evaluate('window.__toasts')));
    const saved = await project();
    if (saved.roll.colorCorrection !== true || corrected(saved).join() !== 'true,true,true') fail('the project did not keep the roll\'s correction: ' + JSON.stringify({ roll: saved.roll.colorCorrection, files: corrected(saved) }));

    // Undo and redo take the whole roll in one step.
    await press('undoBtn', 'the roll undone', `!window.__ncAnalysis.colorCorrection().roll`);
    const undone = await view();
    if (undone.correction.photos.join() !== 'true,false,false' || undone.correction.roll || undone.roll !== 'Correct the whole roll') fail('undo of the roll was not atomic: ' + JSON.stringify(undone));
    await press('redoBtn', 'the roll redone', `window.__ncAnalysis.colorCorrection().roll`);
    const redone = await view();
    if (!redone.correction.photos.every(Boolean) || !redone.correction.roll) fail('redo of the roll missed photos: ' + JSON.stringify(redone.correction));

    // A photo nobody opened is corrected when it is opened: measured, without
    // the automatic gray point, and exported corrected. (Not compared with
    // the first photo's export: without an analysis area a measurement reads
    // whichever frame is on screen, docs/audit-backlog.md.)
    await evaluate(`document.querySelector('.file-list-name[data-index="1"]').click()`);
    await waitFor('the second photo', `${ready}&&document.getElementById('studioFilename').textContent==='correct-2.png'`, 120000);
    await settle('second photo');
    await waitFor('the second photo measured', `!!window.__ncAnalysis.expiredAnalysis()`, 120000);
    const second = await view();
    if (second.pressed !== 'true' || !second.status || !second.analysed || !neutral(second.wb) || second.roll !== null) fail('a photo opened after the roll\'s choice: ' + JSON.stringify(second));
    const secondRescued = await exportPixels();
    if (secondRescued === plain) fail('the second photo was exported without the correction');

    // A photo added to the roll later starts corrected.
    await evaluate(`(() => {
      const create = document.createElement.bind(document);
      document.createElement = function (tag, ...args) {
        const element = create(tag, ...args);
        if (tag === 'input') element.click = function () {
          const transfer = new DataTransfer(); transfer.items.add(window.__photo('correct-4.png', 4));
          this.files = transfer.files; this.dispatchEvent(new Event('change'));
        };
        return element;
      };
      try { document.getElementById('addMoreFilesBtn').click(); } finally { document.createElement = create; }
    })()`);
    await waitFor('the added photo queued', `window.__ncAnalysis.colorCorrection().photos.length === 4`, 120000);
    await settle('after the added photo');
    const added = await view();
    if (!added.correction.photos[3]) fail('a photo added to a corrected roll starts without the correction: ' + JSON.stringify(added.correction));

    // Off for one photo. The roll keeps its choice. Neutral Axis already
    // balances the negative, so this must not apply another grey point.
    await press('studioColorCorrect', 'the second photo switched off', pressed('false'));
    const one = await view();
    if (one.correction.photos.join() !== 'true,false,true,true' || !one.correction.roll) fail('switching one photo off: ' + JSON.stringify(one.correction));
    if (one.wb.wbAutoConfidence || !neutral(one.wb)) fail('extra grey point over Neutral Axis: ' + JSON.stringify(one.wb));
    if (one.roll !== 'Turn it off for the whole roll') fail('the roll button on the photo switched off: ' + JSON.stringify(one.roll));
    const secondPlain = await exportPixels();
    if (secondPlain === secondRescued) fail('switching a photo that started corrected off did not change its export');

    // The whole roll off: every recipe that lost the correction is marked for
    // the automatic gray point, so the third photo, never opened, opens with
    // the gray point the second photo got from its switch, and exports the
    // same pixels (the same file).
    await press('studioColorCorrectRoll', 'the roll switched off', `!window.__ncAnalysis.colorCorrection().roll`);
    const none = await view();
    if (none.correction.roll || none.correction.photos.some(Boolean) || none.roll !== null) fail('the whole roll was not switched off: ' + JSON.stringify(none));
    if (!(await evaluate('window.__toasts')).some(text => /off for all 4 photos/.test(text))) fail('no toast for switching the roll off');
    const cleared = await project();
    if (cleared.roll.colorCorrection || corrected(cleared).some(Boolean)) fail('the project kept a correction: ' + JSON.stringify({ roll: cleared.roll.colorCorrection, files: corrected(cleared) }));
    await evaluate(`document.querySelector('.file-list-name[data-index="2"]').click()`);
    await waitFor('the third photo', `${ready}&&document.getElementById('studioFilename').textContent==='correct-3.png'`, 120000);
    await settle('third photo');
    const third = await view();
    if (third.pressed !== 'false' || third.checkbox || !same(third.wb, one.wb)) fail(`a photo opened after the roll was switched off: ${JSON.stringify(third)} against ${JSON.stringify(one.wb)}`);
    if (await exportPixels() !== secondPlain) fail('the third photo does not export as the second, uncorrected one');

    // Reset color follows the roll's choice: with the roll corrected again,
    // it brings the correction back to a photo that had it switched off.
    await press('studioColorCorrect', 'the third photo corrected', pressed('true'));
    // Retain the previous grey-point test for a photo explicitly developed
    // with Standard. Switching back must remove those automatic gains.
    const useModel = async model => {
      await evaluate(`(() => {
        const select = document.getElementById('coreColorModelStep2');
        select.value = ${JSON.stringify(model)};
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await settle(model);
    };
    await useModel('standard');
    await press('studioColorCorrect', 'Standard uncorrected', pressed('false'));
    const legacy = await view();
    if (!legacy.wb.wbAutoConfidence || neutral(legacy.wb)) fail('Standard did not restore the automatic grey point: ' + JSON.stringify(legacy.wb));
    await useModel('neutral-axis');
    const restored = await view();
    if (restored.wb.wbAutoConfidence || !neutral(restored.wb)) fail('Standard grey point survived the model change');
    await press('studioColorCorrect', 'the third photo corrected again', pressed('true'));
    await press('studioColorCorrectRoll', 'the roll corrected again', `window.__ncAnalysis.colorCorrection().roll`);
    await press('studioColorCorrect', 'the third photo switched off', pressed('false'));
    await press('studioReset', 'Reset color', pressed('true'));
    const reset = await view();
    if (!reset.checkbox || !neutral(reset.wb) || !reset.analysed) fail('Reset color did not bring the roll\'s correction back: ' + JSON.stringify(reset));
    console.log('ok: the colour correction is off until chosen; the switch corrects one photo and off again exports the uncorrected photo; the whole roll takes it in one undo step, opened or not, with the photos added later, and the project keeps it');
  } finally {
    await evaluate(`${rollImport === null ? `localStorage.removeItem('nc_auto_roll_import_v1')` : `localStorage.setItem('nc_auto_roll_import_v1', ${JSON.stringify(rollImport)})`}`);
  }
}
