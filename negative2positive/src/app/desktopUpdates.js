import { showToast } from '../ui/toast.js';
import { interpolateText } from './textUtils.js';
import { parseVersion, shouldCheckNow, bannerDecision, serializeDismissal, parseDismissal, SCHEDULE_TICK_MS } from './desktopUpdateSchedule.js';

export function createDesktopUpdates({
  getLocalizedText, getLanguage, isTauriMobile, getInterpolatedText, isTauriRuntime,
  hasPlatformCapability, safeStorageGet, safeStorageSet
}) {
  // The version "Later" snoozed and when (desktopUpdateSchedule.js).
  const DESKTOP_UPDATE_DISMISSED_KEY = 'nc_desktop_update_dismissed';
  const DESKTOP_UPDATE_FETCH_TIMEOUT_MS = 5000;
  // Only the release bucket serves latest.json (the release workflows upload
  // it there, scripts/check-updater-manifest.mjs); the site has no copy.
  const DESKTOP_UPDATE_MANIFEST_URLS = [
    'https://download.neoanaloglab.com/negative-converter/release/latest.json'
  ];
  const DESKTOP_UPDATE_PAGE_URL = 'https://negative-converter.tokugai.com/download.html';

  const desktopUpdateState = {
    visible: false,
    currentVersion: '',
    latestVersion: '',
    // From get_desktop_update_capability: whether this build may replace itself.
    capability: null,
    installing: false,
    // This session's checks (desktopUpdateSchedule.js shouldCheckNow).
    checking: null,
    lastAttemptAt: null,
    lastSuccessAt: null
  };

  function updateDesktopUpdateBannerText() {
    const body = document.getElementById('desktopUpdateBody');
    if (!body) return;
    const template = getLocalizedText(
      'desktopUpdateBody',
      'Current version {current}, latest version {latest}.'
    );
    const current = desktopUpdateState.currentVersion || '0.0.0';
    const latest = desktopUpdateState.latestVersion || '0.0.0';
    body.textContent = interpolateText(template, { current, latest });
  }

  function showDesktopUpdateBanner(currentVersion, latestVersion) {
    const banner = document.getElementById('desktopUpdateBanner');
    if (!banner) return;
    desktopUpdateState.visible = true;
    desktopUpdateState.currentVersion = currentVersion;
    desktopUpdateState.latestVersion = latestVersion;
    updateDesktopUpdateBannerText();
    banner.style.display = 'flex';
  }

  function hideDesktopUpdateBanner() {
    const banner = document.getElementById('desktopUpdateBanner');
    if (!banner) return;
    desktopUpdateState.visible = false;
    banner.style.display = 'none';
  }

  async function fetchLatestDesktopVersion() {
    let lastError = null;
    for (const url of DESKTOP_UPDATE_MANIFEST_URLS) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), DESKTOP_UPDATE_FETCH_TIMEOUT_MS);
      try {
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = await response.json();
        const fromVersion = typeof payload.version === 'string' ? payload.version : '';
        const fromTag = typeof payload.tag === 'string' ? payload.tag : '';
        const parsed = parseVersion(fromVersion) || parseVersion(fromTag);
        if (!parsed) throw new Error('invalid version in latest.json');
        return parsed.normalized;
      } catch (err) {
        lastError = err;
      } finally {
        clearTimeout(timeout);
      }
    }
    throw lastError || new Error('failed to load release manifest');
  }

  function buildDesktopUpdateDownloadUrl() {
    const url = new URL(DESKTOP_UPDATE_PAGE_URL);
    url.searchParams.set('lang', getLanguage() || 'en');
    url.searchParams.set('from', 'desktop-update');
    if (desktopUpdateState.currentVersion) url.searchParams.set('current', desktopUpdateState.currentVersion);
    if (desktopUpdateState.latestVersion) url.searchParams.set('latest', desktopUpdateState.latestVersion);
    return url.toString();
  }

  const SITE_ORIGIN = 'https://negative-converter.tokugai.com/';

  async function openExternalUrl(url) {
    if (isTauriMobile()) {
      // The opener plugin's native bridge (UIApplication.open on iOS); the
      // desktop command below spawns the system browser instead.
      try {
        await window.__TAURI__.core.invoke('plugin:opener|open_url', { url, with: null });
        return;
      } catch (err) {
        console.warn('Mobile open_url failed:', err);
        showToast(getInterpolatedText('externalLinkFailed', { url }, `Could not open the link. Open it manually: ${url}`), 8000);
        return;
      }
    }
    if (isTauriRuntime()) {
      try {
        await window.__TAURI__.core.invoke('open_external_url', { url });
        return;
      } catch (err) {
        console.warn('Desktop open_external_url failed:', err);
        // window.open opens nothing inside the desktop window (there is no
        // new-window handler), so the link would just die silently. Show the
        // address instead — under the App Store sandbox, launching the
        // browser can be refused.
        showToast(
          getInterpolatedText(
            'externalLinkFailed',
            { url },
            `Could not open the link. Open it manually: ${url}`
          ),
          8000
        );
        return;
      }
    }
    window.open(url, '_blank', 'noopener');
  }

  async function openDownloadPageForUpdate() {
    await openExternalUrl(buildDesktopUpdateDownloadUrl());
  }

  // Inside the desktop window there is no new-window handler and no tab bar,
  // so a target="_blank" link does nothing at all and a same-window link to
  // one of the bundled marketing pages replaces the app — silently discarding
  // the loaded queue, per-file settings, roll reference and undo history with
  // no way back. Route every outbound link to the system browser instead.
  function installDesktopExternalLinkHandler() {
    if (!isTauriRuntime()) return;
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target && event.target.closest ? event.target.closest('a[href]') : null;
      if (!anchor || anchor.hasAttribute('download')) return;

      const href = anchor.getAttribute('href') || '';
      if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;

      let resolved;
      try {
        resolved = new URL(href, SITE_ORIGIN);
      } catch (err) {
        return;
      }
      // Upgrade http:// — the Rust side only opens https URLs.
      if (resolved.protocol === 'http:') resolved.protocol = 'https:';
      if (resolved.protocol !== 'https:') return;

      event.preventDefault();
      void openExternalUrl(resolved.toString());
    });
  }

  installDesktopExternalLinkHandler();

  // One check: the running version against latest.json. Resolves
  // { status: 'available' | 'snoozed' | 'up-to-date' | 'failed', current,
  // latest }; never throws. A manual check (the menu) shows the banner even
  // for a version "Later" snoozed.
  function checkDesktopUpdate({ manual = false } = {}) {
    if (!hasPlatformCapability('updater')) return Promise.resolve({ status: 'failed' });
    if (desktopUpdateState.checking) return desktopUpdateState.checking;
    desktopUpdateState.lastAttemptAt = Date.now();
    const run = (async () => {
      try {
        const currentRaw = await window.__TAURI__.core.invoke('get_app_version');
        const current = parseVersion(String(currentRaw || ''));
        if (!current) throw new Error(`unreadable app version ${currentRaw}`);
        const latest = parseVersion(await fetchLatestDesktopVersion());
        if (!latest) throw new Error('unreadable latest version');
        desktopUpdateState.lastSuccessAt = Date.now();
        // The banner is busy with an install that started meanwhile.
        if (desktopUpdateState.installing) return { status: 'available', current: current.normalized, latest: latest.normalized };
        const decision = bannerDecision({
          current,
          latest,
          dismissal: parseDismissal(safeStorageGet(DESKTOP_UPDATE_DISMISSED_KEY)),
          now: Date.now(),
          manual
        });
        if (decision === 'show') showDesktopUpdateBanner(current.normalized, latest.normalized);
        else if (decision === 'up-to-date' && desktopUpdateState.visible) hideDesktopUpdateBanner();
        return {
          status: decision === 'show' ? 'available' : decision,
          current: current.normalized,
          latest: latest.normalized
        };
      } catch (err) {
        console.info('Desktop update check failed:', err);
        return { status: 'failed' };
      }
    })();
    desktopUpdateState.checking = run;
    return run.finally(() => {
      if (desktopUpdateState.checking === run) desktopUpdateState.checking = null;
    });
  }

  // At start and then whenever the schedule says so: on a timer while the
  // app is open and when its window comes back. Quiet: the banner is the
  // only thing it can show.
  function maybeCheckDesktopUpdate() {
    if (!shouldCheckNow({
      now: Date.now(),
      lastAttemptAt: desktopUpdateState.lastAttemptAt,
      lastSuccessAt: desktopUpdateState.lastSuccessAt,
      inFlight: Boolean(desktopUpdateState.checking),
      installing: desktopUpdateState.installing
    })) return;
    void checkDesktopUpdate();
  }

  // The Studio menu's "Check for updates": the banner when there is one,
  // otherwise a short notice either way.
  async function checkDesktopUpdateFromMenu() {
    if (desktopUpdateState.installing) return;
    const entry = document.getElementById('studioMenuCheckUpdate');
    if (entry) entry.disabled = true;
    const checking = showToast(getLocalizedText('desktopUpdateCheckRunning', 'Checking for updates…'));
    try {
      const result = await checkDesktopUpdate({ manual: true });
      checking?.dismiss();
      if (result.status === 'available' || result.status === 'snoozed') {
        // An automatic check in flight decided before the click: show it now.
        if (!desktopUpdateState.visible && result.status === 'snoozed') showDesktopUpdateBanner(result.current, result.latest);
        return;
      }
      if (result.status === 'up-to-date') {
        showToast(getInterpolatedText('desktopUpdateUpToDate', { version: result.current }, `You’re up to date (version ${result.current}).`));
        return;
      }
      showToast(getLocalizedText('desktopUpdateCheckFailed', 'Could not check for updates. Check your internet connection and try again.'), 6000);
    } finally {
      if (entry) entry.disabled = false;
    }
  }

  function mountDesktopUpdateMenuEntry() {
    const entry = document.getElementById('studioMenuCheckUpdate');
    if (!entry || !hasPlatformCapability('updater')) return;
    entry.textContent = getLocalizedText('desktopUpdateCheckMenu', 'Check for updates');
    entry.hidden = false;
    entry.addEventListener('click', () => {
      const menu = document.getElementById('studioMenu');
      if (menu) menu.open = false;
      void checkDesktopUpdateFromMenu();
    });
  }

  function formatMegabytes(bytes) {
    return (Math.max(0, Number(bytes) || 0) / (1024 * 1024)).toFixed(1);
  }

  function setDesktopUpdateBusy(busy) {
    const actionBtn = document.getElementById('desktopUpdateActionBtn');
    const laterBtn = document.getElementById('desktopUpdateLaterBtn');
    const banner = document.getElementById('desktopUpdateBanner');
    if (actionBtn) actionBtn.disabled = busy;
    if (laterBtn) laterBtn.disabled = busy;
    if (banner) banner.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  function setDesktopUpdateBody(key, vars, fallback) {
    const body = document.getElementById('desktopUpdateBody');
    if (!body) return;
    body.textContent = getInterpolatedText(key, vars || {}, fallback);
  }

  // The action button installs in place when the running build can, and
  // opens the download page otherwise: the App Store build, a package the
  // manifest has no signed entry for, or an in-app attempt that failed.
  function applyDesktopUpdateActionMode() {
    const actionBtn = document.getElementById('desktopUpdateActionBtn');
    if (!actionBtn) return;
    const inApp = Boolean(desktopUpdateState.capability && desktopUpdateState.capability.inApp);
    const key = inApp ? 'desktopUpdateInstall' : 'desktopUpdateAction';
    actionBtn.dataset.i18n = key;
    actionBtn.textContent = getLocalizedText(key, inApp ? 'Download and install' : 'Download update');
  }

  async function loadDesktopUpdateCapability() {
    if (!isTauriRuntime()) return null;
    try {
      const capability = await window.__TAURI__.core.invoke('get_desktop_update_capability');
      desktopUpdateState.capability = capability && typeof capability === 'object' ? capability : null;
    } catch (err) {
      console.info('Desktop update capability unavailable:', err);
      desktopUpdateState.capability = null;
    }
    applyDesktopUpdateActionMode();
    return desktopUpdateState.capability;
  }

  function describeDesktopUpdateError(err) {
    if (!err) return 'unknown error';
    if (typeof err === 'string') return err;
    if (err.message) return String(err.message);
    try {
      return JSON.stringify(err);
    } catch (e) {
      return String(err);
    }
  }

  // Downloads the signed package for this build through tauri-plugin-updater
  // and applies it. Resolves false when updater.json has no entry for this
  // build, so the caller can fall back to the download page.
  async function runInAppDesktopUpdate() {
    const updater = window.__TAURI__ && window.__TAURI__.updater;
    const processApi = window.__TAURI__ && window.__TAURI__.process;
    if (!updater || typeof updater.check !== 'function') {
      throw new Error('updater plugin unavailable');
    }
    desktopUpdateState.installing = true;
    setDesktopUpdateBusy(true);
    setDesktopUpdateBody('desktopUpdateChecking', {}, 'Fetching update package details…');
    try {
      const update = await updater.check();
      if (!update) return false;

      let total = 0;
      let received = 0;
      const report = () => {
        const receivedMb = formatMegabytes(received);
        if (total > 0) {
          const percent = Math.min(100, Math.round((received / total) * 100));
          setDesktopUpdateBody(
            'desktopUpdateDownloading',
            { percent, received: receivedMb, total: formatMegabytes(total) },
            'Downloading update {percent}% ({received} / {total} MB)'
          );
        } else {
          setDesktopUpdateBody(
            'desktopUpdateDownloadingUnknown',
            { received: receivedMb },
            'Downloading update… ({received} MB so far)'
          );
        }
      };
      report();
      await update.downloadAndInstall((event) => {
        if (!event || typeof event !== 'object') return;
        if (event.event === 'Started') {
          total = Number(event.data && event.data.contentLength) || 0;
          report();
        } else if (event.event === 'Progress') {
          received += Number(event.data && event.data.chunkLength) || 0;
          report();
        } else if (event.event === 'Finished') {
          setDesktopUpdateBody('desktopUpdateInstalling', {}, 'Installing… the app will restart when done.');
        }
      });
      // On Windows the plugin hands over to the installer and exits the
      // process before this resolves; macOS and Linux need the relaunch.
      setDesktopUpdateBody('desktopUpdateRestarting', {}, 'Update installed. Restarting…');
      if (processApi && typeof processApi.relaunch === 'function') {
        await processApi.relaunch();
      }
      return true;
    } finally {
      desktopUpdateState.installing = false;
      setDesktopUpdateBusy(false);
    }
  }

  async function handleDesktopUpdateAction() {
    if (desktopUpdateState.installing) return;
    const capability = desktopUpdateState.capability;
    if (capability && capability.inApp) {
      try {
        const installed = await runInAppDesktopUpdate();
        if (installed) return;
        updateDesktopUpdateBannerText();
        showToast(
          getLocalizedText(
            'desktopUpdateNoPackage',
            'No in-app update package for this build. Opening the download page.'
          ),
          6000
        );
      } catch (err) {
        console.warn('In-app update failed:', err);
        updateDesktopUpdateBannerText();
        const error = describeDesktopUpdateError(err);
        showToast(
          getInterpolatedText(
            'desktopUpdateFailed',
            { error },
            `Automatic update failed: ${error}. Opening the download page.`
          ),
          8000
        );
      }
      // Retrying the same download would just loop; from here the button
      // leads to the download page.
      desktopUpdateState.capability = { ...capability, inApp: false, reason: 'fallback' };
      applyDesktopUpdateActionMode();
    }
    await openDownloadPageForUpdate();
  }

  function initDesktopUpdateCheck() {
    const actionBtn = document.getElementById('desktopUpdateActionBtn');
    const laterBtn = document.getElementById('desktopUpdateLaterBtn');
    if (actionBtn) {
      actionBtn.addEventListener('click', () => {
        handleDesktopUpdateAction().catch((err) => {
          console.warn('Desktop update action failed:', err);
        });
      });
    }
    if (laterBtn) {
      laterBtn.addEventListener('click', () => {
        // Snoozes this version (a day, across restarts); a newer one shows.
        if (desktopUpdateState.latestVersion) {
          safeStorageSet(DESKTOP_UPDATE_DISMISSED_KEY, serializeDismissal(desktopUpdateState.latestVersion, Date.now()));
        }
        hideDesktopUpdateBanner();
      });
    }
    // Off the start-up path: the capability and the fetch run in the
    // background, and every start checks.
    loadDesktopUpdateCapability().finally(maybeCheckDesktopUpdate);
    setInterval(maybeCheckDesktopUpdate, SCHEDULE_TICK_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') maybeCheckDesktopUpdate();
    });
    window.addEventListener('focus', maybeCheckDesktopUpdate);
  }

  // A store app updates through its store: no banner, no manifest fetch (#298).
  function startDesktopUpdates() {
    if (hasPlatformCapability('updater')) initDesktopUpdateCheck();
  }

  return {
    updateDesktopUpdateBannerText, mountDesktopUpdateMenuEntry, startDesktopUpdates
  };
}
