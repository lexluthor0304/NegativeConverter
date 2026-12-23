// Real Studio controls and conversion, with a local-only Tauri bridge.
// Native consent, disk, cancellation and HTTP are tested by Cargo.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'vite';
import { launchStudioBrowser } from './studio-browser.mjs';
import { wedge } from '../negative2positive/test-fixtures/densityWedge.mjs';
import { scanTiff } from '../negative2positive/test-fixtures/tiffScan.mjs';
import { i18n } from '../negative2positive/src/app/i18n.js';

function installBridge({ os, preview, enabled }) {
  const probe = window.probe = { messages: [], cancelled: true, saves: 0, picks: 0, enabled };
  if (!os) return;
  window.__TAURI__ = { core: { async invoke(name, args) {
    if (name === 'get_platform_info') return { shell: 'tauri', os, capabilities: {
      nativeDialogs: os !== 'ios', externalLinks: true
    } };
    if (name === 'get_memory_info') return { totalBytes: 8 * 1024 ** 3, availableBytes: 4 * 1024 ** 3, os };
    if (name === 'get_app_version') return '1.0.12';
    if (name === 'native_raw_info') return { available: false };
    if (name === 'get_webview_compositing') return {};
    if (name.includes('desktop_usage')) {
      probe.messages.push([name, args || null]);
      if (name === 'desktop_usage_status') return { enabled: probe.enabled, preview };
      if (name === 'set_desktop_usage') {
        if (probe.fail) throw Error('disk');
        probe.enabled = args.enabled;
        return { enabled: probe.enabled, preview };
      }
      // A failed dispatch cannot abort the conversion or the native save.
      if (name === 'desktop_usage_milestone' && os === 'windows') throw Error('bridge offline');
      return;
    }
    if (name === 'pick_export_file_path' || name === 'pick_export_directory') {
      probe.picks++;
      return probe.cancelled ? null : '/tmp/mock-destination';
    }
    if (name === 'check_export_destination') return true;
    if (name === 'begin_export_write') return 1;
    if (name === 'append_export_chunk') { probe.bytes = (probe.bytes || 0) + args.byteLength; return; }
    if (name === 'finish_export_write') { probe.saves++; return { saved: true, path: '/tmp/mock-destination' }; }
    return null;
  } } };
}

