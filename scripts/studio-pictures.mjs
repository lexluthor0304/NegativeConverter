// The real app with a roll of film open in it, for the pictures of the website and of the stores.
//
// The roll is test-fixtures/roll/ (scripts/print-model/demo_roll.py says whose photographs these
// are); NC_ROLL names a folder with larger scans of it.
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchStudioBrowser } from './studio-browser.mjs';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const roll = process.env.NC_ROLL || join(root, 'negative2positive', 'test-fixtures', 'roll');

/** Nothing is being read, converted or drawn any more. */
export const settled = page => page.waitForFunction(() => document.body.classList.contains('studio-ready') && !document.body.dataset.studioBusy
  && !document.querySelector('#studioFilmstrip [aria-busy="true"]') && !document.querySelector('.loading-overlay.visible'), null, { timeout: 90000 });
/** One of the page's own tools (src/app/pageTools.js). */
export const run = (page, tool, input) => page.evaluate(([name, value]) => window.negativeConverter.run(name, value), [tool, input]);

export async function openStudio(port = Number(process.env.PORT || 5197)) {
  const origin = `http://127.0.0.1:${port}`;
  const vite = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--config', 'negative2positive/vite.config.js', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
  process.on('exit', () => vite.kill());
  for (let tries = 0; ; tries++) {
    if (vite.exitCode !== null || tries > 60) throw new Error('The dev server did not start');
    if (await fetch(origin).then(answer => answer.ok, () => false)) break;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  const browser = await launchStudioBrowser();
  return {
    browser, origin,
    /** The app as it starts, in English, at twice the pixels of `size`. */
    async start(size) {
      const page = await (await browser.newContext({ viewport: size, deviceScaleFactor: 2, colorScheme: 'light', acceptDownloads: true })).newPage();
      await page.goto(`${origin}/?lang=en`);
      await page.waitForFunction(() => window.negativeConverter);
      await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map(image => image.decode().catch(() => {}))]));
      return page;
    },
    /** Opens the roll; every frame of the strip shows its print afterwards. */
    async openRoll(page) {
      const files = readdirSync(roll).filter(name => name.endsWith('.jpg')).sort().map(name => join(roll, name));
      await page.setInputFiles('#fileInput', files);
      await settled(page);
      await page.waitForFunction(count => document.querySelectorAll('#studioFilmstrip img[src^="data:"], #studioFilmstrip img[src^="blob:"]').length >= count, files.length, { timeout: 90000 });
    },
    async close() {
      await browser.close();
      vite.kill();
    },
  };
}
