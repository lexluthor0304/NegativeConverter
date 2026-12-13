// Several pictures on one scan in the real app (scanCells.js,
// docs/scan-cells.md): four scans of a film strip, each holding a 2 x 4 grid
// of pictures butted together, are imported; "Split selected" cuts the 32
// pictures and develops each into a positive of its own, from the film's
// base on the scan's rebate and the roll's curves, framed without a
// detection; the scans stay, deselected. The project file records where every picture came from, and
// opening it with the scans alone cuts the same pictures again.
const COUNT = 4;
const WIDTH = 1200; const HEIGHT = 800;

// Runs in the page. Deterministic, so a second page draws the same files.
export const SCANS = `(() => {
  const W = ${WIDTH}, H = ${HEIGHT}, N = ${COUNT};
  const random = seed => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const encode = l => { l = Math.min(1, Math.max(0, l)); return Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055)); };
  const BASE = [0.30, 0.15, 0.06];
  const draw = n => {
    const rand = random(911 + n * 17);
    const density = Array.from({ length: 8 }, () => 0.15 + 0.5 * rand());
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d'); const image = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let rgb = [0, 0, 0];
      const onFilm = x >= 100 && x < 1100 && y >= 80 && y < 720;
      if (onFilm && (y < 120 || y >= 680) && (x - 100) % 50 < 30) rgb = [0.9, 0.9, 0.9];
      else if (onFilm) {
        rgb = BASE;
        if (y >= 190 && y < 610) {
          const cell = Math.min(1, Math.floor((y - 190) / 210)) * 4 + Math.min(3, Math.floor((x - 100) / 250));
          const texture = 0.85 + 0.3 * rand();
          rgb = BASE.map(v => v * density[cell] * texture);
        }
      }
      const o = (y * W + x) * 4;
      image.data[o] = encode(rgb[0]); image.data[o + 1] = encode(rgb[1]); image.data[o + 2] = encode(rgb[2]); image.data[o + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  };
  const name = n => 'grid-scan-' + (n + 1) + '.png';
  return { name, files: async () => { const out = []; for (let n = 0; n < N; n++) out.push(new File([await draw(n)], name(n), { type: 'image/png', lastModified: 1700000000000 + n * 8000 })); return out; } };
})()`;

