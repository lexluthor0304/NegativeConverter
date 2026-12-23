import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { launchStudioBrowser } from './studio-browser.mjs';
import { createServer } from 'vite';
import { wedge } from '../negative2positive/test-fixtures/densityWedge.mjs';
import { encodeTiffBlob } from '../negative2positive/src/codecs/imageEncoders.js';
import { decodeTiffBuffer } from '../negative2positive/src/codecs/tiffFileLoader.js';
import { P3_PROFILE, SRGB_PROFILE } from '../negative2positive/src/silvercore/color/profiles.js';
import { developComparison } from '../negative2positive/src/analysis/floatNegative.js';
globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const session = await createServer({ configFile: 'negative2positive/vite.config.js',
  server: { host: '127.0.0.1', port: 5193, strictPort: false, open: false }, logLevel: 'error' });
const inputs = [], scans = [];
for (const [i, scene] of ['blue','green','amber'].entries()) {
  const p = wedge(scene, 'toe', { width: 512, height: 384, seed: i + 123 });
  const buffer = Buffer.from(await encodeTiffBlob(p.data, p.width, p.height, 16, null, { colorSpace: 'srgb' }).arrayBuffer());
  inputs.push({ name: 'test-' + i + '.tif', mimeType: 'image/tiff', buffer });
  scans.push(p);
}
let browser;
try {
  await session.listen();
  const origin = new URL(session.resolvedUrls.local[0]).origin;
  browser = await launchStudioBrowser();
  const page = await browser.newPage({ acceptDownloads:true, viewport:{width:1360,height:900} });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') console.log(msg.text().slice(0,150)); });
  await page.addInitScript(() => { window.showSaveFilePicker = undefined; });
  await page.route('**/*', route => {
    const req = route.request();
    if (req.url().startsWith('https://api.github.com/repos/')) return route.fulfill({ json: {stargazers_count:0}, headers:{'access-control-allow-origin':'*'} });
    if (req.method() !== 'GET' || ![origin,'null'].includes(new URL(req.url()).origin)) {
      errors.push(req.url());
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(origin + '/?lang=zh');
  await page.setInputFiles('#fileInput', inputs);
  await page.waitForSelector('body.studio-ready:not([data-studio-busy])',{timeout:60000});
  await page.click('#exportBtn');
  await page.click('#studioExportMore > summary');
  const menu = page.locator('#openFloatLab');
  await menu.waitFor({timeout:6000});
  console.log('menu', await menu.innerText());
  await menu.click();
  const wait = async () => {
    await page.waitForFunction(() => !document.querySelector('#fl-save')?.disabled && document.querySelector('#floatLab canvas')?.width > 1, null, { timeout:15000 })
      .catch(async err => { console.log(await page.locator('#floatLab [role=status]').allTextContents(),errors);throw err; });
  };
  await wait();
  await mkdir('output/v3', { recursive:true });
  await page.screenshot({path:'output/v3/float-desktop.png'});
  const save = async button => {
    const [file] = await Promise.all([page.waitForEvent('download', {timeout:25000}),page.click(button)]);
    const bytes = await readFile(await file.path());
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  };
  const p3 = decodeTiffBuffer(await save('#fl-save'));
  assert.deepEqual(p3.__iccProfile, P3_PROFILE);
  await page.selectOption('#fl-space','srgb');
  const rgb = decodeTiffBuffer(await save('#fl-save'));
  assert.deepEqual(rgb.__iccProfile, SRGB_PROFILE);
  const ref = developComparison(scans[0]);
  assert.ok(rgb.__image16.data.every((v,i) => v === ref[i]), 'full-size RGB16 matches the reference');
  const proof = await page.evaluate(() => {
    const canvas = document.querySelector('#floatLab canvas');
    const d = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    return Array.from(d.slice(0, 4096));
  });
  assert.ok(proof.every((v,i) => v === (ref[i] >>> 8)), 'sRGB proof matches the TIFF');
  const first = await page.inputValue('#fl-file');
  await page.click('#fl-pick');
  const rect = await page.locator('#floatLab canvas').boundingBox();
  await page.mouse.click(rect.x + rect.width * 0.125,rect.y + rect.height * 0.5);
  await wait();
  assert.equal(await page.innerText('#fl-pick'),'已取灰');
  await page.selectOption('#fl-file',first === '1' ? '0' : '1');
  await wait();
  assert.ok(await page.isDisabled('#fl-auto'));
  await page.selectOption('#fl-file',first);
  await wait();
  assert.ok(await page.isEnabled('#fl-auto'));
  await page.click('#fl-auto');
  await wait();
  assert.ok(await page.isDisabled('#fl-auto'));
  await page.check('#fl-roll');
  await wait();
  await page.selectOption('#fl-file',first === '1' ? '0' : '1');
  await wait();
  await page.selectOption('#fl-model','soft');
  await page.check('#fl-warm');
  await wait();
  await page.setInputFiles('#fl-json',{name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{}')});
  await page.waitForFunction(()=>document.querySelector('#floatLab [role=status]').innerText.includes('无效'),null,{timeout:4000});
  assert.equal(await page.inputValue('#fl-model'),'soft');
  const model = await save('#fl-template');
  await page.setInputFiles('#fl-json',{name:'sample.json',mimeType:'application/json',buffer:Buffer.from(model)});
  await page.waitForFunction(()=>document.querySelector('#fl-model').value==='custom');
  await wait();
  const zip = new Uint8Array(await save('#fl-all'));
  const names = new TextDecoder().decode(zip).match(/test-[0-2]-float\.tif/g);
  assert.equal(zip[0], 0x50);
  assert.equal(new Set(names).size,3);
  await wait();
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.evaluate(() => {
    window.showSaveFilePicker = async () => { throw new DOMException('Cancelled', 'AbortError'); };
  });
  await page.click('#fl-all');
  await page.waitForFunction(() => document.querySelector('#floatLab [role=status]').innerText.includes('已取消'));
  await wait();
  assert.equal(downloads, 0);
  await page.setViewportSize({width:375,height:667});
  await page.screenshot({path:'output/v3/float-phone.png'});
  assert.ok(await page.locator('#floatLab').evaluate(d=>d.scrollWidth<=d.clientWidth));
  await page.click('#fl-close');
  await page.waitForSelector('#floatLab',{state:'detached'});
  assert.deepEqual(errors, []);
  console.log('Float lab: 16-bit P3 and sRGB, proof, calibration, roll ZIP, cancellation and mobile layout passed.');
} finally { await browser?.close(); await session.close(); }
