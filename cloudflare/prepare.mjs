// Keep the regular Vercel and desktop outputs untouched.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { MAX_ASSET_BYTES, splitAssetType } from './large-assets.js';

const site = resolve('build/site');
execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config',
  'negative2positive/vite.config.js', '--outDir', site, '--emptyOutDir'], {
  cwd: '..', stdio: 'inherit', env: { ...process.env, VITE_NC_CLOUDFLARE: '1' },
});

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

// The production zone injects Cloudflare Web Analytics. Keep the original
// wording for Vercel builds and the desktop site.
for (const page of ['privacy.html', 'about.html', 'zh/index.html', 'ja/index.html']) {
  const path = resolve(site, page);
  const html = readFileSync(path, 'utf8');
  writeFileSync(path, html.replaceAll('Vercel Web Analytics', 'Cloudflare Web Analytics'));
}
