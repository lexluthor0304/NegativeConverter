// Keep the regular Vercel and desktop outputs untouched.
import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { MAX_ASSET_BYTES, splitAssetType } from './large-assets.js';
import { guidePaths } from './guide-ads.js';

const site = resolve('build/site');
execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config',
  'negative2positive/vite.config.js', '--outDir', site, '--emptyOutDir'], {
  cwd: '..', stdio: 'inherit', env: { ...process.env, VITE_NC_CLOUDFLARE: '1' },
});

// Browser-only modules, excluded from desktop builds.
for (const name of ['guide-display.js', 'studio-display.js', 'display-unit.js']) {
  copyFileSync(new URL('./' + name, import.meta.url), site + '/' + name);
}
for (const path of guidePaths) {
  const html = readFileSync(site + path, 'utf8');
  if (html.match(/<footer\b/g)?.length !== 1 || !/<main\b/.test(html)) {
    throw new Error('Unexpected guide structure: ' + path);
  }
}

const rules = JSON.parse(readFileSync('../vercel.json')).headers;
writeFileSync(site + '/_headers', rules.map(({ source, headers }) =>
  source.replace('(.*)', '*') + '\n' + headers.map(({ key, value }) =>
    '  ' + key + ': ' + value).join('\n')).join('\n') + '\n');

// Retain each immutable URL, including the IndexedDB key for MI-GAN.
for (const name of readdirSync(site, { recursive: true })) {
  const path = resolve(site, name);
  const { size } = statSync(path);
  if (size <= MAX_ASSET_BYTES) continue;
  if (!splitAssetType('/' + name.split(sep).join('/')) || size > 2 * MAX_ASSET_BYTES) {
    throw new Error('Oversized Cloudflare asset: ' + name);
  }
  const data = readFileSync(path);
  const half = Math.ceil(size / 2);
  writeFileSync(path + '.0', data.subarray(0, half));
  writeFileSync(path + '.1', data.subarray(half));
  unlinkSync(path);
}

// Only the Cloudflare output carries this snippet. Cover every entry point,
// including pages added to the sitemap in a later build.
const analytics = readFileSync(new URL('./analytics.html', import.meta.url), 'utf8');
for (const page of readdirSync(site, { recursive: true }).filter(name => name.endsWith('.html'))) {
  const path = resolve(site, page);
  const html = readFileSync(path, 'utf8').replaceAll('Vercel Web Analytics', 'Cloudflare Web Analytics');
  if (!html.includes('</body>') || html.includes('data-cf-beacon')) {
    throw new Error('Unexpected analytics markup: ' + page);
  }
  writeFileSync(path, html.replace('</body>', () => analytics + '</body>'));
}
