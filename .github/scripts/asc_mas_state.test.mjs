import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decideStorePublish, nextBuildNumber, previousStoreVersion, storeVersionsTable } from './asc_mas_state.mjs';

const live43 = { versionString: '1.0.43', state: 'REPLACED_WITH_NEW_VERSION' };
const live44 = { versionString: '1.0.44', state: 'READY_FOR_DISTRIBUTION' };

// The previous version is live: deliver creates the new one.
assert.deepEqual(decideStorePublish([live44, live43], '1.0.45'),
  { decision: 'publish', reason: 'no macOS version is in flight; deliver creates 1.0.45' });
assert.equal(decideStorePublish([], '1.0.45').decision, 'publish');

// The previous version is with Apple: defer (the 2026-10-09 / 2026-10-27 failure).
for (const state of ['WAITING_FOR_REVIEW', 'IN_REVIEW', 'PENDING_APPLE_RELEASE', 'PENDING_DEVELOPER_RELEASE', 'PROCESSING_FOR_DISTRIBUTION', 'READY_FOR_REVIEW']) {
  const result = decideStorePublish([{ versionString: '1.0.44', state }, live43], '1.0.45');
  assert.equal(result.decision, 'blocked', state);
  assert.match(result.reason, /^1\.0\.44 is /);
}

// The iOS lane asks the same question about the IOS platform.
assert.equal(decideStorePublish([{ versionString: '1.0.0', state: 'WAITING_FOR_REVIEW' }], '1.0.1', 'iOS').reason,
  '1.0.0 is WAITING_FOR_REVIEW; App Store Connect allows one iOS version in flight');
assert.equal(decideStorePublish([{ versionString: '1.0.0', state: 'READY_FOR_DISTRIBUTION' }], '1.0.1', 'iOS').reason,
  'no iOS version is in flight; deliver creates 1.0.1');

// The release itself is already there: nothing to do, whatever its stage.
assert.equal(decideStorePublish([{ versionString: '1.0.45', state: 'IN_REVIEW' }, live44], '1.0.45').decision, 'done');
assert.equal(decideStorePublish([{ versionString: '1.0.45', state: 'READY_FOR_DISTRIBUTION' }], '1.0.45').decision, 'done');

// Editable versions are deliver's business: it renames or re-submits them.
assert.equal(decideStorePublish([{ versionString: '1.0.45', state: 'DEVELOPER_REJECTED' }, live44], '1.0.45').decision, 'publish');
assert.equal(decideStorePublish([{ versionString: '1.0.45', state: 'METADATA_REJECTED' }], '1.0.45').decision, 'publish');
assert.equal(decideStorePublish([{ versionString: '1.0.44', state: 'PREPARE_FOR_SUBMISSION' }, live43], '1.0.45').decision, 'publish');

// Withdrawn by hand or refused by Apple: a run that nobody started does not
// send the same version again. A person does, and a newer release replaces it.
const scheduled = { unattended: true, uploaded: true };
for (const state of ['DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY']) {
  const versions = [{ versionString: '2.0.1', state }, live44];
  const held = decideStorePublish(versions, '2.0.1', 'macOS', scheduled);
  assert.equal(held.decision, 'held', state);
  assert.ok(held.reason.startsWith(`2.0.1 is ${state} (`) && !held.reason.includes('\n'), held.reason);
  assert.equal(decideStorePublish(versions, '2.0.1', 'macOS', { uploaded: true }).decision, 'publish', state);
  assert.equal(decideStorePublish(versions, '2.0.2', 'macOS', scheduled).decision, 'publish', state);
}
// A submission that failed on the way is tried again.
assert.equal(decideStorePublish([{ versionString: '2.0.1', state: 'PREPARE_FOR_SUBMISSION' }, live44], '2.0.1', 'macOS', scheduled).decision, 'publish');

// Build numbers: above every upload of the version, none → formula only.
assert.equal(nextBuildNumber([]), null);
assert.equal(nextBuildNumber(['100004500', '100004501']), 100004502);
assert.equal(nextBuildNumber(['100004500', 'n/a']), 100004501);

assert.equal(storeVersionsTable([{ ...live44, created: '2026-10-25T00:00:00Z' }]),
  '| Version | State | Created |\n| --- | --- | --- |\n| 1.0.44 | READY_FOR_DISTRIBUTION | 2026-10-25T00:00:00Z |\n');

