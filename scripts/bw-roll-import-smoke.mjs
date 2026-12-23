import { FILM_FRAMES } from './film-frames.mjs';

// A camera-scanned B&W roll without rebates (#231). Every frame is borderless
// grey, and the first one looks like a slide on its own (like L1000617). The
// roll must type all five frames B&W, flip the open first one, say nothing
// (there is nothing left to ask), raise no film-type review flags and run roll
// analysis from the pass-1 samples.
export async function runBwRollImportSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port }) {
  const count = 5, order = [4, 1, 1, 3, 1];
  const ready = `document.body.classList.contains('studio-ready')&&!document.body.dataset.studioBusy`;
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en` });
  await waitFor('bw roll boot', `!!document.getElementById('autoRollOnImport')&&!!window.negativeConverter`);
  await installDialogAutoAccept();
  await wait(1500);
  // The roll decision needs automatic roll import. Earlier scenarios (photo
  // sessions, light table, camera) switch it off and the choice is persisted.
  // The app reads the stored value when an import starts, so set it there
  // instead of clicking the checkbox, whose listener may not be bound yet.
  // The previous value is restored at the end for the scenarios after this.
  const autoRollBefore = await evaluate(`(()=>{const key='nc_auto_roll_import_v1',before=localStorage.getItem(key);localStorage.setItem(key,'on');document.getElementById('autoRollOnImport').checked=true;return before})()`);
  await evaluate(FILM_FRAMES);
  await evaluate(`(async()=>{
    const crop=document.getElementById('studioImportAutoCrop'); if(crop.checked) crop.click();
    const p=window.__bwRoll={toasts:[],actions:[],rollReads:0,projects:[]};
    new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes){
      if(!node.classList?.contains('toast-message'))continue;
      const action=node.querySelector('.toast-action');
      p.toasts.push({text:node.firstChild?.textContent||node.textContent,action:action?.dataset.toastAction||null});
      if(action)p.actions.push(action);
    }}).observe(document.getElementById('toastContainer'),{childList:true});
    Error.stackTraceLimit=50;
    const fromRollAnalysis=()=>/\\brunRollAnalysis\\b/.test(new Error().stack);
    const read=File.prototype.arrayBuffer;
    File.prototype.arrayBuffer=function(...args){if(this.name.startsWith('bw-roll-')&&fromRollAnalysis())p.rollReads++;return read.apply(this,args)};
    const bitmap=window.createImageBitmap;
    window.createImageBitmap=function(source,...args){if(source?.name?.startsWith?.('bw-roll-')&&fromRollAnalysis())p.rollReads++;return bitmap.call(this,source,...args)};
    const revoke=URL.revokeObjectURL.bind(URL),pending=new Set();
    URL.revokeObjectURL=url=>{if(!pending.has(url))revoke(url)};
    HTMLAnchorElement.prototype.click=function(){if(this.download.endsWith('.ncroll.json')){const url=this.href;pending.add(url);p.projects.push(fetch(url).then(r=>r.json()).finally(()=>{pending.delete(url);revoke(url)}))}};
    const dt=new DataTransfer();
    for(const [i,n] of ${JSON.stringify(order)}.entries())dt.items.add(await window.__filmFile('bw',n,'bw-roll-'+(i+1)+'.png',{width:480,height:320,lastModified:i+1}));
    const input=document.getElementById('folderInput');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await waitFor('bw roll analysed', `${ready}&&document.getElementById('rollAnalysisStatus').dataset.matched === '${count}/${count}'`, 180000);
  await waitFor('leader flipped to B&W', `${ready}&&document.querySelector('.film-type-btn.active')?.dataset.type==='bw'`, 30000);
  const save = async () => {
    await evaluate(`document.getElementById('studioSaveProject').click()`);
    await waitFor('bw roll project snapshot', `window.__bwRoll.projects.length>0`);
    return evaluate(`window.__bwRoll.projects.shift()`);
  };
  const decided = await save();
  const settings = decided.files.map(file => file.settings);
  if (settings.length !== count || settings.some(s => s?.filmType !== 'bw' || s.filmTypeSource !== 'auto' || s.filmTypeConfidence !== 'medium')
    || settings[0].filmTypeReason !== 'roll') {
    fail('roll decision did not type every frame as B&W: ' + JSON.stringify(settings.map(s => s && [s.filmType, s.filmTypeSource, s.filmTypeConfidence, s.filmTypeReason])));
  }
  if (settings.some(s => !s.rollFrame?.locked)) fail('B&W frames were not analysed as one roll');
  const flags = await evaluate(`import('/src/app/reviewQueue.js').then(({frameNeedsReview})=>${JSON.stringify(settings)}.filter(settings=>frameNeedsReview({settings}).reasons.includes('reviewFilmType')).length)`);
  if (flags !== 0) fail(`frames agreeing with the roll raised ${flags} film-type review flag(s)`);
  if (await evaluate(`document.getElementById('filmTypeDetectionStatus').dataset.i18n`) !== 'filmTypeRoll') fail('leader does not show the roll status');
  const probe = await evaluate(`({toasts:window.__bwRoll.toasts,rollReads:window.__bwRoll.rollReads})`);
  if (probe.toasts.some(toast => ['rollFilmType', 'filmType'].includes(toast.action))) fail('a settled roll still asked about its film: ' + JSON.stringify(probe.toasts));
  if (probe.rollReads !== 0) fail(`roll analysis decoded ${probe.rollReads} frame(s) again instead of reusing pass-1 samples`);
  console.log('ok: B&W roll typed by the roll decision, leader flipped, nothing asked, no review flags, analysis from pass-1 samples');

  // One type for the whole roll, in one step.
  await evaluate(`document.getElementById('scopeRoll').click(); document.querySelector('.film-type-btn[data-type="bwPositive"]').click()`);
  await waitFor('roll changed to B&W slides', `${ready}&&document.querySelector('.film-type-btn.active')?.dataset.type==='bwPositive'`, 30000);
  await wait(800);
  const corrected = await save();
  // The open photo carries the choice in its settings, the others as one for their next conversion.
  const chosen = file => file.settings?.filmTypeSource === 'manual' && file.settings.filmType === 'positive' && file.settings.positiveMonochrome === true;
  if (!chosen(corrected.files[0]) || corrected.files.slice(1).some(file => !chosen(file) || file.filmTypeOverride?.filmType !== 'positive' || file.filmTypeOverride?.positiveMonochrome !== true)) {
    fail('the type of the whole roll missed a frame: ' + JSON.stringify(corrected.files.map(file => [file.filmTypeOverride, file.settings?.filmType, file.settings?.positiveMonochrome])));
  }
  await evaluate(`document.getElementById('undoBtn').click()`);
  await wait(800);
  const undone = await save();
  if (undone.files.some(file => file.filmTypeOverride || file.settings?.filmType !== 'bw')) fail('undoing the correction did not restore B&W on every frame');
  console.log('ok: B&W slides for the whole roll reaches every frame in one undo step');
  try {
    await runMixedRollPositivesSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port });
  } finally {
    await evaluate(`(()=>{const key='nc_auto_roll_import_v1',before=${JSON.stringify(autoRollBefore ?? null)};if(before===null)localStorage.removeItem(key);else localStorage.setItem(key,before)})()`);
  }
}

