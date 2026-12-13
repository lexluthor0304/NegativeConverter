import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { link, mkdir, mkdtemp, open, rm } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { help, plan } from './agent-plan.mjs';
import { CROSS_ORIGIN_ISOLATION_HEADERS } from './cross-origin-isolation.mjs';

const root = resolve(import.meta.dirname, '..');
const origin = 'http://127.0.0.1';
const args = process.argv.slice(2);
if (args.includes('--help')) { console.log(help); process.exit(0); }

async function studio(dist) {
  const { chromium } = await import('playwright-core');
  const executablePath = process.env.CHROME_BIN || [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    ...[process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean).map(dir => join(dir, 'Google/Chrome/Application/chrome.exe')),
    chromium.executablePath()
  ].find(existsSync);
  if (!executablePath) throw new Error('Set CHROME_BIN to a Chrome or Chromium executable');
  await promisify(execFile)(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config',
    'negative2positive/vite.config.js', '--mode', 'agent', '--outDir', dist, '--emptyOutDir'], { cwd: root });
  const browser = await chromium.launch({ executablePath, headless: true, chromiumSandbox: true });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', offline: true });
    // Fulfil only bundled static assets. No listener, no access to browser
    // profiles, no external fallback for models, analytics or app updates.
    await context.route('**/*', async route => {
      try {
        const url = new URL(route.request().url());
        const path = resolve(dist, '.' + decodeURIComponent(url.pathname));
        if (url.origin === origin && path.startsWith(dist + sep) && existsSync(path)) {
          return await route.fulfill({ path, headers: CROSS_ORIGIN_ISOLATION_HEADERS });
        }
      } catch { /* block malformed requests too */ }
      await route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => console.error(error.message));
    await page.goto(origin + '/index.html?lang=en', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#ncAgentInput', { state: 'attached' });
    return { browser, page };
  } catch (error) { await browser.close(); throw error; }
}

// Publish only a complete file. Linking fails if another writer won the race.
async function publish(path, write) {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, '.nc-' + randomUUID());
  const handle = await open(tmp, 'wx', 0o600);
  try {
    try { await write(handle); } finally { await handle.close(); }
    await link(tmp, path);
  } finally { await rm(tmp, { force: true }); }
}
async function run(report, jobs, dist, prefix) {
  const { browser, page } = await studio(dist);
  // A resumed roll uses the same peers as its first pass, even when the
  // output for one of those peers already exists.
  const sources = report.options.matchRoll ? report.files : jobs;
  try {
    const ids = new Map();
    const folders = sources.map(({ input }) => {
      const dir = dirname(input);
      if (!ids.has(dir)) ids.set(dir, randomUUID());
      return ids.get(dir);
    });
    await page.locator('#ncAgentInput').setInputFiles(sources.map(file => file.input));
    await page.evaluate(data => window.ncAgent.start(data), { options: report.options, folders });
    if (report.options.matchRoll) {
      for (const [index, file] of sources.entries()) {
        console.error('Measuring', index + 1, '/', sources.length);
        try { await page.evaluate(i => window.ncAgent.measure(i), index); }
        catch (error) { file.measurementError = error.message; }
      }
      await page.evaluate(() => window.ncAgent.match());
    }
    const done = [];
    let position = 0;
    for (const [index, file] of sources.entries()) {
      if (file.status === 'skipped') continue;
      console.error('Rendering', ++position, '/', jobs.length);
      try {
        const result = await page.evaluate(i => window.ncAgent.render(i), index);
        await publish(file.output, async handle => {
          for (let offset = 0; offset < result.bytes;) {
            const data = Buffer.from(await page.evaluate(pos => window.ncAgent.chunk(pos), offset), 'base64');
            if (!data.length || offset + data.length > result.bytes) throw new Error('Incomplete output');
            await handle.writeFile(data);
            offset += data.length;
          }
        });
        Object.assign(file, result, { status: 'exported' });
        done.push(index);
      } catch (error) {
        file.status = 'failed';
        file.error = error.message;
        if (page.isClosed()) throw error;
      }
    }
    if (done.length) {
      const { project, reviews } = await page.evaluate(indices => window.ncAgent.finish(indices), done);
      done.forEach((index, i) => {
        const file = sources[index];
        file.review = reviews[i];
        if (report.options.matchRoll && !file.matched) file.review.push('reviewUnmatched');
      });
      const path = prefix + '.ncroll.json';
      await publish(path, handle => handle.writeFile(project));
      report.project = path;
    }
  } finally { await browser.close(); }
}
let report;
try {
  report = plan(args);
  const jobs = report.files.filter(file => file.status === 'planned');
  if (!report.dryRun && jobs.length) {
    const prefix = join(report.output, 'batch-' + randomUUID());
    const dist = await mkdtemp(join(tmpdir(), 'nc-agent-'));
    try { await run(report, jobs, dist, prefix); }
    catch (error) { report.error = error.message; }
    finally { await rm(dist, { recursive: true, force: true }); }
    report.manifest = prefix + '.json';
    await publish(report.manifest, handle => handle.writeFile(JSON.stringify(report, null, 2)));
  }
  if (report.error || report.files.some(file => file.status === 'failed')) process.exitCode = 1;
} catch (error) {
  process.exitCode = report ? 1 : 2;
  report = { ...report, error: error.message };
}
console.log(JSON.stringify(report, null, 2));
