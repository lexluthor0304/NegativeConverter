import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync, existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { plan } from '../../../scripts/agent-plan.mjs';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'nc-plan-')));
try {
  const output = join(root, 'results');
  const args = ['--input', root, '--output', output];
  mkdirSync(join(root, 'second'));
  for (const name of ['10.NEF','2.NEF','notes.txt','second/2.NEF','.hidden.png']) writeFileSync(join(root, name), '');
  const preview = plan([...args, '--dry-run', '--recursive']);
  assert.equal(existsSync(output), false);
  assert.deepEqual(preview.files.map(file => file.input), ['2.NEF','10.NEF','second/2.NEF'].map(name => join(root, name)));
  assert.equal(preview.files[2].output, join(output,'second','2.NEF.positive.tiff'));
  assert.equal(plan([...args, '--limit', '1']).files.length, 1);
  mkdirSync(output);
  writeFileSync(preview.files[0].output, 'existing');
  assert.deepEqual(plan([...args, '--recursive']).files.map(file => file.status), ['skipped','planned','planned']);
  assert.throws(() => plan(['--input', root, '--output', root]));
  assert.throws(() => plan([...args, '--format', 'jpeg', '--depth', '16']));
  assert.throws(() => plan([...args, '--strength', '101', '--match-roll']));
  assert.throws(() => plan([...args, '--input', join(root,'second')]), /collision/);
  if (process.platform !== 'win32') {
    symlinkSync(root, join(output, 'second'));
    assert.throws(() => plan([...args, '--recursive']), /redirects/);
  }
} finally { rmSync(root, { recursive: true, force: true }); }