// The version Mac App Store customers have: What's New lists the changes since
// it. 1.0.53 waited behind 1.0.49's review, so its notes start at 1.0.49, not
// at the 1.0.52 tag (2026-11-02: they named #335 only).
const live49 = { versionString: '1.0.49', state: 'READY_FOR_DISTRIBUTION' };
assert.equal(previousStoreVersion([live49, { versionString: '1.0.48', state: 'READY_FOR_DISTRIBUTION' }], '1.0.53'), '1.0.49');
assert.equal(previousStoreVersion([{ versionString: '1.0.53', state: 'WAITING_FOR_REVIEW' }, live49], '1.0.54'), '1.0.53');
assert.equal(previousStoreVersion([{ versionString: '1.0.53', state: 'DEVELOPER_REJECTED' }, live49], '1.0.54'), '1.0.49');
assert.equal(previousStoreVersion([{ versionString: '1.0.54', state: 'PREPARE_FOR_SUBMISSION' }, live49], '1.0.54'), '1.0.49');
assert.equal(previousStoreVersion([{ versionString: '1.0.54', state: 'REJECTED' }, { versionString: '1.0.53', state: 'METADATA_REJECTED' }, live49], '1.0.54'), '1.0.49');
assert.equal(previousStoreVersion([], '1.0.54'), null);

// The script and the catch-up's "Decide" step as they run on GitHub, with App
// Store Connect's answers stubbed: what an event does with version 2.0.1.
const here = dirname(fileURLToPath(import.meta.url));
const step = readFileSync(join(here, '../workflows/mas-catchup.yml'), 'utf8').match(/- name: Decide\n[\s\S]*?run: \|\n([\s\S]*?)\n\n/)[1];
const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const appStoreConnect = `data:text/javascript,${encodeURIComponent(`
  const answers = JSON.parse(process.env.ANSWERS);
  globalThis.fetch = async (url) => {
    const { pathname } = new URL(url);
    const data = pathname === '/v1/apps' ? [{ bundleId: 'com.example.app' }] : pathname === '/v1/builds' ? answers.builds : answers.versions;
    return new Response(JSON.stringify({ data: data.map((attributes) => ({ id: '1', attributes })) }));
  };`)}`;
const scratch = mkdtempSync(join(tmpdir(), 'nc-catch-up-'));
const output = join(scratch, 'output');
const run = (command, args, env) => {
  writeFileSync(output, '');
  const result = spawnSync(command, args, { env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, ...env }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return { said: result.stdout.trim(), ...Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map((line) => line.split(/=(.*)/s, 2))) };
};
const catchUp = (event, versionString, appVersionState, builds = [{ version: '200000100' }]) => {
  const { decision, reason } = run(process.execPath, ['--import', appStoreConnect, join(here, 'asc_mas_state.mjs'), '--bundle-id', 'com.example.app', '--version', '2.0.1'], {
    GITHUB_EVENT_NAME: event, ASC_API_KEY_ID: 'key', ASC_API_ISSUER_ID: 'issuer', ASC_API_KEY_P8: Buffer.from(key).toString('base64'),
    ANSWERS: JSON.stringify({ versions: [{ versionString, appVersionState, createdDate: '2026-12-23T00:00:00Z' }], builds }),
  });
  const { publish, said } = run('bash', ['-c', step], { DECISION: decision, REASON: reason, VERSION: '2.0.1', EVENT: event });
  return `${decision} ${publish} ${said.startsWith('::notice::') ? 'notice' : 'log'}`;
};
try {
  assert.equal(catchUp('schedule', '2.0.1', 'DEVELOPER_REJECTED'), 'held false notice');
  assert.equal(catchUp('schedule', '2.0.1', 'REJECTED'), 'held false notice');
  assert.equal(catchUp('pull_request', '2.0.1', 'REJECTED'), 'held false notice');
  assert.equal(catchUp('workflow_dispatch', '2.0.1', 'REJECTED'), 'publish true log');
  // No build of 2.0.1 yet: the record was 2.0.0's until deliver renamed it.
  assert.equal(catchUp('schedule', '2.0.1', 'DEVELOPER_REJECTED', []), 'publish true log');
  assert.equal(catchUp('schedule', '2.0.0', 'DEVELOPER_REJECTED', []), 'publish true log');
  assert.equal(catchUp('schedule', '2.0.0', 'IN_REVIEW', []), 'blocked false notice');
  assert.equal(catchUp('schedule', '2.0.1', 'WAITING_FOR_REVIEW'), 'done false log');
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

console.log('asc_mas_state: ok');