const session = await createServer({
  configFile: 'negative2positive/vite.config.js',
  server: { host: '127.0.0.1', port: 5190, strictPort: false, open: false },
  logLevel: 'error',
});
let browser;
try {
  await session.listen();
  const origin = new URL(session.resolvedUrls.local[0]).origin;
  browser = await launchStudioBrowser();
  const issues = [];
  const fixture = wedge('blue', 'crossover', { width: 672, height: 448 });
  const file = {
    name: 'local-only-photo.tif', mimeType: 'image/tiff',
    buffer: Buffer.from(scanTiff(fixture.data, fixture.width, fixture.height, { compression: 8 })),
  };
  const shots = process.env.NC_USAGE_SCREENSHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  for (const [os, lang, preview, enabled] of [
    [null,'en',false,false], ['ios','ja',false,false],
    ['macos','zh',true,false], ['windows','en',false,false], ['linux','ja',false,true],
  ]) {
    const page = await browser.newPage({ viewport: { width: 1140, height: 736 } });
    page.setDefaultTimeout(20000);
    page.on('pageerror', err => issues.push(err.message));
    await page.route('**/*', route => {
      const req = route.request();
      if (req.method() === 'GET' && req.url() === 'https://api.github.com/repos/lexluthor0304/NegativeConverter') {
        return route.fulfill({ json: { stargazers_count: 0 }, headers: { 'access-control-allow-origin':'*' } });
      }
      if (req.method() !== 'GET' || ![origin, 'null'].includes(new URL(req.url()).origin) || req.url().includes('/api/desktop-usage')) {
        issues.push(req.method() + ' ' + req.url());
        return route.abort();
      }
      return route.continue();
    });
    await page.addInitScript(installBridge, { os, preview, enabled });
    await page.goto(origin + '/?lang=' + lang + (os ? '' : '&shell=desktop'));
    await page.waitForSelector('#studioMenu > summary');
    const messages = () => page.evaluate(() => window.probe.messages);
    if (!os || os === 'ios') {
      assert.equal(await page.locator('#studioDesktopUsage').count(), 0);
      assert.deepEqual(await messages(), []);
      await page.close();
      continue;
    }
    const t = i18n[lang];
    const dialog = page.locator('#desktopUsageDialog');
    const entry = page.locator('#studioDesktopUsage');
    const open = async () => {
      await page.click('#studioMenu > summary');
      if (!await entry.isVisible()) await page.click('#studioLinks > summary');
      await entry.click();
      await dialog.waitFor();
      assert.equal(await page.evaluate(() => document.activeElement.id), 'usageCancel');
      assert.equal(await dialog.locator('#usageHeading').innerText(), t.usageTitle);
    };
    await entry.waitFor({ state: 'attached' });
    assert.equal(await entry.locator('.usage-state').textContent(), enabled ? t.usageOn : t.usageOff);
    await open();
    assert.equal(await dialog.locator('.usage-preview').isVisible(), preview);
    assert.equal(await dialog.locator('#usageApply').innerText(), enabled ? t.usageDisable : t.usageEnable);
    assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
    if (shots) await page.screenshot({ path: shots + '/' + os + '-' + lang + '.png' });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(await messages(), [['desktop_usage_status', null]]);
    const convert = async () => {
      await page.setInputFiles('#fileInput', os === 'linux'
        ? [file, { ...file, name: 'local-only-photo-2.tif' }] : file);
      await page.waitForSelector('body.studio-ready:not([data-studio-busy])', { timeout: 60000 });
    };
    if (os === 'macos' || enabled) await convert();
    if (!enabled) {
      await open();
      await page.click('#usageApply');
      await dialog.waitFor({ state:'hidden' });
      assert.equal(await entry.locator('.usage-state').textContent(), t.usageOn);
      assert.deepEqual(await messages(), [['desktop_usage_status',null], ['set_desktop_usage',{enabled:true}]]);
    }
    if (os === 'windows') await convert();
    const save = async (button = '#exportSingleBtn') => {
      if (!await page.locator('#exportDropdownMenu').isVisible()) await page.click('#exportBtn');
      await page.click(button);
    };
    if (os === 'windows' || os === 'linux') {
      const expected = (await messages()).filter(([name]) => name === 'desktop_usage_milestone');
      assert.deepEqual(expected, [['desktop_usage_milestone', { milestone: 'develop' }]]);
      await save();
      await page.waitForFunction(() => window.probe.picks > 0);
      await page.waitForSelector('#exportBtn:enabled');
      assert.deepEqual((await messages()).filter(([name]) => name === 'desktop_usage_milestone'), expected);
      await page.evaluate(() => { window.probe.cancelled = false; });
      // On Linux, make the first successful save a two-file folder export.
      // Neither its second file nor a later single save should count twice.
      for (const count of os === 'linux' ? [2, 3] : [1, 2]) {
        await save(os === 'linux' && count === 2 ? '#exportZipBtn' : '#exportSingleBtn');
        await page.waitForFunction(n => window.probe.saves === n, count);
        await page.waitForSelector('#exportBtn:enabled');
      }
      assert.ok(await page.evaluate(() => window.probe.bytes > 0));
      assert.deepEqual((await messages()).filter(([name]) => name === 'desktop_usage_milestone'),
        [...expected, ['desktop_usage_milestone', { milestone: 'export' }]]);
    }
    await open();
    if (os === 'macos') {
      await page.evaluate(() => { window.probe.fail = true; });
      await page.click('#usageApply');
      await dialog.locator('[role=alert]').waitFor();
      assert.equal(await page.locator('#usageApply').textContent(), t.usageDisable);
      await page.evaluate(() => { window.probe.fail = false; });
    }
    await page.click('#usageApply');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await entry.locator('.usage-state').textContent(), t.usageOff);
    assert.deepEqual((await messages()).at(-1), ['set_desktop_usage', { enabled: false }]);
    assert.doesNotMatch(JSON.stringify(await messages()), /local-only-photo|mock-destination/);
    console.log('Desktop bridge', os, lang, 'dialog, consent and counters passed');
    await page.close();
  }
  assert.deepEqual(issues, []);
  console.log('Studio usage UI passed without external traffic');
} finally {
  await browser?.close();
  await session.close();
}
