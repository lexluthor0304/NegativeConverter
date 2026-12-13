import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir, readFile, mkdtemp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const out = join(root, 'output', 'station');
const fixture = (name) => join(root, 'negative2positive', 'test-fixtures', name);
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.CHROME_BIN ? undefined : 'chrome',
  executablePath: process.env.CHROME_BIN
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.setDefaultTimeout(30000);
  const snap = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(out, name + '.png') });
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          !Array.from(document.querySelectorAll('dialog[open]')).some((d) => d.scrollWidth > d.clientWidth + 1)
      ),
      name
    );
  };
  const click = (key) => page.click('[data-station="' + key + '"]');
  const ready = async () => {
    await page.waitForFunction(() => document.querySelector('#scanStation section')?.inert === false);
    const msg = await page.textContent('#scanStation footer');
    console.log(msg);
    assert.ok(!msg.includes('未完成'), msg);
  };
  await page.goto((process.env.STUDIO_URL || 'http://127.0.0.1:5361') + '/?lang=zh');
  await page.waitForSelector('#stationLauncher');
  await page.waitForTimeout(500);
  await snap('welcome');
  await page.locator('#stationCompare').press('ArrowRight');
  assert.equal(await page.inputValue('#stationCompare'), '43');
  await page.locator('#stationCompare').blur();
  await page.setViewportSize({ width: 390, height: 844 });
  await snap('phone');
  await page.click('#stationLauncher');
  await ready();
  await click('rig');
  await page.fill('#stationName', 'Light table');
  await page.setInputFiles('#stationFiles', fixture('lightpad-blank.png'));
  await click('save');
  await ready();
  await page.waitForSelector('.station-entry');
  await snap('calibration');
  const calibration = page.waitForEvent('download');
  await click('export');
  const savedRig = JSON.parse(await readFile(await (await calibration).path(), 'utf8'));
  assert.ok(savedRig.reference.width > 0 && savedRig.map);
  await page.selectOption('#stationMode', 'live');
  assert.equal(await page.getAttribute('body', 'data-station-mode'), 'live');
  await page.selectOption('#stationMode', 'auto');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.setInputFiles(
    '#fileInput',
    ['store-negative.jpg', 'negative-sample.jpg', 'negative-sample-2.jpg'].map(fixture)
  );
  await page.waitForSelector('body.studio-loaded #stationRail');
  await page.waitForFunction(
    () =>
      !document.body.dataset.studioBusy && document.querySelectorAll('#fileListItems .file-list-name').length === 3
  );
  await page.waitForTimeout(2500);
  await snap('simple');
  await page.click('#stationRail');
  await ready();
  await page.selectOption('#stationMode', 'pro');
  await click('inspect');
  await ready();
  await page.waitForSelector('.station-frame');
  assert.equal(await page.locator('.station-frame').count(), 3);
  assert.equal(await page.locator('.station-zones i').count(), 27);
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.station-frame img')].every((img) => img.naturalWidth > 0)
  );
  await page.locator('.station-frame').first().click();
  assert.equal(await page.locator('.station-detail:visible .station-grid span').count(), 9);
  await snap('review');
  await click('filter');
  await ready();
  await click('filter');
  await ready();
  assert.equal(await page.locator('.station-frame').count(), 3);
  await click('report');
  await click('lab');
  await page.fill('#stationName', 'Warm proof');
  const job = await mkdtemp(join(tmpdir(), 'nc-references-'));
  try {
    const source = ['store-negative.jpg', 'negative-sample.jpg', 'negative-sample-2.jpg'];
    const result = JSON.parse(
      execFileSync(
        process.execPath,
        [
          join(root, 'scripts/agent.mjs'),
          ...source.flatMap((f) => ['--input', fixture(f)]),
          '--format',
          'jpeg',
          '--output',
          job
        ],
        { encoding: 'utf8', timeout: 120000 }
      )
    );
    const references = [];
    for (const file of result.files.reverse()) {
      const base64 = await page.evaluate(
        async (data) => {
          const img = new Image();
          img.src = 'data:image/jpeg;base64,' + data;
          await img.decode();
          const canvas = document.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const pixels = ctx.getImageData(0, 0, img.width, img.height);
          for (let i = 0; i < pixels.data.length; i += 4) {
            pixels.data[i] += 22;
            pixels.data[i + 1] += 11;
            pixels.data[i + 2] -= 15;
          }
          ctx.putImageData(pixels, 0, 0);
          return canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
        },
        await readFile(file.output, 'base64')
      );
      references.push({
        name: 'lab' + references.length + '.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from(base64, 'base64')
      });
    }
    await page.setInputFiles('#stationFiles', references);
    await click('save');
    await ready();
    const entry = page.locator('.station-entry').first();
    await entry.waitFor();
    console.log(await entry.textContent());
    const download = page.waitForEvent('download');
    await click('.cube');
    assert.equal((await readFile(await (await download).path(), 'utf8')).trim().split('\n').length, 33 ** 3 + 3);
    const lookDownload = page.waitForEvent('download');
    await click('export');
    const learned = JSON.parse(await readFile(await (await lookDownload).path(), 'utf8'));
    assert.equal(learned.validation.pairs.length, 3);
    assert.ok(learned.validation.deltaAfter < learned.validation.deltaBefore);
    const output = join(job, 'learned');
    const exported = JSON.parse(
      execFileSync(
        process.execPath,
        [
          join(root, 'scripts/agent.mjs'),
          '--input',
          fixture('store-negative.jpg'),
          '--output',
          output,
          '--profile',
          await (await lookDownload).path(),
          '--inspect',
          '--proofs'
        ],
        { encoding: 'utf8', timeout: 120000 }
      )
    );
    const project = JSON.parse(await readFile(exported.project, 'utf8'));
    assert.equal(project.files[0].settings.look.source, 'Warm proof');
    assert.equal(exported.files[0].rendered16, true);
    await snap('lab');
    await click('apply');
    await ready();
    await click('undo');
    await ready();
  } finally {
    await rm(job, { recursive: true, force: true });
  }
  await click('archive');
  await page.fill('#stationName', 'Roll 36');
  await click('save');
  await ready();
  await page.waitForSelector('.station-entry');
  await page.selectOption('.station-entry select', '4');
  await ready();
  await snap('archive');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1000);
  await snap('darkroom');
  await page.reload();
  await page.click('#stationLauncher');
  await ready();
  await click('archive');
  await page.waitForSelector('.station-entry');
  assert.match(await page.textContent('.station-entry'), /Roll 36/);
  assert.equal(await page.inputValue('.station-entry select'), '4');
  await page.fill('.station-search', 'unrelated');
  assert.equal(await page.locator('.station-entry').count(), 0);
  await page.fill('.station-search', 'roll');
  await click('open');
  await page.waitForSelector('#scanStation', { state: 'hidden' });
  await page.setInputFiles(
    '#fileInput',
    ['store-negative.jpg', 'negative-sample.jpg', 'negative-sample-2.jpg'].map(fixture).reverse()
  );
  await page.waitForFunction(
    () =>
      !document.body.dataset.studioBusy && document.querySelectorAll('#fileListItems .file-list-name').length === 3
  );
  await page.waitForFunction(() =>
    document.querySelector('#fileListItems .file-list-name')?.textContent.includes('store-negative')
  );
  assert.deepEqual(errors, []);
  console.log('Station checks passed');
} finally {
  await browser.close();
}
