import assert from 'node:assert/strict';
import { openDesktopUsage } from './desktopUsage.js';
import { WEB_PLATFORM, fallbackTauriPlatform, simulatedPlatform, normalizePlatform } from './platform.js';

const desktop = os => normalizePlatform({ shell: 'tauri', os });
for (const info of [null, WEB_PLATFORM, simulatedPlatform('?shell=desktop'), simulatedPlatform('?shell=mobile'),
  fallbackTauriPlatform(), desktop('ios'), desktop('android'), { shell: 'web', os: 'macos' }]) {
  let called = false;
  assert.equal(await openDesktopUsage({ platform: info, invoke: () => { called = true; } }), null);
  assert.equal(called, false);
}
const platform = desktop('macos');
for (const invoke of [null, () => {}, () => ({ enabled:true }), () => ({enabled:1,preview:false}),
  async () => { throw Error('missing command'); }]) {
  assert.equal(await openDesktopUsage({ platform, invoke }), null);
}

for (const os of ['macos', 'linux', 'windows']) {
  const log = [];
  let allow;
  let broken = false;
  const usage = await openDesktopUsage({ platform: desktop(os), invoke: (cmd, args) => {
    log.push([cmd, args]);
    if (cmd === 'desktop_usage_status') return { enabled: false, preview: false };
    if (cmd === 'set_desktop_usage') {
      if (broken) throw Error('unwritable');
      return new Promise(resolve => { allow = () => resolve({ ...args, preview: false }); });
    }
    if (os === 'macos') throw Error('no IPC');
    if (os === 'windows') return Promise.reject(Error('offline'));
  }});
  assert.equal(usage.enabled, false);
  usage.mark('develop');
  usage.mark('export');
  assert.deepEqual(log, [['desktop_usage_status', undefined]]);
  assert.equal(await usage.setEnabled('true'), false);
  const pending = usage.setEnabled(true);
  usage.mark('export');
  assert.equal(await usage.setEnabled(true), false);
  assert.equal(log.length,2);
  allow();
  assert.equal(await pending, true);
  assert.equal(usage.enabled, true);
  for (const value of ['start', 'image.tiff', null, {}, ...Array(50).fill('develop')]) usage.mark(value);
  const off = usage.setEnabled(false);
  usage.mark('export');
  allow();
  assert.equal(await off, true);
  usage.mark('export');
  assert.deepEqual(log.slice(1), [
    ['set_desktop_usage', { enabled: true }],
    ['desktop_usage_milestone', { milestone: 'develop' }],
    ['set_desktop_usage', { enabled: false }],
  ]);
  const again = usage.setEnabled(true);
  allow();
  await again;
  usage.mark('develop');
  broken = true;
  assert.equal(await usage.setEnabled(false), false);
  assert.equal(usage.uncertain, true);
  usage.mark('export');
  assert.equal(await usage.setEnabled(true), false);
  assert.equal(log.length,6);
  broken = false;
  const retry = usage.setEnabled(false);
  allow();
  assert.equal(await retry, true);
  assert.equal(usage.uncertain, false);
  assert.equal(usage.enabled, false);
}

for (const invalid of [null, {}, { enabled: true, preview: false }, { enabled:false, preview:true }]) {
  const marks = [];
  const usage = await openDesktopUsage({platform, invoke(cmd, args) {
    if (cmd === 'desktop_usage_status') return { enabled: true, preview: false };
    if (cmd === 'set_desktop_usage') return invalid;
    marks.push(args);
  }});
  usage.mark('export');
  usage.mark('export');
  assert.equal(await usage.setEnabled(false), false);
  assert.equal(usage.uncertain, true);
  usage.mark('develop');
  assert.deepEqual(marks, [{milestone:'export'}]);
}
console.log('Desktop usage: native-only, explicit opt-in, failed/retried preferences and at-most-once milestones passed');
