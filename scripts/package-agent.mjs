// Local distribution next to the desktop app. Bundle only the separate
// offline renderer. The ordinary web build cannot receive headless commands.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const out = resolve(process.argv[2] || 'output/NegativeConverter-Agent');
const target = (path) => join(out, path);
const run = (...args) => execFileSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
const win = process.platform === 'win32';
const binary = win ? 'node.exe' : 'node';
const mcp = 'scripts/agent-mcp';
if (!existsSync(join(root, mcp, 'node_modules/@modelcontextprotocol/sdk')))
  throw Error('Run npm ci --prefix scripts/agent-mcp');
if (!existsSync(dirname(out))) mkdirSync(dirname(out), { recursive: true });
mkdirSync(out);
const copy = (from, to = from) =>
  cpSync(resolve(root, from), target(to), { recursive: true, verbatimSymlinks: true });
run(
  'node_modules/vite/bin/vite.js',
  'build',
  '--config',
  'negative2positive/vite.config.js',
  '--mode',
  'agent',
  '--outDir',
  target('agent-dist')
);
copy(process.execPath, binary);
const license = [join(dirname(process.execPath), '..', 'LICENSE'), join(dirname(process.execPath), 'LICENSE')].find(
  existsSync
);
if (!license) throw Error('Use an official Node distribution with LICENSE');
copy(license, 'NODE-LICENSE');
for (const file of [
  'scripts/agent.mjs',
  'scripts/agent-plan.mjs',
  'scripts/agent-integrity.mjs',
  'scripts/cross-origin-isolation.mjs',
  'negative2positive/src/codecs/importFormats.js',
  'negative2positive/src/app/editWords.js',
  'node_modules/playwright-core',
  'docs/agent-batch.md',
  'docs/scan-station.md',
  'docs/page-tools.md',
  mcp
])
  copy(file);
writeFileSync(target('package.json'), '{"type":"module"}');
const cache = process.env.PLAYWRIGHT_BROWSERS_PATH;
if (!cache) throw Error('Set PLAYWRIGHT_BROWSERS_PATH to the Playwright browser cache');
const { browsers } = JSON.parse(readFileSync(join(root, 'node_modules/playwright-core/browsers.json')));
const version = browsers.find((b) => b.name === 'chromium-headless-shell').revision;
const dir = join(cache, 'chromium_headless_shell-' + version);
if (!existsSync(dir)) run('node_modules/playwright-core/cli.js', 'install', 'chromium', '--only-shell');
const sub = readdirSync(dir).find((f) => f.startsWith('chrome-headless-shell-'));
if (!sub) throw Error('Missing matching Chromium headless shell');
copy(join(dir, sub), 'browser');
for (const [name, entry] of [
  ['nc-agent', 'scripts/agent.mjs'],
  ['nc-mcp', 'scripts/agent-mcp/server.mjs']
]) {
  const script = win
    ? '@echo off\r\n"%~dp0node.exe" "%~dp0' + entry + '" %*\r\n'
    : '#!/bin/sh\nbase=$(cd "$(dirname "$0")" && pwd -P) || exit 1\nexec "$base/node" "$base/' + entry + '" "$@"\n';
  writeFileSync(target(name + (win ? '.cmd' : '')), script, { mode: 0o755 });
}
console.log(out);
