// A colour negative without an orange mask (HARMAN Phoenix II, a lab's 8-bit
// scan with the mask taken out), end to end in the real Studio, on a
// synthetic scan with the statistics of the owner's file: a pale purplish
// base (203 / 198 / 216) as bare film above and below a thin panoramic
// picture (sky 166 / 165 / 120, lit peaks the densest).
//
// 1. Imported with film-type detection on, it is typed colour negative from
//    its bare film, takes the bare film as its film base and reads the
//    picture between the bands; its export is inverted, the bands go black
//    and the picture is neither crushed nor blown.
// 2. Imported as a positive and set to Color by hand while the colour
//    frame's full-resolution render is held back, the automatic colour
//    correction is measured on the colour frame, not on the uninverted
//    positive frame still in place (the stretch from 0.42-0.71 that clipped
//    a fifth of the owner's picture black).
export async function runPaleBaseSmoke({ send, evaluate, waitFor, wait, fail, installDialogAutoAccept, port }) {
  const ready = `document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy && !document.body.dataset.studioDetecting`;
  const settings = `window.__ncTwoStage.status().settings`;
  const open = async ({ detect, type = null }) => {
    const previous = await evaluate('performance.timeOrigin');
    // The photo starts corrected (?rescueDefault=on, as in a roll the user
    // switched the correction on for): its measurement is what this checks.
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en&debug=1&rescueDefault=on` });
    await waitFor('pale-base boot', `performance.timeOrigin !== ${previous} && document.readyState === 'complete' && !!window.__ncTwoStage
      && !!document.getElementById('importFilmTypeAuto')`);
    await installDialogAutoAccept();
    await wait(500);
    await evaluate(`(() => {
      window.__paleExports = [];
      const create = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => { if (blob instanceof Blob && blob.type === 'image/png') window.__paleExports.push(blob); return create(blob); };
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download && this.href.startsWith('blob:')) return; return click.call(this); };
      // Holds the conversion worker's full-resolution requests while set.
      const hold = window.__paleHold = { on: false, held: 0 };
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, transfer) {
        if (hold.on && message?.type === 'convert' && message.options && !message.options.preview) {
          hold.held++;
          setTimeout(() => post.call(this, message, transfer), 4000);
          return;
        }
        return post.apply(this, arguments);
      };
      for (const id of ['studioImportAutoCrop', 'autoRollOnImport']) { const el = document.getElementById(id); if (el?.checked) el.click(); }
      const auto = document.getElementById('importFilmTypeAuto');
      if (auto.checked !== ${detect}) auto.click();
      ${type ? `document.querySelector('.film-type-btn[data-type="${type}"]').click();` : ''}
    })()`);
    await evaluate(`(async () => {
      const width = 2400, height = 1590;
      let seed = 33;
      const random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d'), image = ctx.createImageData(width, height);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const u = y / height, v = x / width;
        let rgb;
        if (u < .19 || u >= .81) rgb = [203, 198, 216];
        else {
          const t = (u - .19) / .62, ridge = .55 + .08 * Math.sin(v * 19) + .05 * Math.sin(v * 53);
          if (t < ridge) rgb = [166 - 10 * t, 165 - 3 * t, 120 + 4 * t];
          else if (t < ridge + .22) rgb = (Math.floor(v * 40) + Math.floor(t * 30)) % 3 ? [115 + 30 * (t - ridge), 140, 105 + 40 * (t - ridge)] : [158, 165, 140];
          else rgb = [190, 185, 176];
        }
        const grain = 5 * gauss(), i = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) image.data[i + c] = Math.round(rgb[c] + grain);
        image.data[i + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
      const dt = new DataTransfer();
      dt.items.add(new File([await new Promise(r => canvas.toBlob(r, 'image/png'))], 'pale-base-negative.png', { type: 'image/png' }));
      const input = document.getElementById('fileInput'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitFor('pale-base import', `${ready} && document.getElementById('studioFilename').textContent === 'pale-base-negative.png'
      && ${settings}?.expiredAnalysis`, 180_000);
    await wait(1500);
    await waitFor('pale-base settled', `${ready} && !window.__ncAnalysis.expiredSpatialPending()`, 120_000);
  };
  const exported = async () => {
    const count = await evaluate('window.__paleExports.length');
    await evaluate(`document.getElementById('exportSingleBtn').click()`);
    await waitFor('pale-base export', `window.__paleExports.length > ${count}`, 180_000);
    return evaluate(`(async () => {
      const bitmap = await createImageBitmap(window.__paleExports.at(-1));
      const c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height;
      const ctx = c.getContext('2d'); ctx.drawImage(bitmap, 0, 0); const { data } = ctx.getImageData(0, 0, c.width, c.height);
      const w = c.width, h = c.height;
      let black = 0, white = 0, n = 0; const band = [0, 0, 0], sky = [0, 0, 0]; let bn = 0, sn = 0;
      for (let y = 0; y < h; y += 3) for (let x = 0; x < w; x += 3) {
        const i = (y * w + x) * 4, u = y / h;
        if (u < .15 || u > .85) { for (let k = 0; k < 3; k++) band[k] += data[i + k]; bn++; continue; }
        if (u < .23 || u > .77) continue;
        const max = Math.max(data[i], data[i + 1], data[i + 2]);
        if (max <= 3) black++; if (max >= 252) white++; n++;
        if (u > .25 && u < .35) { for (let k = 0; k < 3; k++) sky[k] += data[i + k]; sn++; }
      }
      return { size: [w, h], black: black / n, white: white / n, band: band.map(v => Math.round(v / bn)), sky: sky.map(v => Math.round(v / sn)) };
    })()`);
  };

  // 1. Detected on import.
  await open({ detect: true });
  const typed = await evaluate(settings);
  if (typed.filmType !== 'color' || typed.filmTypeReason !== 'paleRebate') fail(`a mask-less negative must be typed colour from its bare film: ${typed.filmType}/${typed.filmTypeReason}`);
  const base = [typed.filmBase.r, typed.filmBase.g, typed.filmBase.b];
  if (base.some((v, c) => Math.abs(v - [203, 198, 216][c]) > 4)) fail(`the film base must be the bare film, not the sky: ${base}`);
  const area = typed.autoFrameMeta?.imageArea;
  if (!area || Math.abs(area[0].y - .19) > .02 || Math.abs(area[2].y - .81) > .02) fail(`the colour analysis must read the picture between the bands: ${JSON.stringify(area)}`);
  const auto = await exported();
  if (auto.band.some(v => v > 40)) fail(`bare film must print near black: ${JSON.stringify(auto)}`);
  if (auto.black > .02 || auto.white > .03) fail(`the picture must be neither crushed nor blown: ${JSON.stringify(auto)}`);
  if (!(auto.sky[2] > auto.sky[0] + 10)) fail(`the sky must come out blue: ${JSON.stringify(auto)}`);
  console.log(`ok: mask-less negative typed colour (paleRebate), base ${base}, picture area, export ${JSON.stringify(auto)}`);

  // 2. Imported as a positive, set to Color by hand; the colour frame's
  // full-resolution render arrives four seconds late.
  await open({ detect: false, type: 'positive' });
  const positive = await evaluate(settings);
  if (positive.filmType !== 'positive') fail('the manual import must keep Positive');
  const positiveLow = positive.expiredAnalysis.lumLow;
  // The positive's full-resolution frame is the photo's frame when Color is pressed.
  await waitFor('positive full frame', `${ready} && window.__ncDisplay.state().full`, 120_000);
  await evaluate(`window.__paleHold.on = true; document.querySelector('.film-type-btn[data-type="color"]').click()`);
  await wait(1000);
  await waitFor('retype settled', `${ready} && ${settings}.filmType === 'color' && ${settings}.expiredAnalysis && !window.__ncAnalysis.expiredSpatialPending()`, 180_000);
  await wait(5000);
  await waitFor('retype settled again', `${ready} && !window.__ncAnalysis.expiredSpatialPending()`, 180_000);
  const held = await evaluate('window.__paleHold.held');
  await evaluate('window.__paleHold.on = false');
  const color = await evaluate(settings);
  const retyped = await exported();
  if (!(color.expiredAnalysis.lumLow < .15)) fail(`the colour correction was measured on the positive frame (lumLow ${color.expiredAnalysis.lumLow}, positive ${positiveLow}, held ${held}): ${JSON.stringify(retyped)}`);
  if (retyped.black > .02 || retyped.white > .03) fail(`the retyped export must be neither crushed nor blown: ${JSON.stringify(retyped)}`);
  console.log(`ok: set to Color with its full frame held (${held}), the colour correction measured the colour frame (lumLow ${positiveLow} -> ${color.expiredAnalysis.lumLow}), export ${JSON.stringify(retyped)}`);
}
