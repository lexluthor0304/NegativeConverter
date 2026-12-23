// The pictures the website shows of itself, taken from the running app and from the photographs
// in negative2positive/: run it again when the design changes, and look at what it made.
//
//   node scripts/site-images.mjs [border] [app] [cover] [icons]
//
//   border  src/assets/light-table/framed.webp   a photo as the app exports it with a film border
//   app     src/assets/light-table/app*.webp     the app with a roll open, in three languages
//   cover   public/og-cover.png                  1200 x 630, shown with links to the site
//   icons   public/apple-touch-icon.png and favicon.ico, from public/favicon.svg
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openStudio, root, run, settled } from './studio-pictures.mjs';

const app = join(root, 'negative2positive');
const wanted = process.argv.slice(2);
const wants = name => !wanted.length || wanted.includes(name);
const studio = await openStudio();
const { browser, origin } = studio;

/** A picture as WebP (or PNG) of another width, by the browser's own scaler. */
async function saved(page, bytes, type, path, width, height, quality = .82) {
  const url = await page.evaluate(async ([source, to, w, h, q]) => {
    const image = await createImageBitmap(await (await fetch(source)).blob());
    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h ?? Math.round(w * image.height / image.width) });
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return [canvas.toDataURL(to, q), canvas.width, canvas.height];
  }, [`data:image/png;base64,${bytes.toString('base64')}`, type, width, height, quality]);
  const file = Buffer.from(url[0].split(',')[1], 'base64');
  if (path) writeFileSync(path, file);
  if (path) console.log(path.slice(root.length + 1), `${url[1]} x ${url[2]}`, `${file.length >> 10} KB`);
  return file;
}

if (wants('app') || wants('border')) {
  const page = await studio.start({ width: 1440, height: 900 });
  await studio.openRoll(page);
  if (wants('app')) {
    await run(page, 'open_photo', { photo: 2 });
    for (const lang of ['zh', 'ja', 'en']) {
      await page.evaluate(to => document.querySelector(`#studioLanguages [data-lang="${to}"]`).click(), lang);
      await settled(page);
      await page.waitForTimeout(1500);
      await saved(page, await page.screenshot(), 'image/webp', join(app, `src/assets/light-table/app${lang === 'en' ? '' : `-${lang}`}.webp`), 1600);
    }
  }
  if (wants('border')) {
    await run(page, 'open_photo', { photo: 8 });
    await settled(page);
    await page.evaluate(() => {
      const set = (id, change) => { const field = document.getElementById(id); change(field); field.dispatchEvent(new Event('change', { bubbles: true })); };
      set('sprocketStyleSelect', field => { field.value = 'kodakColor|KODAK PORTRA 400'; });
      for (const id of ['sprocketTextEnabledInput', 'sprocketFrameNumberEnabledInput', 'sprocketDxEnabledInput']) set(id, field => { field.checked = true; });
      set('studioExportBorder', field => { field.checked = true; });
    });
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.evaluate(() => document.getElementById('exportSingleBtn').click())]);
    await saved(page, readFileSync(await download.path()), 'image/webp', join(app, 'src/assets/light-table/framed.webp'), 1200);
  }
  await page.context().close();
}

if (wants('cover')) {
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 630 } })).newPage();
  await page.goto(`${origin}/guide.html`);
  await page.evaluate(() => {
    const frame = name => `<img src="/src/assets/light-table/${name}-negative.webp" alt="">`;
    document.body.innerHTML = `<style>
      body { position: relative; height: 630px; overflow: hidden; }
      .film-strip { position: absolute; left: -64px; top: 58px; --mm: 11.35px; --frames: 3; }
      .glass { position: absolute; left: 662px; top: 45px; width: 372px; height: 372px; border: 15px solid #0b0b0c; border-radius: 50%;
        background: url(/src/assets/light-table/taxi-print.webp) 51% 40% / 640px auto; box-shadow: inset 0 0 0 1px #000, inset 0 0 34px rgb(0 0 0 / .4), 0 26px 40px -12px rgb(0 0 0 / .5), 0 0 1px #000; }
      h1 { position: absolute; left: 60px; bottom: 74px; max-width: none; font-size: 68px; line-height: 1; }
      p { position: absolute; left: 62px; bottom: 38px; font-size: 23px; line-height: 1; }
    </style><div class="film-strip">${['stall', 'taxi', 'road'].map((name, i) => frame(name).replace('<img', `<img style="--frame:${i}"`)).join('')}</div><div class="glass"></div>
    <h1>Free film negative converter</h1><p>NeoAnalogLab</p>`;
    return Promise.all([document.fonts.ready, ...[...document.images].map(image => image.decode())]);
  });
  await page.waitForTimeout(400);
  const path = join(app, 'public/og-cover.png');
  await page.screenshot({ path });
  console.log(path.slice(root.length + 1), '1200 x 630', `${readFileSync(path).length >> 10} KB`);
  await page.context().close();
}

if (wants('icons')) {
  // The home screen rounds the corners itself, so there the mark lies on a full square.
  const mark = readFileSync(join(app, 'public/favicon.svg'), 'utf8');
  const page = await (await browser.newContext({ viewport: { width: 256, height: 256 } })).newPage();
  const drawn = async (size, svg) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    return page.screenshot({ omitBackground: true });
  };
  const square = mark.replace(' rx="14"', '').replace('<path ', '<path transform="translate(32 32) scale(.86) translate(-32 -32)" ');
  writeFileSync(join(app, 'public/apple-touch-icon.png'), await drawn(180, square));
  // An .ico file holds PNGs behind a directory of 16 bytes per picture.
  const pictures = [];
  for (const size of [16, 32, 48]) pictures.push([size, await drawn(size, mark)]);
  const directory = Buffer.alloc(6 + 16 * pictures.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(pictures.length, 4);
  let at = directory.length;
  pictures.forEach(([size, png], i) => {
    const entry = 6 + 16 * i;
    directory.writeUInt8(size, entry);
    directory.writeUInt8(size, entry + 1);
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(png.length, entry + 8);
    directory.writeUInt32LE(at, entry + 12);
    at += png.length;
  });
  writeFileSync(join(app, 'public/favicon.ico'), Buffer.concat([directory, ...pictures.map(([, png]) => png)]));
  console.log('negative2positive/public/apple-touch-icon.png, favicon.ico');
  await page.context().close();
}

await studio.close();
process.exit(0);