export async function runScanCellsSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port }) {
  const ready = `document.body.classList.contains('studio-ready')&&!document.body.dataset.studioBusy`;
  const settledExpr = `${ready}&&!window.__ncAnalysis.pendingDetection()&&!window.__ncAnalysis.converting()`;
  const KEYS = ['nc_auto_roll_import_v1'];
  let before = null;
  const boot = async () => {
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en&debug=1` });
    await waitFor('scan cells boot', `!!document.getElementById('autoRollOnImport')&&!!document.getElementById('studioSplitScans')&&!!document.getElementById('folderInput')&&!!window.__ncAnalysis`, 60000);
    await installDialogAutoAccept();
    await wait(1500);
    const stored = await evaluate(`(()=>{const keys=${JSON.stringify(KEYS)},stored=keys.map(key=>localStorage.getItem(key));
      // The split is what is under test: no roll analysis beside it.
      localStorage.setItem(keys[0],'off');document.getElementById('autoRollOnImport').checked=false;
      window.showSaveFilePicker=undefined;
      const p=window.__scanCells={toasts:[],projects:[],scans:${SCANS}};
      new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes){
        if(node.classList?.contains('toast-message'))p.toasts.push(node.firstChild?.textContent||node.textContent);
      }}).observe(document.getElementById('toastContainer'),{childList:true});
      const revoke=URL.revokeObjectURL.bind(URL),pending=new Set();
      URL.revokeObjectURL=url=>{if(!pending.has(url))revoke(url)};
      HTMLAnchorElement.prototype.click=function(){
        if(!this.download||!this.href.startsWith('blob:')||!this.download.endsWith('.ncroll.json'))return;
        const url=this.href;pending.add(url);
        p.projects.push(fetch(url).then(r=>r.text()).finally(()=>{pending.delete(url);revoke(url)}));
      };
      return stored})()`);
    before ||= stored;
  };
  const restore = () => evaluate(`(()=>{const keys=${JSON.stringify(KEYS)},stored=${JSON.stringify(before)};
    keys.forEach((key,i)=>{if(stored[i]===null)localStorage.removeItem(key);else localStorage.setItem(key,stored[i])})})()`);
  const save = async () => {
    await evaluate(`document.getElementById('studioSaveProject').click()`);
    await waitFor('scan cells project', `window.__scanCells.projects.length>0`, 60000);
    return JSON.parse(await evaluate(`window.__scanCells.projects.shift()`));
  };
  const settled = what => waitFor(what, `${settledExpr}&&window.__ncDynamicRange.frame()&&!window.__ncDynamicRange.frame().preview`, 120000);

  try {
    // ---- 1. Four scans, 32 pictures. ----
    await boot();
    await evaluate(`(async()=>{const dt=new DataTransfer();for(const file of await window.__scanCells.scans.files())dt.items.add(file);
      const input=document.getElementById('folderInput');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await settled('scans imported');
    await evaluate(`document.getElementById('studioSplitScans').click()`);
    await waitFor('scans split', `${ready}&&window.__scanCells.toasts.some(text=>/pictures cut from/.test(text))`, 240000);
    const toast = (await evaluate(`window.__scanCells.toasts`)).find(text => /pictures cut from/.test(text));
    if (toast !== `32 pictures cut from ${COUNT} scan(s)`) fail(`the scans were not split into their pictures: ${toast}`);
    await waitFor('first picture open', `document.getElementById('studioFilename').textContent==='grid-scan-1-1.png'`, 60000);
    await settled('first picture converted');
    const project = await save();
    const cells = project.files.filter(file => file.scanCell);
    const scans = project.files.filter(file => !file.scanCell);
    if (cells.length !== 32 || scans.length !== COUNT) fail(`the project holds ${cells.length} pictures and ${scans.length} scans`);
    if (scans.some(file => file.selected !== false) || cells.some(file => file.selected === false)) fail('the scans were not deselected in favour of their pictures');
    for (let n = 0; n < COUNT; n++) for (let k = 1; k <= 8; k++) {
      const cell = cells.find(file => file.name === `grid-scan-${n + 1}-${k}.png`);
      if (!cell) fail(`picture ${k} of scan ${n + 1} is missing: ${cells.map(file => file.name).join(', ')}`);
      const { rect, parent } = cell.scanCell;
      const left = 100 + ((k - 1) % 4) * 250; const top = 190 + Math.floor((k - 1) / 4) * 210;
      if (parent.name !== `grid-scan-${n + 1}.png` || Math.abs(rect.left - left) > 14 || Math.abs(rect.top - top) > 14 || Math.abs(rect.width - 250) > 18 || Math.abs(rect.height - 210) > 18) {
        fail(`picture ${cell.name} was cut from the wrong place: ${JSON.stringify(cell.scanCell)}`);
      }
    }
    const first = cells.find(file => file.name === 'grid-scan-1-1.png');
    const settings = first.settings;
    if (settings?.autoFrameMeta?.method !== 'scan-cell' || settings.cropRegion) {
      fail('a cut picture was framed on its own: ' + JSON.stringify({ frame: settings?.autoFrameMeta, crop: settings?.cropRegion }));
    }
    // Developed: a positive to edit, with the rebate's base (sRGB 0.30 / 0.15 / 0.06) and the roll's curves.
    if (settings.filmType !== 'positive' || settings.positiveMode !== 'edit' || first.filmTypeOverride?.filmType !== 'positive' || settings.expiredEnabled) {
      fail('a developed picture is not a positive to edit: ' + JSON.stringify({ type: settings.filmType, mode: settings.positiveMode, override: first.filmTypeOverride }));
    }
    const base = first.scanCell.filmBase;
    if (!base || Math.abs(base.r16 / 257 - 149) > 6 || Math.abs(base.g16 / 257 - 108) > 6 || Math.abs(base.b16 / 257 - 70) > 6) fail('the film base is not the rebate\'s: ' + JSON.stringify(base));
    const curves = project.roll.cellCurves || [];
    if (curves.length !== 1 || cells.some(file => file.scanCell.develop?.curves !== curves[0].id)) fail('the pictures do not share the roll\'s curves: ' + JSON.stringify(curves.map(c => c.id)));
    // The scan is orange and dark; its positive is neither.
    const shown = await evaluate(`(()=>{const f=window.__ncDynamicRange.frame();return f?{w:f.width,h:f.height}:null})()`);
    console.log(`ok: ${toast}; each is a developed positive of its own (base ${Math.round(base.r16 / 257)}, ${Math.round(base.g16 / 257)}, ${Math.round(base.b16 / 257)}; curves ${curves[0].id}; frame ${JSON.stringify(shown)})`);

    // ---- 2. The project and the scans alone bring the pictures back. ----
    if (cells.some(cell => !cell.scanCell.virtual || cell.size > 8192)) fail('the queue should hold recipes for split pictures');
    const text = JSON.stringify(project);
    await boot();
    await evaluate(`(async()=>{const dt=new DataTransfer();for(const file of await window.__scanCells.scans.files())dt.items.add(new File([file], 'renamed-'+file.name,{type:file.type,lastModified:file.lastModified}));
      dt.items.add(new File([${JSON.stringify(text)}],'grid.ncroll.json',{type:'application/json'}));
      const input=document.getElementById('projectInput');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await waitFor('scan cells project reopened', `${ready}&&window.__scanCells.toasts.some(text=>/^Project opened/.test(text))`, 240000);
    await settled('reopened photo');
    const reopened = await save();
    const again = reopened.files.filter(file => file.scanCell);
    if (again.length !== 32 || reopened.files.length !== 32 + COUNT) fail(`reopened, the project holds ${again.length} pictures of ${reopened.files.length} files`);
    const differing = again.filter(file => { const was = cells.find(cell => cell.name === file.name); return !was || was.size !== file.size || was.hash !== file.hash; });
    if (differing.length) fail('the pictures cut again are other files: ' + differing.map(file => file.name).join(', '));
    console.log('ok: the project and the scans bring the same 32 pictures back');
  } finally {
    if (before) await restore();
  }
}
