// The roll's own flat field in the real app (rollFlatField.js,
// docs/camera-scanning.md): a thin colour roll scanned on an uneven light is
// imported, the automatic roll analysis measures the light on the frames'
// unexposed film, every frame names the map, and the converted frames are
// even. One photo switches it off and on again, Clear takes it from the
// roll, the project file brings it back, and with the switch off nothing is
// measured.
//
// The roll is the model the estimate is built on (rollFlatField.test.mjs),
// drawn as eight sRGB PNGs: an orange mask under a light with a hot spot off
// the centre that falls 53 % to the far corner, pictures of smooth exposure
// that leave half of each frame unexposed, grain where the film is exposed.
const COUNT = 8;
const WIDTH = 600; const HEIGHT = 400;

// Runs in the page. Deterministic, so a second page draws the same files.
const ROLL = `(() => {
  const W = ${WIDTH}, H = ${HEIGHT}, N = ${COUNT};
  const random = seed => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  // Log light at a point of the frame (u, v in 0..1).
  const light = (u, v) => { const nx = u * 2 - 1, ny = v * 2 - 1; return -0.3 * ((nx - 0.15) ** 2 + (ny + 0.1) ** 2); };
  const pictures = [];
  for (let n = 0; n < N; n++) {
    const rand = random(101 + n * 7);
    const blobs = [];
    for (let k = 0; k < 9; k++) blobs.push({ x: rand() * W, y: rand() * H, r: (3 + rand() * 7) * W / 48, a: 0.6 + rand() * 1.2 });
    pictures.push({ blobs, rand });
  }
  // Density of frame n at a pixel: 0 on unexposed film, and thin where the
  // film is exposed (at most 0.9), as on an underexposed roll. Denser, a
  // tenth of a frame is darker in red than the mask is in blue and the
  // import types the frame a warm positive (filmTypeDetection.js).
  const density = (n, x, y) => {
    let sum = 0;
    for (const b of pictures[n].blobs) sum += b.a * Math.exp(-(((x - b.x) ** 2 + (y - b.y) ** 2) / (2 * b.r * b.r)));
    if (sum <= 0.9) return 0;
    return Math.min(0.55, (sum - 0.9) * 0.6) + 0.15 + Math.abs(0.18 * Math.sin(x * 0.152 + y * 0.056) * Math.sin(y * 0.184 - x * 0.032));
  };
  const encode = l => { l = Math.min(1, Math.max(0, l)); return Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055)); };
  const draw = n => {
    const rand = random(9001 + n);
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d'); const image = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const d = density(n, x, y);
      // Grain where the film is exposed; the unexposed film is quiet.
      const grain = 1 + (rand() - 0.5) * (d ? 0.08 : 0.008);
      const g = 0.3 * Math.exp(light((x + 0.5) / W, (y + 0.5) / H) - d) * grain;
      const o = (y * W + x) * 4;
      image.data[o] = encode(g * Math.exp(1 + 0.2 * d));
      image.data[o + 1] = encode(g);
      image.data[o + 2] = encode(g * Math.exp(-0.6 - 0.2 * d));
      image.data[o + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  };
  const name = n => 'flat-roll-' + (n + 1) + '.png';
  return {
    W, H, N, light, density, name,
    files: async () => { const out = []; for (let n = 0; n < N; n++) out.push(new File([await draw(n)], name(n), { type: 'image/png', lastModified: 1700000000000 + n * 8000 })); return out; },
    // How far a map is from the light it should undo (log units, up to its normalisation).
    mapError: gains => {
      const d = [];
      for (let my = 0; my < 64; my++) for (let mx = 0; mx < 64; mx++) d.push(Math.log(gains[(my * 64 + mx) * 3]) + light(mx / 63, my / 63));
      const sorted = Float64Array.from(d).sort(); const mid = sorted[sorted.length >> 1];
      const off = Float64Array.from(d, v => Math.abs(v - mid)).sort();
      return { p90: off[Math.floor(off.length * 0.9)], max: off[off.length - 1] };
    },
    // A converted tile of frame n: the mean of its unexposed film near the
    // light's hot spot and far from it (0..255). Under an uneven light the
    // far film is darker in the negative, so lighter in the positive.
    unevenness: async (n, url) => {
      const img = new Image(); img.src = url; await img.decode();
      const canvas = document.createElement('canvas'); canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let near = 0, nearCount = 0, far = 0, farCount = 0;
      for (let y = 2; y < canvas.height - 2; y++) for (let x = 2; x < canvas.width - 2; x++) {
        const u = (x + 0.5) / canvas.width, v = (y + 0.5) / canvas.height;
        // Unexposed, and no exposed film within a few pixels of the tile.
        let clear = true;
        for (const [dx, dy] of [[0, 0], [-8, 0], [8, 0], [0, -8], [0, 8]]) if (density(n, u * W + dx, v * H + dy) > 0) { clear = false; break; }
        if (!clear) continue;
        const l = -light(u, v); const o = (y * canvas.width + x) * 4;
        const value = (px[o] + px[o + 1] + px[o + 2]) / 3;
        if (l < 0.12) { near += value; nearCount++; } else if (l > 0.4) { far += value; farCount++; }
      }
      return { near: nearCount ? near / nearCount : null, far: farCount ? far / farCount : null, nearCount, farCount };
    }
  };
})()`;

