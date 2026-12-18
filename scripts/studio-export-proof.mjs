// Offline Play Raw check. Exercise the default Studio UI from import to
// JPEG download. Compare the visible canvas with the actual exported file.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { launchStudioBrowser } from './studio-browser.mjs';
import { createServer } from 'vite';
import { verifiedFilmSamples } from './blind-film-samples.mjs';

async function signature(page, file) {
  await page.setInputFiles('input', file);
  return page.evaluate(async () => {
    const bitmap = await createImageBitmap(document.querySelector('input').files[0]);
    const { width, height } = bitmap;
    // Exclude borders, viewer overlays and slight differences in rounding.
    const canvas = new OffscreenCanvas(256, 256);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, width * .1, height * .1, width * .8, height * .8, 0, 0, 256, 256);
    bitmap.close();
    const { data } = ctx.getImageData(0, 0, 256, 256);
    const channels = [0, 1, 2].map(c => {
      const hist = new Uint32Array(256);
      for (let i = c; i < data.length; i += 4) ++hist[data[i]];
      const rank = p => {
        let total = 0;
        return hist.findIndex(value => (total += value) >= p * 65536);
      };
      return [.1, .25, .5, .75, .9].map(rank);
    });
    return { width, height, channels };
  });
}

async function render(browser, origin, source, probe) {
  const page = await browser.newPage({ viewport: { width: 1340, height: 850 }, locale: 'en', serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(120000);
  // Block worker requests too. No telemetry or external assets are needed.
  await page.context().route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' && url.origin === origin) return route.continue();
    if (request.method() === 'GET' && url.origin === 'https://api.github.com') return route.fulfill({ json: { stargazers_count: 0 } });
    errors.push(request.method() + ' ' + url.origin);
    return route.abort();
  });
  try {
    await page.goto(origin + '/?lang=en');
    await page.setInputFiles('#fileInput', source);
    await page.waitForSelector('body.studio-ready:not([data-studio-busy])');
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    // Two exports can have the same size yet show different parts of a scan.
    // Record only the framing, never the file queue or complete recipe.
    const geometry = await page.evaluate(() => {
      const { settings, liveCrop, base } = window.__ncTwoStage.status();
      return { base, rotation: settings.rotationAngle ?? 0, mirrored: Boolean(settings.mirrored), crop: liveCrop };
    });
    assert.equal(geometry.base?.scale, 1, 'sample must be at full resolution before comparing crops');
    const surface = page.locator('#canvas:visible, #glCanvas:visible').first();
    const screenshot = await surface.screenshot({ animations: 'disabled', scale: 'css' });
    const preview = await signature(probe, { name: 'preview.png', mimeType: 'image/png', buffer: screenshot });
    const summary = page.locator('#studioExportSettings summary');
    if (!await summary.isVisible()) await page.click('#exportBtn');
    const jpeg = page.locator('.format-btn[data-format="jpeg"]');
    if (!await jpeg.isVisible()) await summary.click();
    await jpeg.click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#exportSingleBtn')]);
    const path = await download.path();
    const result = await signature(probe, path);
    const bytes = await readFile(path);
    assert.deepEqual(errors, []);
    assert.equal(bytes.readUInt16BE(), 0xffd8);
    assert.ok(Math.min(result.width, result.height) > 2000, 'the full scan should be exported');
    assert.ok(Math.abs(preview.width * result.height / (preview.height * result.width) - 1) < .01, 'crop changed');
    const shift = Math.max(...result.channels.flatMap((c, i) =>
      c.map((v, j) => Math.abs(v - preview.channels[i][j]))));
    return { bytes, width: result.width, height: result.height, geometry, shift };
  } finally {
    await page.close();
  }
}

export async function studioProof({ checkout, name, directory, dest, verify }) {
  const server = await createServer({ configFile: resolve(checkout, 'negative2positive/vite.config.js'),
    server: { host: '127.0.0.1', port: 5292, strictPort: false, hmr: false }, logLevel: 'error' });
  let browser;
  const rows = [];
  try {
    await server.listen();
    const origin = new URL(server.resolvedUrls.local[0]).origin;
    browser = await launchStudioBrowser();
    const probe = await browser.newPage();
    await probe.setContent('<input type="file">');
    for await (const { input, id, credit } of verifiedFilmSamples(directory)) {
      const { bytes, width, height, geometry, shift } = await render(browser, origin, input, probe);
      console.log(name, id, width + '×' + height, 'max inner RGB quantile shift', shift);
      // This is a large colour-drift detector. It does not require identical
      // resampling, film grain or quantization across screen and JPEG.
      if (verify) assert.ok(shift <= 14, id + ' differs visibly from its preview (' + shift + ')');
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const file = sha256.slice(0, 20) + '.jpg';
      if (dest) await writeFile(resolve(dest, file), bytes);
      rows.push({ id, credit, entry: { name, file, sha256, geometry: { ...geometry, width, height } }, width, height });
    }
    return rows;
  } finally {
    await browser?.close();
    await server.close();
  }
}

if (import.meta.main) {
  assert.ok(process.argv[2], 'Pass a directory containing the four named, unmodified Play Raw samples.');
  const proof = await studioProof({ checkout: resolve(import.meta.dirname, '..'), name: 'Studio current',
    directory: resolve(process.argv[2]), verify: true });
  // Measured once for the four digest-checked inputs. A change here needs
  // a review of the contact sheet before new dimensions are accepted.
  const expected = new Map([
    ['10-1.NEF', [6032, 4032]], ['1997_0001.cr2', [5314, 3546]],
    ['IMG_7221.cr2', [3529, 2306]], ['IMG_7291.cr2', [3370, 2220]],
  ]);
  assert.equal(proof.length, expected.size);
  for (const row of proof) {
    assert.deepEqual([row.width, row.height], expected.get(row.id), row.id + ' auto-frame size');
  }
}