// #229 review R1-014: a correction while a mixed import's rolls are still to be
// analysed. A colour roll leads the folder (its first frame is the open photo)
// and three grey frames follow whose roll stays in doubt: they are treated as
// B&W slides and told once, for all three. The toast's action is clicked as
// soon as it appears, at the end of the first pass. Those three become B&W
// negatives; the colour roll is still analysed, and its frames export
// byte-identical (PNG 8-bit, TIFF 16-bit) to the same import without the
// click. 5f23eb0 bumped the roll revision: neither roll of the import was
// analysed.
export async function runMixedRollPositivesSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port }) {
  const ready = `document.body.classList.contains('studio-ready')&&!document.body.dataset.studioBusy`;
  const name = n => `mixed-roll-${n}.png`;
  const run = async click => {
    const label = click ? 'with They are negatives' : 'reference';
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en` });
    await waitFor('mixed roll boot', `!!document.getElementById('autoRollOnImport')&&!!window.negativeConverter&&!!document.getElementById('exportAllBtn')`);
    await installDialogAutoAccept();
    await wait(1500);
    await evaluate(FILM_FRAMES);
    await evaluate(`(async()=>{
      localStorage.setItem('nc_auto_roll_import_v1','on');document.getElementById('autoRollOnImport').checked=true;
      const crop=document.getElementById('studioImportAutoCrop'); if(crop.checked) crop.click();
      window.showSaveFilePicker=undefined;
      const p=window.__mixedRoll={click:${click},clicked:0,toasts:[],downloads:[],projects:[]};
      new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes){
        if(!node.classList?.contains('toast-message'))continue;
        p.toasts.push(node.firstChild?.textContent||node.textContent);
        const action=node.querySelector('.toast-action');
        if(p.click&&action?.dataset.toastAction==='rollFilmType'){p.clicked++;action.click()}
      }}).observe(document.getElementById('toastContainer'),{childList:true});
      const revoke=URL.revokeObjectURL.bind(URL),pending=new Set();
      URL.revokeObjectURL=url=>{if(!pending.has(url))revoke(url)};
      HTMLAnchorElement.prototype.click=function(){
        if(!this.download||!this.href.startsWith('blob:'))return;
        const url=this.href,file=this.download;pending.add(url);
        const read=fetch(url).then(r=>r.arrayBuffer()).then(async bytes=>{
          const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');
          return {name:file,sha256:digest,text:file.endsWith('.ncroll.json')?new TextDecoder().decode(bytes):null};
        }).finally(()=>{pending.delete(url);revoke(url)});
        (file.endsWith('.ncroll.json')?p.projects:p.downloads).push(read);
      };
      const dt=new DataTransfer();
      for(const [i,[kind,n]] of [['color',0],['color',1],['color',2],['bw',4],['bw',2],['bw',4]].entries())
        dt.items.add(await window.__filmFile(kind,n,'mixed-roll-'+(i+1)+'.png',{width:480,height:320,lastModified:i+1}));
      const input=document.getElementById('folderInput');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    // The colour roll is measured in both; slides are not measured as a roll.
    await waitFor(`mixed roll analysed (${label})`, `${ready}&&document.getElementById('rollAnalysisStatus').dataset.matched==='3/3'`, 180000);
    await wait(2000);
    await waitFor(`mixed roll settled (${label})`, ready, 60000);
    await evaluate(`document.getElementById('studioSaveProject').click()`);
    await waitFor('mixed roll project', `window.__mixedRoll.projects.length>0`);
    const project = JSON.parse((await evaluate(`window.__mixedRoll.projects.shift()`)).text);
    const exports = {};
    for (const [format, depth] of [['png', 8], ['tiff', 16]]) {
      await evaluate(`document.querySelector('.format-btn[data-format="${format}"]').click(); document.querySelector('.bitdepth-btn[data-bitdepth="${depth}"]').click()`);
      await wait(300);
      await evaluate(`window.__mixedRoll.downloads.length=0; document.getElementById('exportAllBtn').click()`);
      await waitFor(`mixed roll Export All ${format}${depth} (${label})`, `window.__mixedRoll.downloads.length>=6`, 180000);
      for (const entry of await evaluate(`Promise.all(window.__mixedRoll.downloads)`)) exports[`${entry.name} ${format}${depth}`] = entry.sha256;
      await waitFor('mixed roll Export All settled', `${ready}&&!document.getElementById('exportAllBtn').disabled`, 180000);
      await wait(500);
    }
    return { project, exports, clicked: await evaluate(`window.__mixedRoll.clicked`) };
  };
  const corrected = await run(true);
  const reference = await run(false);
  const settings = (result, n) => result.project.files.find(file => file.name === name(n)) || {};
  if (corrected.clicked !== 1) fail(`expected one roll toast to click, clicked ${corrected.clicked}`);
  for (const n of [4, 5, 6]) {
    const file = settings(corrected, n), before = settings(reference, n).settings;
    if (file.filmTypeOverride?.filmType !== 'bw' || file.settings?.filmType !== 'bw' || file.settings?.positiveMonochrome) {
      fail(`${name(n)} is not a B&W negative after They are negatives: ` + JSON.stringify([file.filmTypeOverride, file.settings?.filmType, file.settings?.positiveMonochrome]));
    }
    if (before?.filmType !== 'positive' || before.positiveMonochrome !== true || before.filmTypeConfidence !== 'low' || before.rollFrame) {
      fail(`reference: ${name(n)} was not a B&W slide in doubt: ` + JSON.stringify([before?.filmType, before?.positiveMonochrome, before?.filmTypeConfidence, before?.filmTypeReason, Boolean(before?.rollFrame)]));
    }
  }
  const recipe = file => JSON.stringify([file.settings, file.filmTypeOverride || null]).replace(/"rollId":"[^"]*"/g, '"rollId":"*"');
  for (const n of [1, 2, 3]) {
    const file = settings(corrected, n);
    if (file.settings?.filmType !== 'color' || !file.settings?.rollFrame?.locked) fail(`the colour roll was not analysed after They are negatives (${name(n)}): ` + JSON.stringify(file.settings?.rollFrame || null));
    if (recipe(file) !== recipe(settings(reference, n))) fail(`${name(n)}: the recipe differs from the import without the click`);
  }
  const colourExports = Object.keys(reference.exports).filter(key => /^mixed-roll-[123][_.]/.test(key));
  if (colourExports.length !== 6) fail('expected 3 colour frames x 2 exports: ' + JSON.stringify(Object.keys(reference.exports)));
  const different = colourExports.filter(key => corrected.exports[key] !== reference.exports[key]);
  if (different.length) fail('colour-roll exports differ after They are negatives: ' + JSON.stringify(different.map(key => [key, corrected.exports[key], reference.exports[key]])));
  console.log('ok: They are negatives during a mixed import: the three grey frames are negatives, the colour roll still analysed and its exports (PNG8, TIFF16) identical to the import without the click');
}