export async function runRollFlatFieldSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port }) {
  const ready = `document.body.classList.contains('studio-ready')&&!document.body.dataset.studioBusy`;
  const KEYS = ['nc_auto_roll_import_v1', 'nc_roll_flat_field_v1'];
  let before = null;
  const boot = async ({ measure = true } = {}) => {
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en&debug=1` });
    await waitFor('flat roll boot', `!!document.getElementById('autoRollOnImport')&&!!document.getElementById('studioImportAutoCrop')&&!!document.getElementById('flatFieldFromRoll')&&!!window.__ncDynamicRange`);
    await installDialogAutoAccept();
    await wait(1500);
    // The stored values are what an import reads (bw-roll-import-smoke.mjs).
    const stored = await evaluate(`(()=>{const keys=${JSON.stringify(KEYS)},stored=keys.map(key=>localStorage.getItem(key));
      localStorage.setItem(keys[0],'on');document.getElementById('autoRollOnImport').checked=true;
      const crop=document.getElementById('studioImportAutoCrop'); if(crop.checked) crop.click();
      const own=document.getElementById('flatFieldFromRoll'); if(own.checked!==${measure}) own.click();
      window.showSaveFilePicker=undefined;
      const p=window.__flatRoll={toasts:[],projects:[],exports:[],roll:${ROLL}};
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
      return {stored,stores:localStorage.getItem(keys[1])}})()`);
    before ||= stored.stored;
    if (stored.stores !== (measure ? 'on' : 'off') && !(measure && stored.stores === null)) fail(`the drawer's switch stored ${stored.stores} for ${measure}`);
  };
  const restore = () => evaluate(`(()=>{const keys=${JSON.stringify(KEYS)},stored=${JSON.stringify(before)};
    keys.forEach((key,i)=>{if(stored[i]===null)localStorage.removeItem(key);else localStorage.setItem(key,stored[i])})})()`);
  const importRoll = async () => {
    await evaluate(`(async()=>{const dt=new DataTransfer();for(const file of await window.__flatRoll.roll.files())dt.items.add(file);
      const input=document.getElementById('folderInput');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await waitFor('flat roll analysed', `${ready}&&window.__flatRoll.toasts.some(text=>/^Roll analysis:/.test(text))`, 240000);
  };
  // The project as saved now; `tiles`: once every frame has its final tile,
  // the same in three saves a second apart (the open photo's tile is drawn
  // again a moment after the roll analysis, or Clear, changes its field).
  const save = async ({ tiles = false } = {}) => {
    let previous = null, same = 0;
    for (let attempt = 0; ; attempt++) {
      await evaluate(`document.getElementById('studioSaveProject').click()`);
      await waitFor('flat roll project', `window.__flatRoll.projects.length>0`, 60000);
      const project = JSON.parse(await evaluate(`window.__flatRoll.projects.shift()`));
      if (!tiles) return project;
      const shown = JSON.stringify(project.files.map(file => file.thumbnail || null));
      same = project.files.every(file => file.thumbnail) && shown === previous ? same + 1 : 0;
      if (same >= 2) return project;
      if (attempt >= 60) fail('the light table never settled: ' + JSON.stringify(project.files.map(file => Boolean(file.thumbnail))));
      previous = shown;
      await wait(1000);
    }
  };
  const drawer = () => evaluate(`({status:document.getElementById('flatFieldStatus').textContent,enabled:document.getElementById('flatFieldEnabled').checked,
    disabled:document.getElementById('flatFieldEnabled').disabled,clear:document.getElementById('flatFieldClearBtn').disabled})`);
  const digest = () => evaluate(`window.__ncDynamicRange.frame()?.digest ?? null`);
  const settled = async (what, differentFrom = null) => {
    await waitFor(what, `${ready}&&window.__ncDynamicRange.frame()&&!window.__ncDynamicRange.frame().preview${differentFrom === null ? '' : `&&window.__ncDynamicRange.frame().digest!==${differentFrom}`}`, 90000);
    // The frame on screen once nothing replaces it any more.
    let last = await digest();
    for (let quiet = 0; quiet < 3;) { await wait(400); const now = await digest(); if (now === last) quiet++; else { quiet = 0; last = now; } }
    return last;
  };
  // The open photo as its export writes it (the full-resolution path): the
  // unexposed film near the hot spot and far from it, as in the tiles.
  const exportOpen = async (what) => {
    const from = await evaluate(`(()=>{document.querySelector('.format-btn[data-format="png"]').click();
      const count=window.__flatRoll.exports.length;document.getElementById('exportSingleBtn').click();return count})()`);
    await waitFor(what, `window.__flatRoll.exports.length>${from}&&!document.getElementById('exportSingleBtn').disabled&&${ready}`, 120000);
    const measured = await evaluate(`(async()=>{const blob=await window.__flatRoll.exports[${from}];const url=URL.createObjectURL(blob);
      try{return {type:blob.type,...await window.__flatRoll.roll.unevenness(0,url)}}finally{URL.revokeObjectURL(url)}})()`);
    if (measured.type !== 'image/png' || measured.near === null || measured.far === null || measured.nearCount < 200 || measured.farCount < 200) {
      fail(`${what}: the first frame's export does not show unexposed film near and far from the hot spot: ${JSON.stringify(measured)}`);
    }
    return Number((measured.far - measured.near).toFixed(1));
  };
  const unevenness = async project => {
    const spreads = [];
    for (let n = 0; n < COUNT; n++) {
      const measure = await evaluate(`window.__flatRoll.roll.unevenness(${n},${JSON.stringify(project.files[n].thumbnail)})`);
      if (measure.near === null || measure.far === null || measure.nearCount < 20 || measure.farCount < 20) continue;
      spreads.push(Number((measure.far - measure.near).toFixed(1)));
    }
    return spreads;
  };

  try {
    // ---- 1. A thin roll on an uneven light: measured, named, said. ----
    await boot();
    await importRoll();
    const toast = (await evaluate(`window.__flatRoll.toasts`)).find(text => /^Roll analysis:/.test(text));
    const project = await save({ tiles: true });
    const typed = () => JSON.stringify(project.files.map(file => [file.settings?.filmType, file.settings?.filmTypeConfidence, file.settings?.filmTypeReason]));
    if (!toast.includes(`${COUNT} of ${COUNT} frames locked`)) fail(`the roll was not analysed as one: ${toast}; typed ${typed()}`);
    if (!toast.includes(`uneven scan light evened out on ${COUNT} photo(s)`)) fail('the roll analysis did not report the flat field: ' + toast);
    const maps = project.roll?.flatFields || [];
    if (maps.length !== 1) fail(`expected one map for one sitting, got ${maps.length}`);
    const [map] = maps;
    if (!map.stats?.roll || map.transfer !== 'srgb' || map.channels !== 1) fail('the map is not a roll field of sRGB frames: ' + JSON.stringify({ stats: map.stats, transfer: map.transfer, channels: map.channels }));
    if (project.files.some(file => file.settings?.flatFieldId !== map.id)) fail('not every frame names the map: ' + JSON.stringify(project.files.map(file => file.settings?.flatFieldId)));
    if (project.files.some(file => !file.settings?.rollFrame?.locked)) fail('frames left the roll');
    const error = await evaluate(`import('/src/pipeline/flatField.js').then(({unpackFlatFieldMap})=>window.__flatRoll.roll.mapError(unpackFlatFieldMap(${JSON.stringify(map)}).gains))`);
    if (!(error.p90 < 0.03 && error.max < 0.09)) fail('the map does not undo the light: ' + JSON.stringify(error));
    if (!(map.stats.cornerFalloff > 0.3 && map.stats.cornerFalloff < 0.6)) fail('corner falloff ' + map.stats.cornerFalloff);
    const shown = await drawer();
    if (!/^Measured from the roll itself \(flat-roll-1\.png – flat-roll-8\.png\)/.test(shown.status) || !shown.status.includes(`used by ${COUNT} photo(s)`) || !shown.enabled || shown.disabled || shown.clear) {
      fail('the drawer does not show the roll field: ' + JSON.stringify(shown));
    }
    const even = await unevenness(project);
    if (even.length < 4) fail('too few tiles show unexposed film near and far from the hot spot: ' + JSON.stringify(even));
    console.log(`ok: roll flat field measured (p90 ${error.p90.toFixed(3)}, max ${error.max.toFixed(3)}, corners ${Math.round(map.stats.cornerFalloff * 100)} % darker), named by ${COUNT} frames; tiles far - near: ${JSON.stringify(even)}`);

    // ---- 2. One photo switches it off and on: by name, one undo step each. ----
    const corrected = await settled('flat roll open photo');
    const exported = await exportOpen('export with the field');
    await evaluate(`document.getElementById('flatFieldEnabled').click()`);
    const uncorrected = await settled('open photo without the field', corrected);
    const exportedOff = await exportOpen('export without the field');
    if (!(Math.abs(exported) < 8 && exportedOff > 40)) fail(`the export does not carry the field: far - near ${exported} with it, ${exportedOff} without`);
    const off = await save();
    if (off.files[0].settings.flatFieldId !== `off:${map.id}`) fail('a switched-off roll field must keep its name: ' + off.files[0].settings.flatFieldId);
    if (off.roll.flatFields?.length !== 1) fail('the map of a switched-off photo must stay in the project');
    const offDrawer = await drawer();
    if (offDrawer.enabled || offDrawer.disabled || !offDrawer.status.includes(`used by ${COUNT - 1} photo(s)`)) fail('drawer after switching off: ' + JSON.stringify(offDrawer));
    await evaluate(`document.getElementById('flatFieldEnabled').click()`);
    const again = await settled('open photo with the field again', uncorrected);
    if (again !== corrected) fail(`switching the field back on did not restore the frame (${again} vs ${corrected})`);
    await evaluate(`document.getElementById('undoBtn').click()`);
    if (await settled('undo of switching on', again) !== uncorrected) fail('undo did not switch the field off again');
    await evaluate(`document.getElementById('redoBtn').click()`);
    if (await settled('redo of switching on', uncorrected) !== corrected) fail('redo did not switch the field on again');
    console.log(`ok: one photo switches the roll field off and on, by name, with undo and redo; its export far - near: ${exported} with the field, ${exportedOff} without`);

    // ---- 3. Reopened from the project file, the map is back and applied. ----
    const text = JSON.stringify(await save());
    await boot();
    await evaluate(`(async()=>{const dt=new DataTransfer();for(const file of await window.__flatRoll.roll.files())dt.items.add(file);
      dt.items.add(new File([${JSON.stringify(text)}],'flat-roll.ncroll.json',{type:'application/json'}));
      const input=document.getElementById('projectInput');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await waitFor('flat roll project reopened', `${ready}&&window.__flatRoll.toasts.some(text=>/^Project opened/.test(text))&&document.getElementById('studioFilename').textContent==='flat-roll-1.png'`, 120000);
    const reopened = await settled('reopened photo');
    const back = await drawer();
    if (!/^Measured from the roll itself/.test(back.status) || !back.status.includes(`used by ${COUNT} photo(s)`) || !back.enabled) fail('the reopened project lost the roll field: ' + JSON.stringify(back));
    await evaluate(`document.getElementById('flatFieldEnabled').click()`);
    const reopenedOff = await settled('reopened photo without the field', reopened);
    if (reopenedOff === reopened) fail('the restored map is not applied');
    await evaluate(`document.getElementById('flatFieldEnabled').click()`);
    if (await settled('reopened photo with the field', reopenedOff) !== reopened) fail('the restored map is not applied the same way twice');
    const resaved = await save();
    if (JSON.stringify(resaved.roll.flatFields) !== JSON.stringify(project.roll.flatFields)) fail('the map changed across save and reopen');
    console.log('ok: the project file brings the map back, bit for bit, and it is applied');

    // ---- 4. Clear takes it from the roll: the frames are uneven again. ----
    await evaluate(`document.getElementById('flatFieldClearBtn').click()`);
    await settled('cleared photo', reopened);
    const cleared = await save({ tiles: true });
    if (cleared.roll.flatFields || cleared.files.some(file => file.settings?.flatFieldId)) fail('Clear left a flat field behind');
    const gone = await drawer();
    if (gone.status !== 'No flat field yet.' || !gone.disabled || !gone.clear) fail('drawer after Clear: ' + JSON.stringify(gone));
    const uneven = await unevenness(cleared);
    const worst = Math.max(...even.map(Math.abs)); const least = Math.min(...uneven);
    if (!(worst < 12 && least > 20 && least > worst * 2.5)) fail(`the field does not even the frames: with it ${JSON.stringify(even)}, without ${JSON.stringify(uneven)}`);
    console.log(`ok: Clear removes it; tiles far - near without the field: ${JSON.stringify(uneven)}`);

    // ---- 5. With the drawer's switch off nothing is measured. ----
    await boot({ measure: false });
    await importRoll();
    const plainToast = (await evaluate(`window.__flatRoll.toasts`)).find(text => /^Roll analysis:/.test(text));
    if (/scan light/.test(plainToast)) fail('the switch is off, yet: ' + plainToast);
    const plain = await save();
    if (plain.roll.flatFields || plain.files.some(file => file.settings?.flatFieldId)) fail('the switch is off, yet the project holds a flat field');
    if (plain.files.some(file => !file.settings?.rollFrame?.locked)) fail('the roll analysis must not depend on the switch');
    console.log('ok: with the switch off the roll is analysed without a flat field');
  } finally {
    if (before) await restore();
  }
}
