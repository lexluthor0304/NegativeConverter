// When the direct-download desktop app looks for a new version, and whether
// it shows the update banner for what it found (docs/desktop-updater.md).
// main.js does the fetching and the DOM; the decisions live here so they can
// be tested without a desktop shell.
//
// - Every start of the app checks: nothing is remembered between starts.
// - While the app stays open it checks again once the last successful check
//   is RECHECK_INTERVAL_MS old. A failed (offline) check is tried again after
//   RETRY_AFTER_FAILURE_MS, quietly.
// - "Later" on the banner snoozes that version for LATER_SNOOZE_MS, across
//   restarts too; a newer version shows at once, and the menu's "Check for
//   updates" always shows what it finds.

export const RECHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const RETRY_AFTER_FAILURE_MS = 30 * 60 * 1000;
export const LATER_SNOOZE_MS = 24 * 60 * 60 * 1000;
// How often the open app asks shouldCheckNow; the answer does the throttling.
export const SCHEDULE_TICK_MS = 15 * 60 * 1000;

// "1.2.3", "v1.2.3", and a pre-release or build suffix ("1.2.3-beta.1",
// "1.2.3+42"), compared on the three numbers only.
export function parseVersion(value) {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.+-]*)?$/i);
  if (!match) return null;
  const [major, minor, patch] = match.slice(1, 4).map(Number);
  return { normalized: `${major}.${minor}.${patch}`, major, minor, patch };
}

export function compareVersions(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

// lastAttemptAt / lastSuccessAt: times of this session's checks (null: none).
export function shouldCheckNow({ now, lastAttemptAt = null, lastSuccessAt = null, inFlight = false, installing = false }) {
  if (inFlight || installing) return false;
  if (lastAttemptAt == null) return true;
  if (lastSuccessAt != null && now - lastSuccessAt < RECHECK_INTERVAL_MS) return false;
  const lastFailed = lastSuccessAt == null || lastSuccessAt < lastAttemptAt;
  return !lastFailed || now - lastAttemptAt >= RETRY_AFTER_FAILURE_MS;
}

// 'show' | 'snoozed' | 'up-to-date'. current and latest are parseVersion
// results; dismissal is what parseDismissal read back from storage.
export function bannerDecision({ current, latest, dismissal = null, now, manual = false }) {
  if (compareVersions(latest, current) <= 0) return 'up-to-date';
  if (!manual && dismissal && dismissal.version === latest.normalized && now - dismissal.at < LATER_SNOOZE_MS) {
    return 'snoozed';
  }
  return 'show';
}

export function serializeDismissal(version, now) {
  return JSON.stringify({ version, at: now });
}

export function parseDismissal(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const value = JSON.parse(raw);
    const version = parseVersion(value?.version);
    const at = Number(value?.at);
    if (!version || !Number.isFinite(at) || at <= 0) return null;
    return { version: version.normalized, at };
  } catch {
    return null;
  }
}
