// The roll's layer curves in the real app (layerCurves.js,
// docs/expired-film-rescue.md): a colour roll whose dye layers have aged
// apart is imported, the automatic roll analysis measures what the layers no
// longer agree on, and a photo converts through the curves while its colour
// correction is on. The switch converts the photo again and measures the
// rescue on that frame; off again is the photo that was never corrected; the
// corrected photo is closer to neutral with the curves than without them
// (Clear analysis takes them away); the project file brings them back. The
// curves belong to the color models from before the print, so the roll is
// given one of those; the print balances the layers of a roll by itself.
//
// The roll is eight sRGB PNGs of neutral scenes on an orange mask. The red
// layer has a fogged toe and the blue layer a shoulder: neither is a line in
// density, so no gain and no levels can bring them onto the green layer.
import { forgetRolls } from './studio-page.mjs';

const COUNT = 8;
const WIDTH = 600; const HEIGHT = 400;

// Runs in the page. Deterministic, so a second page draws the same files.
const ROLL = `(() => {
  const W = ${WIDTH}, H = ${HEIGHT}, N = ${COUNT};
  const random = seed => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const pictures = [];
  for (let n = 0; n < N; n++) {
    const rand = random(301 + n * 11);
    const blobs = [];
    for (let k = 0; k < 9; k++) blobs.push({ x: rand() * W, y: rand() * H, r: (3 + rand() * 7) * W / 48, a: 0.6 + rand() * 1.2 });
    pictures.push({ blobs });
  }
  // Green density (natural log) of frame n at a pixel: 0 on unexposed film,
  // thin where it is exposed, as on the roll of roll-flat-field-smoke.mjs.
  const density = (n, x, y) => {
    let sum = 0;
    for (const b of pictures[n].blobs) sum += b.a * Math.exp(-(((x - b.x) ** 2 + (y - b.y) ** 2) / (2 * b.r * b.r)));
    if (sum <= 0.9) return 0;
    return Math.min(0.55, (sum - 0.9) * 0.6) + 0.15 + Math.abs(0.18 * Math.sin(x * 0.152 + y * 0.056) * Math.sin(y * 0.184 - x * 0.032));
  };
  // The aged layers: red fogs as soon as the film is exposed, blue stops
  // building density early.
  const red = d => (d ? 0.8 * d + 0.3 * (1 - Math.exp(-d / 0.12)) : 0);
  const blue = d => (d < 0.4 ? 1.2 * d : 0.48 + 0.3 * (d - 0.4));
  const encode = l => { l = Math.min(1, Math.max(0, l)); return Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055)); };
  const draw = n => {
    const rand = random(7001 + n);
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d'); const image = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const d = density(n, x, y);
      const grain = 1 + (rand() - 0.5) * (d ? 0.06 : 0.008);
      const o = (y * W + x) * 4;
      image.data[o] = encode(0.3 * Math.exp(1 - red(d)) * grain);
      image.data[o + 1] = encode(0.3 * Math.exp(-d) * grain);
      image.data[o + 2] = encode(0.3 * Math.exp(-0.6 - blue(d)) * grain);
      image.data[o + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  };
  const name = n => 'aged-roll-' + (n + 1) + '.png';
  return {
    name,
    files: async () => { const out = []; for (let n = 0; n < N; n++) out.push(new File([await draw(n)], name(n), { type: 'image/png', lastModified: 1700000000000 + n * 8000 })); return out; },
    // How far the exposed film of frame n's export is from neutral, and how
    // far its colour moves with the density (a crossover): the scene is
    // gray, so both are the layers' doing.
    colour: async (n, blob) => {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d'); ctx.drawImage(bitmap, 0, 0); bitmap.close();
      const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const bands = [0.2, 0.35, 0.5, 0.65, 0.9].map(() => ({ rg: 0, bg: 0, count: 0 }));
      const edges = [0.15, 0.3, 0.45, 0.6, 0.75, 0.95];
      for (let y = 4; y < canvas.height - 4; y += 2) for (let x = 4; x < canvas.width - 4; x += 2) {
        const d = density(n, (x + 0.5) / canvas.width * W, (y + 0.5) / canvas.height * H);
        if (!d) continue;
        const band = bands[edges.findIndex((edge, i) => d >= edge && d < edges[i + 1])];
        if (!band) continue;
        const o = (y * canvas.width + x) * 4;
        band.rg += px[o] - px[o + 1]; band.bg += px[o + 2] - px[o + 1]; band.count++;
      }
      const used = bands.filter(band => band.count >= 50).map(band => ({ rg: band.rg / band.count, bg: band.bg / band.count }));
      const spread = key => Math.max(...used.map(band => band[key])) - Math.min(...used.map(band => band[key]));
      return { size: canvas.width + 'x' + canvas.height, bands: used.length,
        cast: Number(Math.max(...used.map(band => Math.max(Math.abs(band.rg), Math.abs(band.bg)))).toFixed(1)),
        crossover: Number(Math.max(spread('rg'), spread('bg')).toFixed(1)) };
    }
  };
})()`;

