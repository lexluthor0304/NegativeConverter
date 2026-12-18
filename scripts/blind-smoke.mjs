import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { launchStudioBrowser } from './studio-browser.mjs';
import { createServer } from 'vite';
import { scanTiff } from '../negative2positive/test-fixtures/tiffScan.mjs';
import { wedge } from '../negative2positive/test-fixtures/densityWedge.mjs';
import { SRGB_PROFILE } from '../negative2positive/src/silvercore/color/profiles.js';

const { width, height, data } = wedge('green', 'toe', { width: 720, height: 480 });
const tif = scanTiff(data, width, height, { tile: 64, channels: 4, alpha: 2, planar: true, compression: 8, profile: SRGB_PROFILE });
const candidates = ['Candidate-Film', 'Candidate-Lab', 'Candidate-Scan', 'Candidate-Print'].map(name =>
  ({ name: name + '.tiff', mimeType: 'image/tiff', buffer: Buffer.from(tif) }));
const server = await createServer({
  configFile: 'negative2positive/vite.config.js',
  logLevel: 'error', server: { host: '127.0.0.1', port: 5191, strictPort: false, hmr: false }
});
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await launchStudioBrowser();
  const page = await browser.newPage({ viewport: { width: 1336, height: 860 } });
  page.setDefaultTimeout(10_000);
  const errors = [];
  const shot = async name => {
    if (!process.env.NC_BLIND_SCREENSHOTS) return;
    await mkdir('output/playwright', { recursive: true });
    await page.screenshot({ path: 'output/playwright/blind-' + name + '.png' });
  };
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text().slice(0, 400)); });
  page.on('dialog', dialog => dialog.accept());
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() !== 'GET' || url.origin !== origin || req.url().includes('Candidate-')) {
      errors.push(req.method() + ' ' + req.url());
      return route.abort();
    }
    if (url.pathname.endsWith('set.json')) return route.fulfill({ contentType: 'text/html', body: '' });
    return route.continue();
  });
  await page.goto(origin + '/blind/');
  const files = page.locator('#files');
  const outside = () => page.evaluate(() => ({
    x: document.documentElement.scrollWidth - innerWidth,
    y: document.documentElement.scrollHeight - innerHeight
  }));
  const score = async n => {
    await page.locator('#votes .letter').nth(n).click();
    await page.locator('#submit').click();
    await page.locator('#results').waitFor();
  };
  const read = async id => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#' + id).click()]);
    return readFile(await download.path(), 'utf8');
  };
  await page.locator('#picker').waitFor();
  await files.setInputFiles(candidates.slice(0, 1));
  await page.locator('#importError').getByText(/2 到 4/).waitFor();
  await files.setInputFiles(candidates);
  await page.locator('canvas').nth(3).waitFor();
  assert.ok(!(await page.locator('body').innerText()).includes('Candidate-'));
  assert.equal(await page.locator('#submit').isDisabled(), true);
  await page.waitForFunction(() => document.querySelector('canvas').width > 300);
  const rgb = await page.locator('canvas').first().evaluate(canvas => Array.from(canvas.getContext('2d')
    .getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data));
  const centre = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
  rgb.forEach((value, c) => assert.ok(Math.abs(value - (data[centre + c] >>> 8)) < 3));
  await shot('four');
  await page.locator('#plus').click();
  await page.waitForFunction(() => document.querySelector('#viewer').classList.contains('zoomed'));
  const box = await page.locator('canvas').first().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * .7, { steps: 3 });
  await page.mouse.up();
  await page.waitForFunction(() => [...document.querySelectorAll('canvas')].every(c => c.width > 300));
  const actualPixels = await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    return [...document.querySelectorAll('canvas')].map(c => c.toDataURL());
  });
  assert.equal(new Set(actualPixels).size, 1, 'synchronized zoom and drag on identical TIFFs');
  await page.locator('#solo').click();
  await page.locator('#switch button').nth(2).click();
  assert.equal(await page.locator('figure:visible b').innerText(), 'C');
  await page.locator('#annotate').click();
  await page.locator('#note').fill('=1+2, "A"');
  await page.locator('#save button').click();
  await score(2);
  const results = JSON.parse(await read('json'));
  assert.equal(results.frames[0].candidates[2].result, 'win');
  assert.equal(results.frames[0].note, '=1+2, "A"');
  assert.equal(results.frames[0].identical, true);
  assert.equal(results.summary.length, 0, 'byte-identical controls do not affect the tally');
  assert.match(await page.locator('#table').innerText(), /文件完全相同/);
  assert.ok((await read('csv')).includes(`"'=1+2, ""A"""`));
  await shot('scores');
  await page.locator('#review').click();
  assert.match(await page.locator('figure:visible figcaption').innerText(), /Candidate-/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.locator('#picker').waitFor();
  await files.setInputFiles(candidates.slice(0, 2));
  await page.locator('canvas:visible').nth(1).waitFor();
  assert.deepEqual(await outside(), { x: 0, y: 0 });
  await shot('phone');
  await page.setViewportSize({ width: 320, height: 640 });
  assert.deepEqual(await outside(), { x: 0, y: 0 });
  await page.locator('#open').click();
  await files.setInputFiles([candidates[0], { ...candidates[1], buffer: Buffer.from('not a TIFF') }]);
  await page.locator('#message').getByText(/无法解码/).waitFor();
  assert.equal(await page.locator('#votes .letter').first().isDisabled(), true);
  assert.equal(await page.locator('#votes .skip').isEnabled(), true);
  await page.locator('#open').click();
  await files.setInputFiles(candidates.slice(0, 2));
  await page.locator('canvas').first().waitFor();
  const proof = await readFile('negative2positive/test-fixtures/store-negative.jpg');
  const sha256 = createHash('sha256').update(proof).digest('hex');
  const file = sha256.slice(0, 20) + '.jpg';
  const demo = [{ type: 'studio', id: 'frame', entries: ['Older', 'Current'].map(name => ({ name, file, sha256 })) }];
  await page.route('**/set.json', route => route.fulfill({ json: demo }));
  await page.route('**/' + file, route => route.fulfill({ contentType: 'image/jpeg', body: proof }));
  await page.reload();
  await page.locator('canvas:visible').first().waitFor();
  assert.equal(await page.locator('#origin').textContent(), 'Studio 默认成片');
  assert.doesNotMatch(await page.locator('body').innerText(), /Older|Current/);
  assert.deepEqual(await outside(), { x: 0, y: 0 });
  // A default crop disagreement is for composition only. Keep both original
  // aspect ratios all the way to the canvas, regardless of candidate order.
  const entries = [];
  for (const width of [80, 160]) {
    const bytes = Buffer.from(await page.evaluate(width => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = 80;
      canvas.getContext('2d').fillRect(0, 0, width, 80);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    }, width), 'base64');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const file = sha256.slice(0, 20) + '.jpg';
    await page.route('**/' + file, route => route.fulfill({ contentType: 'image/jpeg', body: bytes }));
    entries.push({ file, sha256, name: 'Shape' + width });
  }
  demo.push({ type: 'framing', id: 'crop', entries });
  await page.reload();
  await page.locator('canvas:visible').first().waitFor();
  await page.locator('#next').click();
  await page.locator('#message').getByText(/只评取景/).waitFor();
  assert.equal(await page.locator('#reason').inputValue(), '自动取景');
  assert.ok(await page.locator('#reason').isDisabled());
  assert.ok(!await page.locator('#plus').isVisible());
  assert.doesNotMatch(await page.locator('body').innerText(), /Shape/);
  assert.deepEqual(await outside(), { x: 0, y: 0 });
  await page.setViewportSize({ width: 1336, height: 860 });
  await page.locator('#side').click();
  await page.waitForFunction(() => [...document.querySelectorAll('canvas')].every(c => c.width > 300));
  const ratios = await page.locator('canvas').evaluateAll(all => all.map(canvas => {
    const { width, height } = canvas;
    const ctx = canvas.getContext('2d');
    const opaque = pixels => pixels.data.reduce((n, a, i) => n + Number(i % 4 === 3 && a > 127), 0);
    return opaque(ctx.getImageData(0, height / 2, width, 1)) / opaque(ctx.getImageData(width / 2, 0, 1, height));
  }).sort((a, b) => a - b));
  assert.ok(ratios.length === 2 && ratios.every((v, i) => Math.abs(v - (1 + i)) < .01));
  await page.locator('#prev').click();
  await page.locator('#reason:enabled').waitFor();
  assert.ok(await page.locator('#plus').isVisible());
  await page.locator('#votes .tie').click();
  await page.locator('#submit').click();
  await score(0);
  const comparison = JSON.parse(await read('json'));
  assert.deepEqual(comparison.frames.map(row => row.identical), [true, false]);
  assert.equal(comparison.summary.length, 2);
  assert.ok(comparison.summary.every(row => row.type === 'framing'));
  assert.match(await page.locator('#table').innerText(), /第 1 组的文件完全相同/);
  demo[1].type = 'studio';
  await page.reload();
  await page.locator('canvas:visible').first().waitFor();
  await page.locator('#next').click();
  await page.locator('#message').getByText(/长宽比不一致/).waitFor();
  assert.ok(await page.locator('#votes .letter').first().isDisabled());
  demo[0].entries[0].sha256 = '0'.repeat(64);
  await page.reload();
  await page.locator('#message').getByText(/示例图与记录不符/).waitFor();
  assert.ok(await page.locator('#votes .letter').first().isDisabled());
  const profileSha256 = 'a'.repeat(64);
  demo.push({ type: 'software', id: 'shared', input: 'b'.repeat(64),
    entries: ['Profile', 'Engine'].map((name, index) =>
      ({ name, file, sha256, profileSha256: index === 0 ? profileSha256 : undefined })) });
  await page.goto(origin + '/blind/?set=software');
  await page.locator('canvas').first().waitFor();
  assert.equal(await page.locator('#counter').textContent(), '1 / 1');
  assert.equal(await page.locator('#origin').textContent(), '跨软件对照');
  assert.doesNotMatch(await page.locator('body').innerText(), /Profile|Engine/);
  await score(0);
  const external = JSON.parse(await read('json'));
  assert.equal(external.frames[0].candidates.find(c => c.name === 'Profile').profileSha256, profileSha256);
  assert.ok((await read('csv')).includes(profileSha256));
  assert.deepEqual(errors, []);
  console.log('Blind viewer: local TIFF, synchronized gestures, masked names, CSV/JSON, framing, controls, reveal, mobile and decode failure passed');
} finally {
  await browser?.close();
  await server.close();
}
