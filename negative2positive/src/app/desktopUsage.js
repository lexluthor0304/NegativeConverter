// The native process owns consent, persistence and the per-launch limit.
// Nothing about a file, a photo, an edit or a destination crosses this API.
export function canShowDesktopUsage(info, invoke) {
  return info?.shell === 'tauri' && !info.simulated && !info.fallback && !info.mobile
    && ['macos', 'linux', 'windows'].includes(info.os) && typeof invoke === 'function';
}

function validStatus(value) {
  return typeof value?.enabled === 'boolean' && typeof value.preview === 'boolean';
}

export async function openDesktopUsage({ platform, invoke }) {
  if (!canShowDesktopUsage(platform, invoke)) return null;
  let current;
  try {
    current = await invoke('desktop_usage_status');
  } catch {
    return null; // An older native host has no command.
  }
  if (!validStatus(current)) return null;
  const reported = new Set();
  let pending = false;
  let uncertain = false;
  return {
    get enabled() { return current.enabled; },
    get preview() { return current.preview; },
    get uncertain() { return uncertain; },
    async setEnabled(enabled) {
      if (pending || typeof enabled !== 'boolean' || (uncertain && enabled)) return false;
      pending = true;
      try {
        const next = await invoke('set_desktop_usage', { enabled });
        if (!validStatus(next) || next.preview !== current.preview || next.enabled !== enabled) {
          throw new Error('Preference not confirmed');
        }
        current = next;
        uncertain = false;
        return true;
      } catch {
        // Never assume consent on a failed write. The next action is always
        // an explicit opt-out so a failed revocation can be retried safely.
        uncertain = true;
        return false;
      } finally {
        pending = false;
      }
    },
    mark(milestone) {
      if (!current.enabled || pending || uncertain || reported.has(milestone)
          || (milestone !== 'develop' && milestone !== 'export')) return;
      reported.add(milestone);
      // Neither an unavailable bridge nor an offline machine affects editing.
      try { void Promise.resolve(invoke('desktop_usage_milestone', { milestone })).catch(() => {}); } catch {}
    }
  };
}
