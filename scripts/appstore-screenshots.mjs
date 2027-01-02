// The Mac App Store's pictures, taken from the running app with a roll of film open in it.
//
//   node scripts/appstore-screenshots.mjs [folder]     default: output/appstore/en-US
//
// Look at them before you copy them to fastlane/screenshots/en-US/: a release sends that folder
// to the store. The photographs are the CC0 ones of scripts/print-model/demo_roll.py.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openStudio, root, run, settled } from './studio-pictures.mjs';

const folder = resolve(process.argv[2] || join(root, 'output/appstore/en-US'));
mkdirSync(folder, { recursive: true });
const studio = await openStudio();
const page = await studio.start({ width: 1440, height: 900 });
async function take(name) {
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(folder, name) });
  console.log(name);
}
const press = selector => page.evaluate(which => document.querySelector(which).click(), selector);

// The app does not offer its own download. And every country's store shows these pictures, so they
// do not name what copies from China mainland do without (docs/mas-release.md, "China mainland").
await page.evaluate(() => {
  document.getElementById('offlineDownloadLink').style.display = 'none';
  document.querySelector('.studio-discovery a[href$="ai-film-photo-repair.html"]').hidden = true;
});
await take('04-start.png');

await studio.openRoll(page);
await run(page, 'open_photo', { photo: 2 });
await settled(page);
await take('01-print.png');
await press('#studioToggleLightTable');
await take('02-whole-roll.png');
await press('#studioToggleLightTable');
await run(page, 'open_photo', { photo: 8 });
await settled(page);
await press('#studioTab-composition');
await page.evaluate(() => {
  document.getElementById('studioBorder').open = true;
  const set = (id, change) => { const field = document.getElementById(id); change(field); field.dispatchEvent(new Event('change', { bubbles: true })); };
  set('sprocketStyleSelect', field => { field.value = 'kodakColor|KODAK PORTRA 400'; });
  for (const id of ['sprocketTextEnabledInput', 'sprocketFrameNumberEnabledInput', 'sprocketDxEnabledInput']) set(id, field => { field.checked = true; });
  // Choosing a style shows it.
  const preview = document.getElementById('sprocketPreviewBtn');
  if (preview.getAttribute('aria-pressed') !== 'true') preview.click();
});
await settled(page);
await take('03-film-border.png');

await studio.close();
execFileSync(process.execPath, [join(root, 'scripts/check-appstore-screenshots.mjs'), folder], { stdio: 'inherit' });
process.exit(0);
