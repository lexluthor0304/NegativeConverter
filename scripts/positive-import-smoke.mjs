import { createRequire } from 'node:module';
import { FILM_FRAMES } from './film-frames.mjs';
const require = createRequire(import.meta.url);
const UPNG = require('upng-js');
// Real imports and exports: mixed borderless scans, uncertainty, saved manual
// types, edit-only identity, 16-bit preservation and responsive controls.
export async function runPositiveImportSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port }) {
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en` });
  await waitFor('positive import boot', `!!window.negativeConverter`);
  await installDialogAutoAccept();
  await wait(500);
  await evaluate(`(() => {
    const crop = document.getElementById('studioImportAutoCrop'); if (crop.checked) crop.click();
    window.__positiveExports = [];
    window.__positiveDownloads = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function() {
      if (!this.download || !this.href.startsWith('blob:')) return click.call(this);
      const name = this.download;
      window.__positiveDownloads.push(fetch(this.href).then(r=>r.blob()).then(blob=>new Promise(resolve=>{
        const reader=new FileReader();reader.onload=()=>resolve({name,dataUrl:reader.result});reader.readAsDataURL(blob);
      })));
    };
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      if (blob instanceof Blob && blob.type === 'image/png') window.__positiveExports.push(blob);
      return create(blob);
    };
  })()`);
  await evaluate(FILM_FRAMES);
  await evaluate(`(async () => {
    // One picture as a slide, another as a negative with its mask, a third as a grey negative.
    const dt = new DataTransfer(), frames = [['1-slide', 'positive', 1], ['2-negative', 'color', 0], ['3-mono', 'bw', 0]];
    window.__positiveOriginals = {};
    for (const [order, [name, kind, n]] of frames.entries()) {
      const canvas = await window.__filmFrame(kind, n, { width: 160, height: 120 });
      window.__positiveOriginals[name] = Array.from(canvas.getContext('2d').getImageData(0, 0, 160, 120).data);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      dt.items.add(new File([blob], name + '.png', { type: 'image/png', lastModified: order + 1 }));
    }
    const input=document.getElementById('fileInput'); input.files=dt.files; input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  const ready = `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy`;
  await waitFor('slide imported', `${ready} && document.querySelectorAll('.file-list-item').length === 3`, 150000);
  await evaluate(`document.getElementById('studioTab-conversion').click()`);
  if (await evaluate(`document.querySelector('.film-type-btn.active').dataset.type`) !== 'positive') fail('borderless slide was inverted');
  if (!await evaluate(`document.getElementById('positiveModeSelect').getBoundingClientRect().height > 0`)) fail('positive mode selector not visible');
  await evaluate(`(() => { const el = document.getElementById('positiveModeSelect'); el.value='edit'; el.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await wait(1500);
  await evaluate(`document.getElementById('exportSingleBtn').click()`);
  await waitFor('positive export', `window.__positiveExports.length > 0`, 120000);
  const identity = await evaluate(`(async()=>{
    const b=await createImageBitmap(window.__positiveExports.at(-1)), c=document.createElement('canvas'); c.width=b.width;c.height=b.height;
    const ctx=c.getContext('2d');ctx.drawImage(b,0,0);const out=ctx.getImageData(0,0,c.width,c.height).data;
    return {actual:Array.from(out.slice(0,12)),expected:window.__positiveOriginals['1-slide'].slice(0,12),width:c.width,height:c.height,same:out.length===window.__positiveOriginals['1-slide'].length && out.every((v,i)=>v===window.__positiveOriginals['1-slide'][i])};
  })()`);
  if (!identity.same) fail('edit-only PNG export changed source pixels: '+JSON.stringify(identity));
  await evaluate(`document.getElementById('exportAllBtn').click()`);
  await waitFor('mixed unviewed batch export', `window.__positiveDownloads.length >= 4`, 180000);
  const downloads = await evaluate('Promise.all(window.__positiveDownloads.slice(-3))');
  if (downloads.length !== 3) fail('mixed batch did not export all three frames');
  for (const {name, dataUrl} of downloads) {
    const bytes = Buffer.from(dataUrl.split(',')[1], 'base64');
    const decoded = UPNG.decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const pixels = new Uint8Array(UPNG.toRGBA8(decoded)[0]);
    const original = await evaluate(`window.__positiveOriginals[${JSON.stringify(/1-slide|2-negative|3-mono/.exec(name)[0])}]`);
    // How far the export is from the file, over the whole picture.
    const apart = pixels.reduce((sum, value, i) => sum + Math.abs(value - original[i]), 0) / (pixels.length * .75);
    if (/slide/.test(name) && apart !== 0) fail(`batch lost slide edit-only mode: ${apart}`);
    if (!/slide/.test(name) && apart < 30) fail(`unviewed ${name} was exported without conversion: ${apart}`);
  }
  console.log('ok: mixed batch exports saved positive settings and identifies never-viewed negative/monochrome frames');
  await evaluate(`document.querySelector('.file-list-name[data-index="1"]').click()`);
  await waitFor('cropped negative imported', `${ready} && document.getElementById('studioFilename').textContent === '2-negative.png'`,150000);
  if(await evaluate(`document.querySelector('.film-type-btn.active').dataset.type`)!=='color') fail('borderless orange negative not identified');
  await evaluate(`document.querySelector('.file-list-name[data-index="2"]').click()`);
  await waitFor('mono imported', `${ready} && document.getElementById('studioFilename').textContent === '3-mono.png'`,150000);
  if(await evaluate(`['low','medium'].includes(document.getElementById('filmTypeDetectionStatus').dataset.confidence)`)!==true) fail('monochrome polarity claimed as certain');
  if(await evaluate(`document.querySelector('.film-type-btn.active').dataset.type`)!=='bw') fail('rebate-less monochrome not treated as a B&W negative');
  await evaluate(`document.querySelector('.film-type-btn[data-type="bw"]').click()`);
  await wait(1500);
  await evaluate(`document.querySelector('.file-list-name[data-index="0"]').click()`);
  await waitFor('slide reopened', `${ready} && document.getElementById('studioFilename').textContent === '1-slide.png'`,150000);
  if(await evaluate(`document.getElementById('positiveModeSelect').value`)!=='edit') fail('per-photo positive mode not restored');
  await evaluate(`document.querySelector('.file-list-name[data-index="2"]').click()`);
  await waitFor('mono reopened', `${ready} && document.getElementById('studioFilename').textContent === '3-mono.png'`,150000);
  if(await evaluate(`document.querySelector('.film-type-btn.active').dataset.type`)!=='bw') fail('manual B&W choice overwritten on reload');
  if(await evaluate(`document.getElementById('filmTypeDetectionStatus').dataset.confidence`)!=='manual') fail('manual type was labelled automatic');
  console.log('ok: borderless slide/negative/monochrome import, identity PNG export and saved manual selection');
}
