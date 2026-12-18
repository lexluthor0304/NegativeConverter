import { showToast } from '../ui/toast.js';

export function mountDisplayCacheControls({
  displayProxyStore, getLocalizedText, getInterpolatedText, displayCacheLimitBytes, safeStorageSet,
  DISPLAY_CACHE_LIMIT_KEY, appConfirm, displayProxySpill
}) {
  queueMicrotask(mountDisplayCacheUI);
  // The store's index, so a switch can tell a stored photo at once (#249).
  queueMicrotask(() => { void displayProxyStore?.load(); });

  // The photo cache (#249): the display proxies kept across restarts, its
  // size and limit, and Clear cache. Local to this device.
  const DISPLAY_CACHE_LIMITS = [0, 1, 2, 5, 10].map(gib => gib * 1024 ** 3);
  function formatCacheBytes(bytes) {
    const gib = bytes / 1024 ** 3;
    if (gib >= 1) return `${gib.toFixed(gib >= 10 ? 0 : 1)} GB`;
    return `${Math.round(bytes / 1024 ** 2)} MB`;
  }
  async function updateDisplayCacheUI() {
    const line = document.getElementById('displayCacheCount');
    if (!line) return;
    if (!displayProxyStore) {
      line.textContent = getLocalizedText('displayCacheUnavailable', 'Photo cache: not available here');
      return;
    }
    const budget = await displayProxyStore.budget().catch(() => 0);
    const size = formatCacheBytes(displayProxyStore.bytes);
    line.textContent = budget
      ? getInterpolatedText('displayCacheSize', { size, limit: formatCacheBytes(budget) }, `Photo cache: ${size} of ${formatCacheBytes(budget)}`)
      : getInterpolatedText('displayCacheOff', { size }, `Photo cache: off (${size})`);
  }
  function mountDisplayCacheUI() {
    const content = document.querySelector('#studioMenu .studio-menu-content');
    if (!content || document.getElementById('displayCacheLine')) return;
    const line = document.createElement('div'); line.id = 'displayCacheLine';
    const label = document.createElement('span'); label.id = 'displayCacheCount';
    const select = document.createElement('select'); select.id = 'displayCacheLimit';
    select.dataset.i18nAriaLabel = 'displayCacheLimit';
    select.setAttribute('aria-label', getLocalizedText('displayCacheLimit', 'Photo cache limit'));
    const limit = displayCacheLimitBytes();
    for (const bytes of new Set([...DISPLAY_CACHE_LIMITS, limit])) {
      const option = document.createElement('option');
      option.value = String(bytes);
      if (bytes) option.textContent = formatCacheBytes(bytes);
      else { option.dataset.i18n = 'displayCacheLimitOff'; option.textContent = getLocalizedText('displayCacheLimitOff', 'Off'); }
      select.append(option);
    }
    select.value = String(limit);
    select.disabled = !displayProxyStore;
    select.addEventListener('change', () => {
      safeStorageSet(DISPLAY_CACHE_LIMIT_KEY, select.value);
      void displayProxyStore?.trim().then(updateDisplayCacheUI);
    });
    const button = document.createElement('button'); button.type = 'button'; button.id = 'clearDisplayCache';
    button.dataset.i18n = 'displayCacheClear'; button.textContent = getLocalizedText('displayCacheClear', 'Clear cache');
    button.disabled = !displayProxyStore;
    button.addEventListener('click', async () => {
      if (!await appConfirm(getLocalizedText('displayCacheClearConfirm', 'Delete the photo previews kept on this device? Photos open from their originals again.'))) return;
      await displayProxyStore?.clear();
      await displayProxySpill.clear();
      updateDisplayCacheUI();
      showToast(getLocalizedText('displayCacheCleared', 'Photo cache cleared'));
    });
    line.append(label, select, button); content.append(line);
    document.getElementById('studioMenu')?.addEventListener('toggle', event => { if (event.target.open) void updateDisplayCacheUI(); });
    void updateDisplayCacheUI();
  }

  return {
    updateDisplayCacheUI
  };
}
