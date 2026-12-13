import { spawn, execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const root = resolve(import.meta.dirname, '..');
const source = mkdtempSync(join(tmpdir(), 'nc-resume-'));
const output = join(source, 'prints');
const command = process.argv[2] ? resolve(process.argv[2]) : process.execPath;
const args = [
  ...(process.argv[2] ? [] : [join(root, 'scripts/agent.mjs')]),
  '--input',
  source,
  '--output',
  output,
  '--format',
  'jpeg',
  '--crop',
  'off',
  '--contact'
];
const run = () =>
  JSON.parse(execFileSync(command, args, { encoding: 'utf8', timeout: 240000, stdio: ['ignore', 'pipe', 'pipe'] }));
try {
  for (let i = 1; i <= 38; i++)
    copyFileSync(join(root, 'negative2positive/test-fixtures/negative-gradient-16.png'), join(source, i + '.png'));
  const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: 120000 });
  let log = '';
  child.stderr.on('data', (data) => {
    log += data.toString();
    if (log.includes('Rendering 2 / 38')) child.kill('SIGTERM');
  });
  const exit = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  // Playwright may handle SIGTERM, close the page and exit with a failure code.
  assert.ok(
    log.includes('Rendering 2 / 38') && (exit.signal === 'SIGTERM' || exit.code === 1),
    JSON.stringify(exit) + log.slice(-240)
  );
  assert.ok(existsSync(join(output, '1.png.positive.jpg.nc.json')));
  const resumed = run();
  assert.ok(resumed.files[0].verified);
  assert.equal(resumed.files.filter((file) => file.status === 'exported').length, 37);
  assert.equal(resumed.sheets.length, 2);
  assert.ok(resumed.sheets.every((path) => readFileSync(path).readUInt16BE() === 0xffd8));
  const again = run();
  assert.ok(again.files.every((file) => file.verified));
  assert.ok(!again.manifest);
  console.log('Interrupted after one receipt, resumed 37 frames, two contact sheets, 38 verified skips');
} finally {
  rmSync(source, { recursive: true, force: true });
}
