// A synthetic LinearRaw scan. Reopen the actual project in a fresh browser
// context so neither URL state nor a warm decode can hide recipe drift.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { encodeLinearDngBlob } from '../negative2positive/src/codecs/linearDng.js';
import { loadPngFile } from '../negative2positive/src/codecs/pngFileLoader.js';

async function writeScan(file) {
  const width = 720, height = 480;
  const data = new Uint16Array(width * height * 3);
  let seed = 2026;
  const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - .5);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 3) {
    const g = 4700 + Math.floor(x / width * 9500) + Math.floor(500 * Math.sin(y / 24));
    data[i] = Math.round(g * 2 + 400 * Math.sin(x / 32 + y / 55) + 240 * noise());
    data[i + 1] = Math.round(g + 160 * noise());
    data[i + 2] = Math.round(8900 + g * .33 + 240 * noise());
  }
  const tag = (key, value) => '&lt;General_' + key + '&gt;' + value + '%20&lt;/General_' + key + '&gt;';
  const frame = tag('ColorMode', 3) + tag('NegativeMode', 'TRUE') + tag('KodachromeMode', 'FALSE');
  const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description xmlns:Silverfast="LSI/" Silverfast:Company="LaserSoft Imaging" Silverfast:OriginalScanFrame="' +
    frame + '"/></rdf:RDF></x:xmpmeta>';
  const dng = encodeLinearDngBlob({ width, height, data }, { software: 'SilverFast 8.8.0', metadata: { xmp } });
  await writeFile(file, new Uint8Array(await dng.arrayBuffer()));
}

async function develop(browser, origin, source, projectFile) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 870 }, acceptDownloads: true, serviceWorkers: 'block' });
  const problems = [];
  page.on('pageerror', e => problems.push(e.message));
  page.on('dialog', dialog => dialog.accept());
  page.setDefaultTimeout(60000);
  await page.context().route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() === 'GET' && (url.origin === origin || url.protocol === 'blob:')) return route.continue();
    if (request.method() === 'GET' && url.origin === 'https://api.github.com') {
      return route.fulfill({ json: { stargazers_count: 0 }, headers: { 'access-control-allow-origin': '*' } });
    }
    problems.push(request.method() + ' ' + url.origin);
    return route.abort();
  });
  try {
    await page.goto(origin + '/?lang=en');
    await page.waitForFunction(() => !!window.__ncAnalysis);
    await page.evaluate(() => {
      window.showSaveFilePicker = undefined;
      const crop = document.getElementById('studioImportAutoCrop');
      if (crop.checked) crop.click();
    });
    if (projectFile) await page.setInputFiles('#projectInput', [source, projectFile]);
    else await page.setInputFiles('#fileInput', source);
    await page.waitForFunction(() => document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy &&
      !window.__ncAnalysis.pendingDetection() && !window.__ncAnalysis.converting());
    const [saved] = await Promise.all([page.waitForEvent('download'),
      page.evaluate(() => document.getElementById('studioSaveProject').click())]);
    assert.ok(saved.suggestedFilename().endsWith('.ncroll.json'));
    const project = JSON.parse(await readFile(await saved.path(), 'utf8'));
    const summary = page.locator('#studioExportSettings summary');
    if (!await summary.isVisible()) await page.click('#exportBtn');
    const png = page.locator('.format-btn[data-format="png"]');
    if (!await png.isVisible()) await summary.click();
    await png.click();
    await page.click('.bitdepth-btn[data-bitdepth="16"]');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#exportSingleBtn')]);
    const bytes = await readFile(await download.path());
    const image = loadPngFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    assert.ok(image.__image16?.data instanceof Uint16Array);
    assert.deepEqual(problems, []);
    return { project, hash: createHash('sha256').update(image.__image16.data).digest('hex') };
  } finally {
    await page.close();
  }
}

export async function scannerNegativeSmoke(browser, origin, dir) {
  const source = join(dir, 'flat-scanner.dng');
  const projectFile = join(dir, 'scan.ncroll.json');
  await writeScan(source);
  const initial = await develop(browser, origin, source);
  const [scan] = initial.project.files;
  assert.equal(scan.settings.filmType, 'color');
  assert.equal(scan.settings.filmTypeReason, 'scannerNegative');
  assert.equal(scan.rawColour, 'scanner');
  await writeFile(projectFile, JSON.stringify(initial.project));
  const saved = await develop(browser, origin, source, projectFile);
  assert.equal(saved.project.files[0].rawColour, 'scanner');
  assert.equal(saved.hash, initial.hash);
  delete scan.rawColour;
  await writeFile(projectFile, JSON.stringify(initial.project));
  const legacy = await develop(browser, origin, source, projectFile);
  assert.equal(legacy.project.files[0].rawColour, undefined);
  assert.notEqual(legacy.hash, initial.hash, 'legacy sRGB project must skip weak blue treatment');
  console.log('Scanner DNG: auto type, saved PNG16 pixels and legacy sRGB path passed', saved.hash.slice(0, 12));
}
