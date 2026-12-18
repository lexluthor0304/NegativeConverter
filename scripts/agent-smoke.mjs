// Exercise the real offline browser, the Studio project reader and a restart.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, copyFileSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { parseRollProject } from '../negative2positive/src/app/rollProject.js';
import { prepare } from './agent-integrity.mjs';

const root = resolve(import.meta.dirname, '..');
const source = mkdtempSync(join(tmpdir(), 'agent-smoke-'));
const output = join(source, 'output');
function run(...extra) {
  const command = spawnSync(process.execPath, ['scripts/agent.mjs', '--input', source, '--output', output,
    '--film', 'color', '--match-roll', '--format', 'jpeg', '--recursive', ...extra], { cwd: root, encoding: 'utf8', timeout: 180000 });
  assert.ifError(command.error);
  const report = JSON.parse(command.stdout);
  assert.ok(!report.error, report.error);
  return { code: command.status, ...report };
}
try {
  for (let i = 1; i <= 3; i++) copyFileSync(join(root, 'negative2positive/test-fixtures/store-negative.jpg'), join(source, i + '.jpg'));
  writeFileSync(join(source,'0.jpg'), 'bad input');
  assert.equal(run('--dry-run').files.length, 4);
  assert.ok(!existsSync(output));
  const first = run();
  assert.equal(first.code, 1);
  assert.equal(first.files[0].status, 'failed');
  assert.ok(!existsSync(first.files[0].output));
  assert.equal(parseRollProject(readFileSync(first.project, 'utf8')).files.length, 3);
  for (const photo of first.files.slice(1)) {
    assert.equal(photo.status, 'exported');
    assert.equal(photo.matched, true);
    assert.ok(Array.isArray(photo.review));
    const jpeg = readFileSync(photo.output);
    assert.equal(jpeg.length, photo.bytes);
    assert.equal(jpeg.readUInt16BE(), 0xffd8);
  }
  rmSync(join(source,'0.jpg'));
  const again = run();
  assert.equal(again.code, 0);
  assert.deepEqual(again.files.map(file => file.status), ['skipped','skipped','skipped']);
  // A previous engine's otherwise valid receipts must never skip a new
  // render or cause an existing output to be replaced on resume.
  const legacy = structuredClone(again);
  legacy.engine = 'nc-station-2';
  await prepare(legacy, null, {});
  for (const file of legacy.files) {
    assert.equal(file.status, 'failed');
    assert.match(file.error, /engine or settings changed/);
  }
  const photo = again.files[0], receipt = JSON.parse(readFileSync(photo.receipt, 'utf8'));
  const original = readFileSync(photo.output);
  writeFileSync(photo.receipt, JSON.stringify({ ...receipt, key: legacy.files[0].key }));
  const stale = run();
  assert.equal(stale.code, 1);
  assert.deepEqual(stale.files.map(file => file.status), ['failed', 'skipped', 'skipped']);
  assert.match(stale.files[0].error, /engine or settings changed/);
  assert.deepEqual(readFileSync(photo.output), original);
  console.log('Agent plan, partial failure, roll, JPEG, Studio project, restart and previous-engine rejection passed');
} finally { rmSync(source, { recursive: true, force: true }); }
