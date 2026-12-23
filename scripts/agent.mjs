import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID, createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { link, mkdir, mkdtemp, open, rm } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { loadJson, prepare, readEdits, targets, fingerprint } from './agent-integrity.mjs';
import { help, plan } from './agent-plan.mjs';
import { CROSS_ORIGIN_ISOLATION_HEADERS } from './cross-origin-isolation.mjs';

const root = resolve(import.meta.dirname, '..');
const origin = 'http://127.0.0.1';
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log(help);
  process.exit(0);
}

// Everything asked for is on disk before the browser goes. Chrome can be slow to leave, and now
// and then it never does: nobody waits for that.
const LEAVING_MS = 5000;
async function leave(browser) {
  let timer;
  const late = new Promise((resolve) => (timer = setTimeout(resolve, LEAVING_MS)));
  await Promise.race([browser.close().catch(() => {}), late]);
  clearTimeout(timer);
}

async function studio(dist) {
  const { chromium } = await import('playwright-core');
  const executablePath =
    process.env.CHROME_BIN ||
    [
      join(root, 'browser', process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'),
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      ...[process.env.ProgramFiles, process.env.LOCALAPPDATA]
        .filter(Boolean)
        .map((dir) => join(dir, 'Google/Chrome/Application/chrome.exe')),
      chromium.executablePath()
    ].find(existsSync);
  if (!executablePath) throw new Error('Set CHROME_BIN to a Chrome or Chromium executable');
  // Every run builds into a folder of its own, so several may build at the same time.
  if (!existsSync(join(dist, 'index.html')))
    await promisify(execFile)(
      process.execPath,
      [
        'node_modules/vite/bin/vite.js',
        'build',
        '--config',
        'negative2positive/vite.config.js',
        '--mode',
        'agent',
        '--outDir',
        dist,
        '--emptyOutDir',
        '--bypass-lock'
      ],
      { cwd: root }
    );
  const browser = await chromium.launch({ executablePath, headless: true, chromiumSandbox: true });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', offline: true });
    // Fulfil only bundled static assets. No listener, no access to browser
    // profiles, no external fallback for models, analytics or app updates.
    await context.route('**/*', async (route) => {
      try {
        const url = new URL(route.request().url());
        const path = resolve(dist, '.' + decodeURIComponent(url.pathname));
        if (url.origin === origin && path.startsWith(dist + sep) && existsSync(path)) {
          return await route.fulfill({ path, headers: CROSS_ORIGIN_ISOLATION_HEADERS });
        }
      } catch {
        /* block malformed requests too */
      }
      await route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => console.error(error.message));
    await page.goto(origin + '/index.html?lang=en', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#ncAgentInput', { state: 'attached' });
    return { browser, page };
  } catch (error) {
    await leave(browser);
    throw error;
  }
}

// Publish only a complete file. Linking fails if another writer won the race.
async function publish(path, write) {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  if (realpathSync(dir) !== dir) throw Error('Output folder redirects: ' + dir);
  const tmp = join(dir, '.nc-' + randomUUID());
  const handle = await open(tmp, 'wx', 0o600);
  try {
    try {
      await write(handle);
    } finally {
      await handle.close();
    }
    await link(tmp, path);
  } finally {
    await rm(tmp, { force: true });
  }
}
async function download(page, path, bytes, extra) {
  const hash = createHash('sha256');
  await publish(path, async (handle) => {
    for (let offset = 0; offset < bytes; ) {
      const chunk = await page.evaluate((data) => window.ncAgent.chunk(data), { offset, extra });
      const data = Buffer.from(chunk, 'base64');
      if (!data.length || offset + data.length > bytes) throw Error('Incomplete output');
      await handle.writeFile(data);
      hash.update(data);
      offset += data.length;
    }
  });
  return hash.digest('hex');
}

function filterReview(report) {
  if (!report.options.reviewFrom) return;
  const previous = loadJson(report.options.reviewFrom);
  if (!Array.isArray(previous?.files) || previous.output === report.output)
    throw Error('Use a previous manifest and a new output directory');
  const key = (file) => JSON.stringify([file.input, file.cell]);
  const flagged = previous.files.filter((f) => f.status === 'failed' || f.review?.length);
  const wanted = new Set(flagged.map(key));
  // A scan that was printed whole is all of its pictures once it is split.
  const whole = new Set(flagged.filter((f) => !f.cell).map((f) => f.input));
  const again = (file) => wanted.has(key(file)) || whole.has(file.input);
  if (flagged.length && !report.files.some(again))
    throw Error('No flagged source matched. Check inputs and --split.');
  for (const file of report.files) if (!again(file)) file.status = 'excluded';
}

async function run(report, dist, prefix, station, edits) {
  const opts = report.options;
  const { browser, page } = await studio(dist);
  try {
    const parents = report.files;
    const folders = parents.map((file) => dirname(file.input));
    await page.locator('#ncAgentInput').setInputFiles(parents.map((file) => file.input));
    const layout = await page.evaluate((data) => window.ncAgent.start(data), { options: opts, folders, station });
    if (opts.split) {
      report.files = layout.map(({ sourceIndex, cell }) => {
        const { input, output } = parents[sourceIndex];
        return {
          input,
          cell,
          output: cell
            ? output.replace(/\.positive\./g, (m, i) => (i === output.lastIndexOf(m) ? '.cell-' + cell + m : m))
            : output
        };
      });
      await prepare(report, station, edits);
    }
    const files = report.files;
    async function each(step, title, wanted) {
      for (const [index, file] of files.entries()) {
        if (file.measurementError || !wanted(file)) continue;
        console.error(title, index + 1, '/', files.length);
        try {
          await page.evaluate(([name, i]) => window.ncAgent[name](i), [step, index]);
        } catch (error) {
          if (page.isClosed()) throw error;
          file.measurementError = error.message;
        }
      }
    }
    if (opts.roll) {
      // A folder is one roll, read whole even when some of it was exported before.
      const folder = (file) => dirname(file.input);
      const due = new Map();
      for (const file of files) {
        const roll = due.get(folder(file)) || { photos: 0, open: false };
        due.set(folder(file), { photos: roll.photos + 1, open: roll.open || file.status === 'planned' });
      }
      await each('read', 'Reading', (file) => due.get(folder(file)).open && due.get(folder(file)).photos >= 3);
      await page.evaluate(() => window.ncAgent.settle());
    }
    if (opts.matchRoll || opts.inspect) {
      await each('measure', 'Measuring', () => true);
      await page.evaluate(() => window.ncAgent.match());
    }
    if (files.some((file) => file.measurementError)) await prepare(report, station, edits);
    filterReview(report);
    const done = [];
    async function saveSheet(n) {
      const bytes = await page.evaluate(() => window.ncAgent.sheet());
      if (!bytes) return;
      const path = prefix + '-sheet-' + n + '.jpg';
      await download(page, path, bytes);
      (report.sheets ??= []).push(path);
    }
    for (const [index, file] of files.entries()) {
      if (opts.contact && index && index % 36 === 0) await saveSheet(index / 36);
      if (file.status !== 'planned') continue;
      console.error('Rendering', index + 1, '/', files.length);
      try {
        let result;
        for (let attempt = 0; attempt <= opts.retries; attempt++) {
          file.attempts = attempt + 1;
          try {
            result = await page.evaluate((data) => window.ncAgent.render(data), { index, adjustments: file.edits });
            break;
          } catch (error) {
            if (page.isClosed() || attempt === opts.retries) throw error;
          }
        }
        if ((await fingerprint(file.input)) !== file.inputHash) throw Error('Source changed during conversion');
        const paths = targets(file, opts);
        const hashes = {};
        for (const [kind, path] of Object.entries(paths)) {
          const bytes = kind === 'main' ? result.bytes : result.extras[kind];
          if (!bytes) throw Error('No ' + kind + ' produced');
          hashes[kind] = await download(page, path, bytes, kind === 'main' ? null : kind);
        }
        Object.assign(file, result, { status: 'exported', artifacts: paths, hashes });

        file.review = [...new Set([...file.review, ...(file.check?.warnings || [])])];
        if (file.measurementError) file.review.push('unmeasured');
        if (opts.matchRoll && !file.matched) file.review.push('reviewUnmatched');
        if (file.pictures) file.review.push('severalPictures');
        // A stopped job may have no manifest. Each completed frame must
        // already be independently verifiable before starting the next.
        const { receipt, key, review, check } = file;
        await publish(receipt, (handle) =>
          handle.writeFile(JSON.stringify({ key, hashes, review, check, manifest: prefix + '.json' }))
        );
        done.push(index);
      } catch (error) {
        file.status = 'failed';
        file.error = error.message;
        if (page.isClosed()) throw error;
      }
    }
    if (done.length) {
      if (opts.contact) await saveSheet(Math.ceil(files.length / 36));
      const { project, reviews } = await page.evaluate((indices) => window.ncAgent.finish(indices), done);
      done.forEach((index, i) => (files[index].review = [...new Set([...files[index].review, ...reviews[i]])]));
      report.project = prefix + '.ncroll.json';
      await publish(report.project, (handle) => handle.writeFile(project));
    }
  } finally {
    await leave(browser);
  }
}

let report;
try {
  report = plan(args);
  // This revision is part of every resume receipt. Bump it when a change
  // to the renderer can alter pixels for an otherwise identical recipe.
  report.engine = 'nc-station-4';
  const station = loadJson(report.options.profile),
    edits = readEdits(report.options.edits);
  if (station && (station.kind !== 'nc-station-1' || !!station.look === !!station.map))
    throw Error('Invalid station profile');
  if (station?.map && report.options.split) throw Error('Calibrate full scans before splitting');
  if (!report.options.split) {
    await prepare(report, station, edits);
    filterReview(report);
  }
  if (!report.dryRun && report.files.some((file) => file.status === 'planned')) {
    const prefix = join(report.output, 'batch-' + randomUUID());
    const bundled = join(root, 'agent-dist');
    const packed = existsSync(join(bundled, 'index.html'));
    const dist = packed ? bundled : await mkdtemp(join(tmpdir(), 'nc-agent-'));
    try {
      await run(report, dist, prefix, station, edits);
    } catch (error) {
      report.error = error.message;
    } finally {
      if (!packed) await rm(dist, { recursive: true, force: true });
    }
    report.manifest = prefix + '.json';
    await publish(report.manifest, (handle) => handle.writeFile(JSON.stringify(report, null, 2)));
  }
  if (report.error || report.files.some((file) => file.status === 'failed')) process.exitCode = 1;
} catch (error) {
  process.exitCode = report ? 1 : 2;
  report = { ...report, error: error.message };
}
// The report is complete: a browser that is still leaving does not hold it back.
process.stdout.write(JSON.stringify(report, null, 2) + '\n', () => process.exit());
