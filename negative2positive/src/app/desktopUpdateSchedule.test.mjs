import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RECHECK_INTERVAL_MS, RETRY_AFTER_FAILURE_MS, LATER_SNOOZE_MS, SCHEDULE_TICK_MS,
  parseVersion, compareVersions, shouldCheckNow, bannerDecision, serializeDismissal, parseDismissal
} from './desktopUpdateSchedule.js';

const HOUR = 60 * 60 * 1000;
const t0 = Date.UTC(2026, 10, 29, 9);

// --- Versions ----------------------------------------------------------------
assert.deepEqual(parseVersion('1.0.74'), { normalized: '1.0.74', major: 1, minor: 0, patch: 74 });
assert.equal(parseVersion('v1.0.74').normalized, '1.0.74');
assert.equal(parseVersion(' V2.3.4 ').normalized, '2.3.4');
// A pre-release or build suffix no longer turns the check off.
assert.equal(parseVersion('1.0.75-beta.1').normalized, '1.0.75');
assert.equal(parseVersion('1.0.75+42').normalized, '1.0.75');
for (const bad of ['', '1.0', '1.0.x', 'latest', '1.0.74 beta', null, undefined, 1074]) {
  assert.equal(parseVersion(bad), null, `rejects ${String(bad)}`);
}
const v = (text) => parseVersion(text);
assert.ok(compareVersions(v('1.0.74'), v('1.0.73')) > 0);
assert.ok(compareVersions(v('1.0.9'), v('1.0.10')) < 0, 'numeric, not lexical');
assert.ok(compareVersions(v('2.0.0'), v('1.99.99')) > 0);
assert.equal(compareVersions(v('v1.0.74'), v('1.0.74')), 0);

// --- When to check -------------------------------------------------------------
// Every start checks: the schedule keeps nothing between starts.
assert.equal(shouldCheckNow({ now: t0 }), true, 'the first check of a session always runs');
assert.equal(shouldCheckNow({ now: t0, inFlight: true }), false, 'one check at a time');
assert.equal(shouldCheckNow({ now: t0, installing: true }), false, 'never while installing');

// After a success: again once RECHECK_INTERVAL_MS has passed, not before.
const ok = { lastAttemptAt: t0, lastSuccessAt: t0 + 800 };
assert.equal(shouldCheckNow({ now: t0 + HOUR, ...ok }), false);
assert.equal(shouldCheckNow({ now: ok.lastSuccessAt + RECHECK_INTERVAL_MS - 1, ...ok }), false);
assert.equal(shouldCheckNow({ now: ok.lastSuccessAt + RECHECK_INTERVAL_MS, ...ok }), true);
// The window coming back after a night away checks at once.
assert.equal(shouldCheckNow({ now: t0 + 14 * HOUR, ...ok }), true);

// After a failure (offline start): retried after RETRY_AFTER_FAILURE_MS, so
// an offline start no longer silences the check for a day.
const failedFirst = { lastAttemptAt: t0, lastSuccessAt: null };
assert.equal(shouldCheckNow({ now: t0 + RETRY_AFTER_FAILURE_MS - 1, ...failedFirst }), false);
assert.equal(shouldCheckNow({ now: t0 + RETRY_AFTER_FAILURE_MS, ...failedFirst }), true);
// A failure after an old success is retried on the failure spacing too.
const failedLater = { lastAttemptAt: t0 + 7 * HOUR, lastSuccessAt: t0 };
assert.equal(shouldCheckNow({ now: t0 + 7 * HOUR + 60_000, ...failedLater }), false);
assert.equal(shouldCheckNow({ now: t0 + 7 * HOUR + RETRY_AFTER_FAILURE_MS, ...failedLater }), true);
// A failed manual check shortly after a success does not bring the next
// automatic check forward.
const failedManual = { lastAttemptAt: t0 + HOUR, lastSuccessAt: t0 };
assert.equal(shouldCheckNow({ now: t0 + 2 * HOUR, ...failedManual }), false);