export async function runRollLayerCurvesSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port }) {
  const ready = `document.body.classList.contains('studio-ready')&&!document.body.dataset.studioBusy`;
  const settledExpr = `${ready}&&!window.__ncAnalysis.pendingDetection()&&!window.__ncAnalysis.converting()&&!window.__ncAnalysis.expiredSpatialPending()`;
  const KEYS = ['nc_auto_roll_import_v1', 'nc_roll_flat_field_v1'];
  let before = null;
  const boot = async () => {
    // The same files again are the same roll, with its edits: start without a memory of it.
    await forgetRolls({ send, evaluate, waitFor }, port);
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en&debug=1` });
    await waitFor('aged roll boot', `!!document.getElementById('autoRollOnImport')&&!!window.negativeConverter&&!!document.getElementById('flatFieldFromRoll')&&!!document.getElementById('studioColorCorrect')&&!!window.__ncDynamicRange`);
    await installDialogAutoAccept();
    await wait(1500);
    const stored = await evaluate(`(()=>{const keys=${JSON.stringify(KEYS)},stored=keys.map(key=>localStorage.getItem(key));
      localStorage.setItem(keys[0],'on');document.getElementById('autoRollOnImport').checked=true;
      const crop=document.getElementById('studioImportAutoCrop'); if(crop.checked) crop.click();
      // The scan light of this roll is even: its own flat field has a smoke of its own.
      const own=document.getElementById('flatFieldFromRoll'); if(own.checked) own.click();
      window.showSaveFilePicker=undefined;
      const p=window.__agedRoll={toasts:[],projects:[],exports:[],roll:${ROLL}};
      new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes){
        if(node.classList?.contains('toast-message'))p.toasts.push(node.firstChild?.textContent||node.textContent);
      }}).observe(document.getElementById('toastContainer'),{childList:true});
      const revoke=URL.revokeObjectURL.bind(URL),pending=new Set();
      URL.revokeObjectURL=url=>{if(!pending.has(url))revoke(url)};
      HTMLAnchorElement.prototype.click=function(){
        if(!this.download||!this.href.startsWith('blob:'))return;
        const url=this.href,project=this.download.endsWith('.ncroll.json');pending.add(url);
        (project?p.projects:p.exports).push(fetch(url).then(r=>project?r.text():r.blob()).finally(()=>{pending.delete(url);revoke(url)}));
      };
      return stored})()`);
    before ||= stored;
  };
  const restore = () => evaluate(`(()=>{const keys=${JSON.stringify(KEYS)},stored=${JSON.stringify(before)};
    keys.forEach((key,i)=>{if(stored[i]===null)localStorage.removeItem(key);else localStorage.setItem(key,stored[i])})})()`);
  const save = async () => {
    await evaluate(`document.getElementById('studioSaveProject').click()`);
    await waitFor('aged roll project', `window.__agedRoll.projects.length>0`, 60000);
    return JSON.parse(await evaluate(`window.__agedRoll.projects.shift()`));
  };
  const digest = () => evaluate(`window.__ncDynamicRange.frame()?.digest ?? null`);
  // The frame on screen once nothing replaces it any more.
  const settled = async (what, until = 'true') => {
    await waitFor(what, `${settledExpr}&&window.__ncDynamicRange.frame()&&!window.__ncDynamicRange.frame().preview&&(${until})`, 120000);
    let last = await digest();
    for (let quiet = 0; quiet < 3;) {
      await wait(500);
      const now = await evaluate(`(${settledExpr})?window.__ncDynamicRange.frame()?.digest ?? null:'busy'`);
      if (now === last) quiet++; else { quiet = 0; last = now; }
    }
    return last;
  };
  // The open photo as its export writes it (the full-resolution path).
  const exportOpen = async what => {
    const from = await evaluate(`(()=>{document.querySelector('.format-btn[data-format="png"]').click();
      const count=window.__agedRoll.exports.length;document.getElementById('exportSingleBtn').click();return count})()`);
    await waitFor(what, `window.__agedRoll.exports.length>${from}&&!document.getElementById('exportSingleBtn').disabled&&${ready}`, 120000);
    const measured = await evaluate(`(async()=>{const blob=await window.__agedRoll.exports[${from}];
      const bytes=new Uint8Array(await blob.arrayBuffer());let hash=2166136261;for(const b of bytes)hash=Math.imul(hash^b,16777619)>>>0;
      return {type:blob.type,hash,...await window.__agedRoll.roll.colour(0,blob)}})()`);
    if (measured.type !== 'image/png' || measured.bands < 3) fail(`${what}: the export does not show the exposed film: ${JSON.stringify(measured)}`);
    return measured;
  };
  // How many photos the roll's layer curves were measured on, in the Expired tab; '' without them.
  const layersToldOf = () => evaluate(`document.querySelector('#expiredDiagnosis [data-about="layers"]')?.dataset.value ?? null`);
  const pressed = value => `document.getElementById('studioColorCorrect').getAttribute('aria-pressed')==='${value}'`;
  const analysed = `!!window.__ncAnalysis.expiredAnalysis()`;

  try {
    // ---- 1. An aged roll: the layers are measured, every frame carries them. ----
    await boot();
    await evaluate(`(async()=>{const dt=new DataTransfer();for(const file of await window.__agedRoll.roll.files())dt.items.add(file);
      const input=document.getElementById('folderInput');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    const matched = `${ready}&&document.getElementById('rollAnalysisStatus').dataset.matched==='${COUNT}/${COUNT}'`;
    const rollId = `window.__ncTwoStage.status().settings.rollFrame?.rollId`;
    await waitFor('aged roll analysed as one', matched, 240000);
    if ((await save()).files.some(file => file.settings?.rollFrame?.layers)) fail('the print carries layer curves');
    const printed = await evaluate(rollId);
    await evaluate(`(()=>{document.getElementById('scopeRoll').click();const model=document.getElementById('coreColorModelStep2');
      model.value='neutral-axis';model.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await settled('another color model', `window.__ncTwoStage.status().settings.coreColorModel==='neutral-axis'`);
    await evaluate(`document.getElementById('analyzeRollBtn').click()`);
    await waitFor('aged roll analysed with it', `${matched}&&${rollId}!==${JSON.stringify(printed)}`, 240000);
    await evaluate(`document.getElementById('scopePhoto').click()`);
    const project = await save();
    const layers = project.files.map(file => file.settings?.rollFrame?.layers || null);
    if (layers.some(l => !l?.curves?.id || !l.channelData)) fail('not every frame carries the roll\'s layer curves: ' + JSON.stringify(project.files.map((file, i) => [layers[i]?.curves?.id || null, file.settings?.filmType, file.settings?.filmTypeConfidence, file.settings?.filmTypeReason])));
    const [{ curves }] = layers;
    if (layers.some(l => l.curves.id !== curves.id)) fail('the frames of one roll carry different curves');
    if (curves.frames !== COUNT || !(curves.departure.r > 0.01 && curves.departure.b > 0.02)) fail('the curves do not show the aged layers: ' + JSON.stringify({ frames: curves.frames, departure: curves.departure }));
    if (project.files.some(file => file.settings.expiredEnabled)) fail('a new photo starts with the colour correction');
    console.log(`ok: layer curves measured on ${curves.frames} frames (red departs ${curves.departure.r.toFixed(3)}, blue ${curves.departure.b.toFixed(3)} from a line), carried by every frame`);

    // ---- 2. The colour correction's switch converts through them. ----
    const plainFrame = await settled('aged roll open photo');
    const plain = await exportOpen('export without the correction');
    await evaluate(`document.getElementById('studioColorCorrect').click()`);
    const correctedFrame = await settled('the correction on', `${pressed('true')}&&${analysed}&&window.__ncDynamicRange.frame().digest!==${plainFrame}`);
    if (await layersToldOf() !== String(COUNT)) fail('the Expired tab does not report the layers: ' + await layersToldOf());
    const corrected = await exportOpen('export with the correction');
    if (corrected.hash === plain.hash) fail('the correction did not change the export');
    const measuredOn = (await save()).files[0].settings;
    if (!measuredOn.expiredEnabled || !measuredOn.expiredAnalysis) fail('the corrected photo was not measured');

    // Off again is the photo that was never corrected.
    await evaluate(`document.getElementById('studioColorCorrect').click()`);
    const offFrame = await settled('the correction off', `${pressed('false')}&&window.__ncDynamicRange.frame().digest!==${correctedFrame}`);
    if (offFrame !== plainFrame) fail(`off again is not the uncorrected frame (${offFrame} vs ${plainFrame})`);
    const off = await exportOpen('export with the correction off again');
    if (off.hash !== plain.hash) fail(`off again is not the uncorrected export: ${JSON.stringify(off)} vs ${JSON.stringify(plain)}`);
    // On again is the corrected one: the measurement was taken on the frame of the curves.
    await evaluate(`document.getElementById('studioColorCorrect').click()`);
    const againFrame = await settled('the correction on again', `${pressed('true')}&&${analysed}&&window.__ncDynamicRange.frame().digest!==${offFrame}`);
    if (againFrame !== correctedFrame) fail(`on again is not the corrected frame (${againFrame} vs ${correctedFrame})`);
    // Undo and redo of the switch convert the photo again too.
    await evaluate(`document.getElementById('undoBtn').click()`);
    if (await settled('undo of the switch', `${pressed('false')}&&window.__ncDynamicRange.frame().digest!==${againFrame}`) !== plainFrame) fail('undo of the switch is not the uncorrected frame');
    await evaluate(`document.getElementById('redoBtn').click()`);
    if (await settled('redo of the switch', `${pressed('true')}&&window.__ncDynamicRange.frame().digest!==${plainFrame}`) !== correctedFrame) fail('redo of the switch is not the corrected frame');
    console.log(`ok: the switch converts through the curves and back; export cast ${corrected.cast}, crossover ${corrected.crossover} (uncorrected: ${plain.cast}, ${plain.crossover})`);

    // ---- 3. The project file brings the curves back, and they are applied. ----
    const text = JSON.stringify(await save());
    await boot();
    await evaluate(`(async()=>{const dt=new DataTransfer();for(const file of await window.__agedRoll.roll.files())dt.items.add(file);
      dt.items.add(new File([${JSON.stringify(text)}],'aged-roll.ncroll.json',{type:'application/json'}));
      const input=document.getElementById('projectInput');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await waitFor('aged roll project reopened', `${ready}&&window.__agedRoll.toasts.some(window.__projectOpened)&&document.getElementById('studioFilename').textContent==='aged-roll-1.png'`, 120000);
    await settled('reopened photo', `${pressed('true')}&&${analysed}`);
    const reopened = await save();
    if (reopened.files.some(file => file.settings?.rollFrame?.layers?.curves?.id !== curves.id)) fail('the curves changed across save and reopen');
    const again = await exportOpen('export of the reopened photo');
    if (again.hash !== corrected.hash) fail(`the reopened photo is not the corrected one: ${JSON.stringify(again)} vs ${JSON.stringify(corrected)}`);
    console.log('ok: the project file brings the curves back and the photo converts the same');

    // ---- 4. Without the curves the same correction leaves more of the layers. ----
    const withCurves = await digest();
    await evaluate(`document.getElementById('clearRollAnalysisBtn').click()`);
    await settled('roll analysis cleared', `${pressed('true')}&&${analysed}&&window.__ncDynamicRange.frame().digest!==${withCurves}`);
    const cleared = await save();
    if (cleared.files.some(file => file.settings?.rollFrame)) fail('Clear left the roll analysis behind');
    const without = await exportOpen('export without the curves');
    if (await layersToldOf() !== '') fail('the Expired tab still reports layers: ' + await layersToldOf());
    if (!(corrected.crossover < without.crossover * 0.7 && corrected.cast <= without.cast)) {
      fail(`the curves do not bring the layers together: with them cast ${corrected.cast}, crossover ${corrected.crossover}; without ${without.cast}, ${without.crossover}`);
    }
    console.log(`ok: without the curves the corrected export keeps cast ${without.cast}, crossover ${without.crossover}`);

    // ---- 5. Analysed again with the correction on: measured again on the new frame. ----
    const bare = await digest();
    await evaluate(`document.getElementById('analyzeRollBtn').click()`);
    await waitFor('aged roll analysed again', `${ready}&&document.getElementById('rollAnalysisStatus').dataset.matched==='${COUNT}/${COUNT}'`, 240000);
    await settled('analysed again', `${pressed('true')}&&${analysed}&&window.__ncDynamicRange.frame().digest!==${bare}`);
    if (await layersToldOf() !== String(COUNT)) fail('analysed again, the Expired tab does not report the layers: ' + await layersToldOf());
    const redone = await exportOpen('export after analysing again');
    if (redone.hash !== corrected.hash) fail(`analysed again, the corrected photo is another one: ${JSON.stringify(redone)} vs ${JSON.stringify(corrected)}`);
    console.log('ok: a roll analysed with the correction on measures the open photo again');
  } finally {
    if (before) await restore();
  }
}
