// Open a synthetic masked negative in the actual editor. Inspect exported
// files with the decoders, rather than trusting the control labels.
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { launchStudioBrowser } from './studio-browser.mjs';
import { checkPresetSwitch } from './preset-switch-smoke.mjs';
import { createServer } from 'vite';
import { wedge } from '../negative2positive/test-fixtures/densityWedge.mjs';
import { scanTiff } from '../negative2positive/test-fixtures/tiffScan.mjs';
import { P3_PROFILE, outputProfile } from '../negative2positive/src/silvercore/color/profiles.js';
import { convertOutput16, normalizeScanColor } from '../negative2positive/src/silvercore/color/iccTransform.js';
import { decodeTiffBuffer } from '../negative2positive/src/codecs/tiffFileLoader.js';
import { loadPngFile } from '../negative2positive/src/codecs/pngFileLoader.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const { width, height, data } = wedge('blue', 'crossover', { width: 1024, height: 768 });
const p3 = await convertOutput16(data, 'display-p3');
const scan = scanTiff(p3, width, height, { tile: 128, planar: true, channels: 4, alpha: 2, profile: P3_PROFILE, compression: 8 });
const session = await createServer({
  configFile: 'negative2positive/vite.config.js',
  server: { host: '127.0.0.1', port: 5189, strictPort: false, open: false },
  logLevel: 'error'
});
let browser;
try {
  await session.listen();
  const origin = new URL(session.resolvedUrls.local[0]).origin;
  browser = await launchStudioBrowser();
  const page = await browser.newPage({ acceptDownloads: true, viewport: { width: 1360, height: 860 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const req = route.request();
    // The GitHub star counter is independent of Studio. Answer it locally.
    if (req.method() === 'GET' && req.url() === 'https://api.github.com/repos/lexluthor0304/NegativeConverter') {
      return route.fulfill({ json: { stargazers_count: 0 }, headers: { 'access-control-allow-origin': '*' } });
    }
    if (req.method() !== 'GET' || ![origin, 'null'].includes(new URL(req.url()).origin)) {
      errors.push(req.method() + ' ' + req.url());
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(origin + '/?lang=en');
  assert.deepEqual(errors, []);
  await page.setInputFiles('#fileInput', { name: 'calibration-p3.tif', mimeType: 'image/tiff', buffer: Buffer.from(scan) });
  await page.waitForSelector('body.studio-ready:not([data-studio-busy])', { timeout: 60000 });
  assert.equal(await page.inputValue('#coreColorModelStep2'), 'neutral-axis');

  const summary = page.locator('#studioExportSettings summary');
  const select = page.locator('#exportColorSpace');
  const label = page.locator('#studioExportSummary');
  const format = name => page.locator('.format-btn[data-format="' + name + '"]');
  const bits = page.locator('.bitdepth-btn[data-bitdepth="16"]');
  async function controls() {
    if (!await summary.isVisible()) await page.click('#exportBtn');
    if (!await bits.isVisible()) await summary.click();
  }
  await controls();
  await bits.click();
  await select.selectOption('display-p3');
  await format('jpeg').click();
  assert.ok(!await select.isVisible() && await bits.isDisabled());
  assert.match(await label.innerText(), /JPEG/);
  await format('dng').click();
  assert.ok(!await select.isVisible() && !await bits.isVisible());
  await format('png').click();
  assert.ok(await select.isVisible());
  assert.equal(await select.inputValue(), 'display-p3');

  const images = [];
  for (const [kind, space] of [['png', 'display-p3'], ['tiff', 'adobe-rgb'], ['png', 'srgb']]) {
    await controls();
    await format(kind).click();
    await select.selectOption(space);
    assert.equal(await format(kind).getAttribute('aria-pressed'), 'true');
    assert.equal(await bits.getAttribute('aria-pressed'), 'true');
    const name = space === 'display-p3' ? 'P3' : space === 'adobe-rgb' ? 'Adobe RGB' : 'sRGB';
    assert.equal(await label.textContent(), kind.toUpperCase() + ' · 16-bit · ' + name);
    if (process.env.NC_COLOR_SCREENSHOTS) {
      await mkdir('output/playwright', { recursive: true });
      await page.screenshot({ path: 'output/playwright/export-' + space + '.png' });
    }
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#exportSingleBtn')]);
    const bytes = await readFile(await download.path());
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const image = (kind === 'png' ? loadPngFile : decodeTiffBuffer)(buffer);
    assert.deepEqual(image.__iccProfile, outputProfile(space).bytes);
    assert.deepEqual([image.width, image.height], [width, height]);
    assert.ok(image.__image16.data instanceof Uint16Array);
    await normalizeScanColor(image);
    images.push(image.__image16.data);
    console.log(kind, space, bytes.length, 'bytes, profile verified');
    await page.waitForSelector('#exportBtn:enabled');
  }
  const ref = images.pop();
  for (const image of images) {
    let sum = 0, worst = 0;
    for (let i = 0; i < image.length; i++) {
      const d = Math.abs(image[i] - ref[i]);
      sum += d;
      worst = Math.max(worst, d);
    }
    console.log('Profile round trip in 16-bit codes:', sum / image.length, 'mean,', worst, 'max');
    assert.ok(sum / image.length < 2 && worst < 100);
  }
  let err = 0, blue = 0, count = 0;
  for (let y = 100; y < height - 100; y++) {
    const i = (y * width + 128) * 4;
    const j = (y * width + 700) * 4;
    err += Math.max(...ref.subarray(i, i + 3)) - Math.min(...ref.subarray(i, i + 3));
    if (ref[j + 2] > ref[j + 1] && ref[j + 2] > ref[j]) blue++;
    count++;
  }
  console.log('Neutral spread in 8-bit codes', err / count / 257, 'blue rows', blue, '/', count);
  assert.ok(err / count / 257 < 4 && blue >= 0.98 * count);
  await page.setViewportSize({ width: 390, height: 844 });
  await controls();
  assert.ok(await select.isVisible());
  assert.ok(await page.locator('#exportDropdownMenu').evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && el.scrollWidth <= el.clientWidth;
  }), 'the phone menu fits and has no horizontal overflow');
  if (process.env.NC_COLOR_SCREENSHOTS) await page.screenshot({ path: 'output/playwright/export-mobile.png' });
  assert.deepEqual(errors, []);
  await checkPresetSwitch(page, origin, scan);
  assert.deepEqual(errors, []);
  console.log('Studio colour smoke passed');
} finally {
  await browser?.close();
  await session.close();
}
