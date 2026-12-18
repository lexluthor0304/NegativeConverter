// Camera colour for a RAW whose film base the camera's matrix clips
// (rawColour.js, docs/raw-decoding.md), in the real app. Two rolls of
// synthetic CFA DNGs with the same sensor data: the previews of one show an
// orange base without any blue, as the camera's JPEG of a clipped scan does,
// those of the other an ordinary base. The first is decoded without the
// matrix, the second as always (counted where the decode is asked for: the
// synthetic files carry no matrix, so their pixels are the same either way); the project file keeps the choice, and a
// project saved without it keeps the sRGB decode.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeSyntheticDng, writeApplePreviewDng } from './perf/fixtures.mjs';

const COUNT = 3;
const SIZE = { width: 720, height: 480 };
const PREVIEW = { width: 240, height: 160 };

export async function runRawColourSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port }) {
  const ready = `document.body.classList.contains('studio-ready')&&!document.body.dataset.studioBusy`;
  const settled = `${ready}&&!window.__ncAnalysis.pendingDetection()&&!window.__ncAnalysis.converting()&&!window.__ncTwoStage.status().pending&&!window.__ncTwoStage.status().provisional`;
  const dir = mkdtempSync(join(tmpdir(), 'nc-raw-colour-'));
  const KEY = 'nc_auto_roll_import_v1';
  let stored;
  const boot = async () => {
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en` });
    await waitFor('raw colour boot', `!!document.getElementById('autoRollOnImport')&&!!document.getElementById('studioImportAutoCrop')&&!!window.__ncTwoStage`);
    await installDialogAutoAccept();
    await wait(1500);
    const before = await evaluate(`(()=>{const before=localStorage.getItem('${KEY}');
      localStorage.setItem('${KEY}','off');document.getElementById('autoRollOnImport').checked=false;
      const crop=document.getElementById('studioImportAutoCrop'); if(crop.checked) crop.click();
      window.showSaveFilePicker=undefined;
      const p=window.__rawColour={toasts:[],projects:[]};
      new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes){
        if(node.classList?.contains('toast-message'))p.toasts.push(node.firstChild?.textContent||node.textContent);
      }}).observe(document.getElementById('toastContainer'),{childList:true});
      HTMLAnchorElement.prototype.click=function(){if(!this.download?.endsWith('.ncroll.json'))return;p.projects.push(fetch(this.href).then(r=>r.text()))};
      return before})()`);
    if (stored === undefined) stored = before;
  };
  const setFiles = async (selector, files) => {
    const doc = await send('DOM.getDocument');
    const input = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector });
    await send('DOM.setFileInputFiles', { files, nodeId: input.result.nodeId });
  };
  const settle = async what => { await waitFor(what, settled, 180000); await wait(1200); await waitFor(`${what}, settled`, settled, 180000); };
  const save = async () => {
    await evaluate(`document.getElementById('studioSaveProject').click()`);
    await waitFor('raw colour project', `window.__rawColour.projects.length>0`, 60000);
    return JSON.parse(await evaluate(`window.__rawColour.projects.shift()`));
  };
  const base = project => project.files.map(file => [file.settings?.filmBase?.r16, file.settings?.filmBase?.g16, file.settings?.filmBase?.b16]);
  try {
    // The previews: a solid base around a darker picture, encoded by the browser.
    await boot();
    const jpeg = async (rgb, size = PREVIEW) => Buffer.from(await evaluate(`(async()=>{const c=new OffscreenCanvas(${size.width},${size.height});const x=c.getContext('2d');
      x.fillStyle='rgb(${rgb.join(',')})';x.fillRect(0,0,c.width,c.height);x.fillStyle='rgb(${rgb.map(v => Math.round(v * 0.6)).join(',')})';x.fillRect(60,40,120,80);
      const b=new Uint8Array(await (await c.convertToBlob({type:'image/jpeg',quality:0.92})).arrayBuffer());let s='';for(const v of b)s+=String.fromCharCode(v);return btoa(s)})()`), 'base64');
    const clippedPreview = new Uint8Array(await jpeg([92, 34, 0]));
    const plainPreview = new Uint8Array(await jpeg([210, 140, 90]));
    // Apple DNGs may carry a decodable JPEG in IFD0. Prove both routes
    // open the 16-bit sensor plane, including when the JPEG is full size.
    const mobile = [PREVIEW, SIZE].map((_, i) => join(dir, `phone-${i}.dng`));
    const spec = { format: 'dng', kind: 'color', seed: 40, ...SIZE };
    writeApplePreviewDng(mobile[0], spec, { ...PREVIEW, jpeg: plainPreview });
    writeApplePreviewDng(mobile[1], spec, { ...SIZE, jpeg: await jpeg([210, 140, 90], SIZE) });
    await evaluate(`(() => { const input = document.createElement('input'); input.type='file'; input.id='phoneDngTest'; input.multiple=true; document.body.append(input); })()`);
    await setFiles('#phoneDngTest', mobile);
    const mobileProof = await evaluate(`(async()=>{
      const {loadRawFile} = await import('/src/codecs/rawFileLoader.js');
      const {isIPhoneDngHeader} = await import('/src/codecs/imageDimensions.js');
      const input = document.querySelector('#phoneDngTest');
      const proof = [];
      for (const file of input.files) {
        const data = await file.arrayBuffer();
        if (!isIPhoneDngHeader(data)) return [];
        const scan = await loadRawFile(data.slice(0), 'primary.tif');
        for (const requireSensor of [false, true]) {
          const frame = await loadRawFile(data.slice(0), file.name, { requireSensor });
          const samples = frame.__image16?.data;
          const hash = samples && await crypto.subtle.digest('SHA-256', samples);
          proof.push({jpeg:[scan.width, scan.height], width:frame.width, height:frame.height,
            precise:samples?.some(v=>v%257), hash:hash && [...new Uint8Array(hash)].join('-')});
        }
      }
      input.remove();
      return proof;
    })()`);
    if (mobileProof.length !== 4 || !mobileProof.every(({jpeg, width, height, precise, hash}, i) => {
      const size = i < 2 ? PREVIEW : SIZE;
      return jpeg[0] === size.width && jpeg[1] === size.height && width === SIZE.width && height === SIZE.height &&
        precise && hash && hash === mobileProof[0].hash;
    })) fail('Apple DNG primary JPEG replaced the RAW data: ' + JSON.stringify(mobileProof));
    console.log('ok: Apple DNGs with thumbnail and full-size primary JPEG yield identical high-precision sensor decodes');
    const roll = (prefix, preview) => Array.from({ length: COUNT }, (_, i) => {
      const path = join(dir, `${prefix}-${i + 1}.dng`);
      writeSyntheticDng(path, { name: `${prefix}-${i + 1}.dng`, format: 'dng', kind: 'color', seed: 40 + i, ...SIZE }, [{ ...PREVIEW, role: 'preview', jpeg: preview }]);
      return path;
    });
    const clipped = roll('clipped', clippedPreview);
    const plain = roll('plain', plainPreview);

    // ---- 1. The clipped roll is decoded in camera colour, the other in sRGB. ----
    await setFiles('#fileInput', clipped);
    await waitFor('clipped roll', `${ready}&&document.getElementById('studioFilename').textContent==='clipped-1.dng'`, 180000);
    await settle('clipped roll');
    const camera = await save();
    const cameraDecodes = await evaluate(`window.__ncAnalysis.rawDecodes()`);
    if (!(cameraDecodes.camera > 0) || cameraDecodes.srgb !== 0) fail('the clipped roll was not decoded in camera colour only: ' + JSON.stringify(cameraDecodes));
    if (camera.files.length !== COUNT || camera.files.some(file => file.rawColour !== 'camera')) fail('the clipped roll is not marked camera colour: ' + JSON.stringify(camera.files.map(file => file.rawColour || null)));
    if (camera.files.some(file => !file.settings && file.name === 'clipped-1.dng')) fail('the open photo has no recipe');

    await boot();
    await setFiles('#fileInput', plain);
    await waitFor('plain roll', `${ready}&&document.getElementById('studioFilename').textContent==='plain-1.dng'`, 180000);
    await settle('plain roll');
    const srgb = await save();
    if (srgb.files.some(file => 'rawColour' in file)) fail('an ordinary roll was marked: ' + JSON.stringify(srgb.files.map(file => file.rawColour || null)));
    const srgbDecodes = await evaluate(`window.__ncAnalysis.rawDecodes()`);
    if (!(srgbDecodes.srgb > 0) || srgbDecodes.camera !== 0) fail('the ordinary roll was not decoded to sRGB only: ' + JSON.stringify(srgbDecodes));
    const [cameraBase] = base(camera); const [srgbBase] = base(srgb);
    console.log(`ok: a roll with clipped previews is decoded in camera colour (${cameraDecodes.camera} decodes), an ordinary one in sRGB (${srgbDecodes.srgb})`);

    // ---- 2. The project file keeps camera colour. ----
    const reopen = async (project, files, name) => {
      await boot();
      await setFiles('#projectInput', [...files, name]);
      await waitFor('raw colour project reopened', `${ready}&&window.__rawColour.toasts.some(text=>/^Project opened/.test(text))`, 180000);
      await settle('reopened project');
      return save();
    };
    const { writeFileSync } = await import('node:fs');
    const cameraFile = join(dir, 'camera.ncroll.json'); writeFileSync(cameraFile, JSON.stringify(camera));
    const kept = await reopen(camera, clipped, cameraFile);
    if (kept.files.some(file => file.rawColour !== 'camera')) fail('the project lost camera colour: ' + JSON.stringify(kept.files.map(file => file.rawColour || null)));
    if (JSON.stringify(base(kept)[0]) !== JSON.stringify(cameraBase)) fail('the reopened recipe changed');
    const keptDecodes = await evaluate(`window.__ncAnalysis.rawDecodes()`);
    if (!(keptDecodes.camera > 0) || keptDecodes.srgb !== 0) fail('the reopened roll was not decoded in camera colour only: ' + JSON.stringify(keptDecodes));

    // ---- 3. A project saved without it keeps the sRGB decode, whatever the previews show. ----
    const legacy = structuredClone(srgb);
    legacy.files.forEach((file, i) => { file.name = `clipped-${i + 1}.dng`; file.size = camera.files[i].size; file.hash = camera.files[i].hash; file.lastModified = camera.files[i].lastModified; delete file.thumbnail; delete file.thumbnailContext; });
    const legacyFile = join(dir, 'legacy.ncroll.json'); writeFileSync(legacyFile, JSON.stringify(legacy));
    const pinned = await reopen(legacy, clipped, legacyFile);
    if (pinned.files.some(file => 'rawColour' in file)) fail('a project saved without camera colour was decoded with it: ' + JSON.stringify(pinned.files.map(file => file.rawColour || null)));
    const pinnedDecodes = await evaluate(`window.__ncAnalysis.rawDecodes()`);
    if (!(pinnedDecodes.srgb > 0) || pinnedDecodes.camera !== 0) fail('the pinned roll was not decoded to sRGB only: ' + JSON.stringify(pinnedDecodes));
    console.log('ok: the project file keeps camera colour, and a project saved without it keeps the sRGB decode');
  } finally {
    if (stored !== undefined) await evaluate(`(()=>{const v=${JSON.stringify(stored ?? null)};if(v===null)localStorage.removeItem('${KEY}');else localStorage.setItem('${KEY}',v)})()`).catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}