// The timer ticks well inside both spacings, so neither waits much past due.
assert.ok(SCHEDULE_TICK_MS <= RETRY_AFTER_FAILURE_MS && SCHEDULE_TICK_MS < RECHECK_INTERVAL_MS);
assert.ok(RECHECK_INTERVAL_MS <= 6 * HOUR, 'a release reaches an open app within the working day');

// --- Banner --------------------------------------------------------------------
const current = v('1.0.73');
assert.equal(bannerDecision({ current, latest: v('1.0.73'), now: t0 }), 'up-to-date');
assert.equal(bannerDecision({ current, latest: v('1.0.72'), now: t0 }), 'up-to-date', 'an older manifest never offers a downgrade');
assert.equal(bannerDecision({ current, latest: v('1.0.74'), now: t0 }), 'show');
assert.equal(bannerDecision({ current, latest: v('1.0.73'), now: t0, manual: true }), 'up-to-date');

// "Later" snoozes that version for a day, across restarts.
const later = parseDismissal(serializeDismissal('1.0.74', t0));
assert.deepEqual(later, { version: '1.0.74', at: t0 });
assert.equal(bannerDecision({ current, latest: v('1.0.74'), dismissal: later, now: t0 + HOUR }), 'snoozed');
assert.equal(bannerDecision({ current, latest: v('1.0.74'), dismissal: later, now: t0 + LATER_SNOOZE_MS - 1 }), 'snoozed');
assert.equal(bannerDecision({ current, latest: v('1.0.74'), dismissal: later, now: t0 + LATER_SNOOZE_MS }), 'show', 'reminds again after a day');
// A newer release than the snoozed one shows at once.
assert.equal(bannerDecision({ current, latest: v('1.0.75'), dismissal: later, now: t0 + HOUR }), 'show');
// The menu's check always shows what it finds.
assert.equal(bannerDecision({ current, latest: v('1.0.74'), dismissal: later, now: t0 + HOUR, manual: true }), 'show');
// A snooze from an older install does not hide an update after it.
assert.equal(bannerDecision({ current: v('1.0.74'), latest: v('1.0.74'), dismissal: later, now: t0 + HOUR }), 'up-to-date');

// Stored dismissals that cannot be read are ignored, not trusted.
for (const raw of [null, '', 'nope', '{}', '{"version":"1.0.74"}', '{"version":"x","at":1}', '{"version":"1.0.74","at":-5}', '1.0.74']) {
  assert.equal(parseDismissal(raw), null, `ignores ${raw}`);
}
assert.equal(parseDismissal(serializeDismissal('v1.0.74', t0)).version, '1.0.74');

// --- Controller wiring ---------------------------------------------------------
// The checks and the menu entry exist only where the shell reports the
// updater capability (never the App Store or iOS builds, never by user agent).
const appDir = dirname(fileURLToPath(import.meta.url));
const mainJs = readFileSync(join(appDir, 'desktopUpdates.js'), 'utf8');
assert.match(readFileSync(join(appDir, 'main.js'), 'utf8'), /\bstartDesktopUpdates\(\);/);
const studioJs = readFileSync(join(appDir, 'studioWorkspace.js'), 'utf8');
assert.match(mainJs, /if \(hasPlatformCapability\('updater'\)\) initDesktopUpdateCheck\(\);/);
assert.match(mainJs, /function mountDesktopUpdateMenuEntry\(\) \{\n\s+const entry = document\.getElementById\('studioMenuCheckUpdate'\);\n\s+if \(!entry \|\| !hasPlatformCapability\('updater'\)\) return;/);
assert.match(studioJs, /<button id="studioMenuCheckUpdate" type="button" data-i18n="desktopUpdateCheckMenu" hidden><\/button>/, 'the menu entry starts hidden');
assert.doesNotMatch(mainJs, /nc_desktop_update_last_check_ts/, 'no day-long throttle is stored between starts');

console.log('desktopUpdateSchedule: versions, check schedule, Later snooze and capability gating verified');
