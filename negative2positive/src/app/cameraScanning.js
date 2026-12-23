import { filmTypeChoiceOf, filmTypeFieldsOfChoice, sanitizeFilmTypeOverride } from './filmTypeOverride.js';
import { readDesktopImportFile } from './desktopImportReader.js';
import { preferredScanCamera } from './phoneCamera.js';
import { TETHER_PREFIX, isTetherDevice, tetherErrorKey, createTetherFeed, exposureVerdict, SHUTTER_AUTO, shutterLabel, shutterChoices, compensationLabel } from './tetherCamera.js';
import { showToast } from '../ui/toast.js';
import { convertAdjustedFrame } from '../pipeline/adjustedFrame.js';
import { focusPeakingMask, paintFocusPeaking } from './focusPeaking.js';
import { orderedFileIndices } from './fileListOrder.js';
import { createConversionWorkerClient, WORKER_CRASHED, WORKER_TIMEOUT, WORKER_UNAVAILABLE } from './conversionWorkerClient.js';

export function mountCameraScanning({
  hasPlatformCapability, getLocalizedText, getInterpolatedText, state, createDefaultSettings,
  buildAdjustmentSettings, buildRouterSettings, switchToFile, adjustmentLutScratch,
  appAlert, loadFile, addFilesToQueue, platformInfo, watchRollSamples, isTauriRuntime, automaticRollPendingItems,
  scheduleAutomaticRollImport, warmImportPipeline, readLoupeEdits, removeQueueItem
}) {
  // ===========================================
  // Live loupe (camera scanning)
  // ===========================================
  const LOUPE_PREVIEW_SIDE = 640;
  const LOUPE_PEAKING_SIDE = 1280;
  const SCAN_FILM_CHOICES = ['color', 'bw', 'positive', 'bwPositive'];
  // The scan screen's own choices, kept on this device.
  function readLoupeChoice(name, fallback) {
    try { return localStorage.getItem(`nc.loupe.${name}`) ?? fallback; } catch { return fallback; }
  }
  function writeLoupeChoice(name, value) {
    try { localStorage.setItem(`nc.loupe.${name}`, value); } catch { /* private window: not remembered */ }
  }
  // A recipe older than this is rebuilt: the automatic one follows the camera
  // once a second, and a photo's catches any change that bypassed the edit
  // revision it is keyed on.
  const LOUPE_RECIPE_REFRESH_MS = 1000;
  // Without a video-frame callback this soon after the video can play, pace
  // by display frames at the camera's rate instead.
  const LOUPE_FRAME_CALLBACK_WAIT_MS = 200;
  const LOUPE_CONVERSION_OPTIONS = { preview: true, scratch: true, includeAnalysisPreview: false };
  const liveLoupe = { stream: null, track: null, running: false, capturing: false, frames: 0, view: 'converted', surface: null, generation: 0, recipe: null, convert: null, wake: null,
    // A camera on USB (tetherCamera.js): its feed, and the release of the previous one.
    tether: null, tetherReleased: Promise.resolve(),
    // Camera scan (openScan): the loupe as a copy-stand screen, and the photos of this sitting.
    scan: false, scanSource: 'camera', scanItems: [], scanTimer: null, scanExposure: '', scanTicks: 0,
    // Shots released whose photo has not arrived yet (when each was taken).
    scanPending: [],
    // The film a scan's shots are converted as ('auto': typed on import), and
    // focus peaking over the converted view; both remembered on this device.
    scanFilm: readLoupeChoice('scanFilm', 'auto'), peaking: readLoupeChoice('peaking', '') === '1', peakSurface: null };
  // Read by the camera smoke (?debugCounters=1).
  const loupeDebugCounters = { grabs: 0, conversions: 0, workerConversions: 0, mainConversions: 0, recipes: 0, defaultSettings: 0, repeatedFrames: 0, pacing: '' };
  // An infrastructure failure of the loupe worker moves the loupe to the
  // main thread for the rest of the session.
  let loupeWorkerFailed = false;
  let loupeRecipeRefreshPaused = false;

  function loupeElement(id) {
    return document.getElementById(id);
  }

  function loupeSupported() {
    return Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') || hasPlatformCapability('tether');
  }

  // Cameras on USB that this app can drive (the native shell says which).
  async function tetheredCameras() {
    if (!hasPlatformCapability('tether')) return [];
    try {
      return (await window.__TAURI__.core.invoke('tether_cameras')).filter((camera) => camera.supported);
    } catch (error) {
      console.warn('Tethered camera list failed:', error);
      return [];
    }
  }

  // Stops the feed, then leaves the camera as it was found. The next
  // connection waits for this, so a late release never ends a new session.
  function releaseTether() {
    const tether = liveLoupe.tether;
    if (!tether) return;
    liveLoupe.tether = null;
    liveLoupe.tetherReleased = liveLoupe.tetherReleased
      .then(() => tether.feed.stop())
      .then(() => window.__TAURI__.core.invoke('tether_disconnect'))
      .catch((error) => console.warn('Tethered camera release failed:', error));
  }

  // The live view of a camera on USB as a video stream. Its photos land in
  // the watch folder, so one is chosen first when none is watched.
  async function openTetherStream(id, isCurrent) {
    const invoke = window.__TAURI__.core.invoke;
    await liveLoupe.tetherReleased;
    if (!isCurrent()) return null;
    if (!hotFolder) {
      setScanPhase('failed', getLocalizedText('loupeTetherFolder', 'Choose a folder on this computer for the photos (not one inside the camera).'));
      await startHotFolder({ scan: true });
      if (!isCurrent()) return null;
      if (!hotFolder) return null;
    }
    setScanPhase('connecting', getLocalizedText('loupeTetherStarting', 'Connecting to the camera…'));
    // A camera just plugged in answers only after the system has listed its
    // card, which takes a minute on a full one: say so instead of failing.
    const listing = setTimeout(() => {
      if (isCurrent()) setScanPhase('connecting', getLocalizedText('scanReadingCard', 'The computer is reading the camera’s card. The live view starts by itself.'));
    }, 4000);
    let camera;
    try {
      camera = await invoke('tether_connect', { id });
      if (camera.liveView) await invoke('tether_live_view', { on: true });
    } catch (error) {
      console.warn('Tethered camera failed:', error);
      void invoke('tether_disconnect').catch(() => {});
      if (isCurrent()) {
        setScanPhase('failed', getLocalizedText(tetherErrorKey(error), 'The camera could not be connected.'));
        // Plugged in again, the scan goes on by itself.
        if (liveLoupe.scan) void waitForTetheredCamera(liveLoupe.generation);
      }
      return null;
    } finally {
      clearTimeout(listing);
    }
    const canvas = document.createElement('canvas');
    canvas.width = 1536;
    canvas.height = 1024;
    const generation = liveLoupe.generation;
    const feed = createTetherFeed({
      invoke, canvas,
      onError: (error) => {
        console.warn('Tethered live view ended:', error);
        if (liveLoupe.generation !== generation) return;
        stopLoupeStream();
        setScanPhase('failed', getLocalizedText('loupeTetherLost', 'The camera stopped answering. Check the cable and open the loupe again.'));
        // Plugged in again, the scan goes on by itself.
        if (liveLoupe.scan) void waitForTetheredCamera(liveLoupe.generation);
      }
    });
    liveLoupe.tether = { id, camera, feed };
    if (!isCurrent()) { releaseTether(); return null; }
    if (liveLoupe.scan) void loadScanSettings();
    return canvas.captureStream();
  }

  // Where the camera scan stands: 'waiting' for a camera, 'connecting',
  // 'live', or 'failed' with the reason. The stage shows what to do while
  // there is no picture; the loupe's status line carries the same words.
  function setScanPhase(phase, text = '') {
    if (text) setLoupeStatus(text);
    const overlay = loupeElement('loupeOverlay');
    if (!overlay) return;
    overlay.dataset.phase = phase;
    const empty = loupeElement('scanEmpty');
    if (!empty) return;
    empty.hidden = !liveLoupe.scan || phase === 'live';
    empty.dataset.phase = phase;
    const title = loupeElement('scanEmptyTitle');
    if (title) title.textContent = phase === 'waiting' ? getLocalizedText('scanEmptyTitle', 'Connect your camera') : text;
    const camera = loupeElement('scanCamera');
    if (camera) {
      const connected = liveLoupe.scan && phase === 'live' && liveLoupe.tether?.camera;
      camera.hidden = !connected;
      const note = loupeElement('scanRailNote');
      if (note) note.textContent = getLocalizedText(connected?.beta ? 'scanBetaNote' : 'scanRailNote', 'Each shot shows up here, converted.');
      if (connected) camera.textContent = getInterpolatedText(connected.beta ? 'scanCameraChipBeta' : 'scanCameraChip', { model: connected.model, firmware: connected.firmware }, connected.model);
    }
  }

  function setLoupeStatus(text) {
    const status = loupeElement('loupeStatus');
    if (status) status.textContent = text;
  }

  function stopLoupeStream() {
    liveLoupe.generation++;
    liveLoupe.running = false;
    liveLoupe.wake = null;
    liveLoupe.recipe = null;
    if (liveLoupe.stream) for (const track of liveLoupe.stream.getTracks()) track.stop();
    liveLoupe.stream = null;
    liveLoupe.track = null;
    releaseTether();
    // No loupe worker outlives the loupe.
    liveLoupe.convert?.dispose();
    liveLoupe.convert = null;
    const video = loupeElement('loupeVideo');
    if (video) video.srcObject = null;
    const capture = loupeElement('loupeCaptureBtn');
    if (capture) capture.disabled = true;
  }

  // The conversion the loupe looks through: the current photo's recipe when
  // one is converted (film base, preset, colour controls and look, without
  // its geometry, strokes, flat field or roll lock), otherwise the automatic
  // defaults for the camera frame itself. Built once and reused until
  // something it depends on changes: an edit bumps manualEditRevision (the
  // panel, the shortcuts, undo/redo), "hold to see before", another photo,
  // the step or the frame size; or until it is a second old.
  // The film type chosen for this scan's shots, as a film-type override; null
  // when the import types them itself.
  function scanFilmChoice() {
    return liveLoupe.scan && SCAN_FILM_CHOICES.includes(liveLoupe.scanFilm) ? sanitizeFilmTypeOverride(filmTypeFieldsOfChoice(liveLoupe.scanFilm)) : null;
  }

  // What a scan imported, typed as the film chosen on the scan screen: the
  // photo converts as that film at once, and the import's own typing leaves it.
  function applyScanFilm(items) {
    const choice = scanFilmChoice();
    if (choice) for (const item of items) item.filmTypeOverride = { ...choice };
  }

  // Focus peaking, measured on the camera's picture before it is converted:
  // at up to LOUPE_PEAKING_SIDE, finer than the converted view where the feed is.
  function loupePeaking(video, frame) {
    if (Math.max(video.videoWidth, video.videoHeight) <= Math.max(frame.width, frame.height)) return focusPeakingMask(frame.data, frame.width, frame.height);
    const scale = Math.min(1, LOUPE_PEAKING_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale)), height = Math.max(1, Math.round(video.videoHeight * scale));
    const surface = liveLoupe.peakSurface || (liveLoupe.peakSurface = document.createElement('canvas'));
    if (surface.width !== width || surface.height !== height) { surface.width = width; surface.height = height; }
    const ctx = surface.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, width, height);
    return focusPeakingMask(ctx.getImageData(0, 0, width, height).data, width, height);
  }

  function loupeRecipe(frame) {
    const { manualEditRevision, expiredCompareHeld } = readLoupeEdits();
    // A film chosen for the scan converts the live view as that film: the
    // open photo's recipe only where it is of the same film.
    const choice = scanFilmChoice();
    const photo = Boolean(state.currentStep >= 3 && state.originalImageData) && (!choice || filmTypeChoiceOf(state) === liveLoupe.scanFilm);
    const key = photo
      ? [manualEditRevision, expiredCompareHeld, state.loadedFile, state.currentStep, frame.width, frame.height, liveLoupe.scanFilm]
      : [frame.width, frame.height, liveLoupe.scanFilm];
    const now = performance.now();
    const cached = liveLoupe.recipe;
    if (cached && cached.photo === photo && (loupeRecipeRefreshPaused || now - cached.builtAt < LOUPE_RECIPE_REFRESH_MS)
      && cached.key.every((value, index) => value === key[index])) return cached;
    let settings;
    if (photo) {
      settings = { ...state, cropRegion: null, rotationAngle: 0, mirrored: false, autoFrameMeta: null, localExposure: null, flatFieldId: null, rollFrame: null, filmEdge: null };
    } else {
      settings = createDefaultSettings(frame, choice ? { filmTypeOverride: choice } : null);
      loupeDebugCounters.defaultSettings++;
    }
    const adjust = buildAdjustmentSettings(settings);
    // "Hold to see before" on the expired-film panel, as on the main view.
    if (expiredCompareHeld && adjust.expiredEnabled) adjust.expiredEnabled = false;
    loupeDebugCounters.recipes++;
    liveLoupe.recipe = {
      photo, key, builtAt: now,
      name: photo ? state.loadedFile?.name || '' : choice ? loupeElement('scanFilmType')?.selectedOptions[0]?.textContent || liveLoupe.scanFilm : getLocalizedText('loupeRecipeAuto', 'automatic'),
      router: buildRouterSettings(settings, frame),
      adjust
    };
    loupeElement('loupeOverlay')?.setAttribute('data-recipes', String(loupeDebugCounters.recipes));
    return liveLoupe.recipe;
  }

  function grabLoupeFrame(video, maxSide) {
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    if (!liveLoupe.surface) liveLoupe.surface = document.createElement('canvas');
    const surface = liveLoupe.surface;
    if (surface.width !== width || surface.height !== height) {
      surface.width = width;
      surface.height = height;
    }
    const ctx = surface.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, width, height);
    loupeDebugCounters.grabs++;
    const frame = ctx.getImageData(0, 0, width, height);
    // The camera's own picture, before conversion: how the film is exposed.
    if (liveLoupe.scan && loupeDebugCounters.grabs % 6 === 0) showScanExposure(exposureVerdict(frame.data));
    return frame;
  }

  // ── Camera scan ───────────────────────────────────────────────────────
  // The loupe as a copy-stand screen (docs/tethered-capture.md): the
  // tethered camera's live view converted live, one key to shoot, and each
  // photo imported, converted and cropped as it arrives.
  function showScanExposure(verdict) {
    if (verdict === liveLoupe.scanExposure) return;
    liveLoupe.scanExposure = verdict;
    const label = loupeElement('scanExposure');
    if (!label) return;
    label.dataset.state = verdict;
    label.textContent = getLocalizedText({ over: 'scanExposureOver', under: 'scanExposureUnder', ok: 'scanExposureOk' }[verdict], verdict);
    label.hidden = !verdict;
  }

  function applyScanMode() {
    const overlay = loupeElement('loupeOverlay');
    if (!overlay) return;
    const scan = liveLoupe.scan;
    // The same sitting with either source: a camera on USB, or the device's own camera.
    const phone = scan && liveLoupe.scanSource === 'phone';
    overlay.dataset.mode = scan ? 'scan' : 'loupe';
    overlay.dataset.source = liveLoupe.scanSource;
    for (const [id, loupeKey, scanKey] of [['loupeTitle', 'loupeTitle', phone ? 'loupeTitle' : 'scanTitle'], ['loupeCloseBtn', 'loupeClose', 'scanFinish'], ['loupeCaptureLabel', 'loupeCapture', 'scanShoot']]) {
      const element = loupeElement(id);
      if (!element) continue;
      element.dataset.i18n = scan ? scanKey : loupeKey;
      element.textContent = getLocalizedText(element.dataset.i18n, element.textContent);
    }
    loupeElement('scanStrip').hidden = !scan;
    loupeElement('scanFilmField').hidden = !scan;
    loupeElement('scanFilmType').value = SCAN_FILM_CHOICES.includes(liveLoupe.scanFilm) ? liveLoupe.scanFilm : 'auto';
    loupeElement('loupePeaking').checked = liveLoupe.peaking;
    loupeElement('scanSettings').hidden = !scan || phone;
    loupeElement('scanKey').hidden = !scan;
    if (!scan) {
      loupeElement('scanExposure').hidden = true;
      loupeElement('scanEmpty').hidden = true;
      loupeElement('scanCamera').hidden = true;
      delete overlay.dataset.phase;
      liveLoupe.scanExposure = '';
      liveLoupe.scanPending = [];
    }
    clearInterval(liveLoupe.scanTimer);
    liveLoupe.scanTimer = scan ? setInterval(refreshScanStrip, 500) : null;
    if (scan) refreshScanStrip();
  }

  // ISO, shutter speed and exposure compensation, read from the camera and
  // set on it: the camera stays the one place they live, so its dials and
  // these menus never disagree for longer than a refresh.
  async function loadScanSettings() {
    const tether = liveLoupe.tether;
    if (!liveLoupe.scan || !tether) return;
    let settings;
    try {
      settings = await window.__TAURI__.core.invoke('tether_settings');
    } catch (error) {
      console.warn('Camera settings failed:', error);
      return;
    }
    if (liveLoupe.tether !== tether) return;
    const automatic = getLocalizedText('scanAuto', 'Auto');
    const fill = (id, setting, choices, label) => {
      const select = loupeElement(id);
      // An open menu is the user's: do not rebuild it under the pointer.
      if (!select || document.activeElement === select) return;
      select.disabled = !setting?.settable;
      if (!setting) { select.replaceChildren(); return; }
      const values = choices.includes(setting.value) ? choices : [setting.value, ...choices];
      const key = values.join(',');
      if (select.dataset.values !== key) {
        select.replaceChildren(...values.map((value) => {
          const option = document.createElement('option');
          option.value = String(value);
          option.textContent = label(value) ?? automatic;
          return option;
        }));
        select.dataset.values = key;
      }
      select.value = String(setting.value);
    };
    fill('scanShutter', settings.shutter, [SHUTTER_AUTO, ...shutterChoices()], shutterLabel);
    fill('scanIso', settings.iso, settings.iso?.options ?? [], (value) => (value ? String(value) : null));
    fill('scanCompensation', settings.compensation, settings.compensation?.options ?? [], compensationLabel);
  }

  async function changeScanSetting(select) {
    if (!liveLoupe.tether) return;
    try {
      await window.__TAURI__.core.invoke('tether_set', { name: select.dataset.setting, value: Number(select.value) });
    } catch (error) {
      console.warn('Camera setting refused:', error);
      showToast(getLocalizedText('scanSettingRefused', 'The camera did not take this setting.'));
    }
    select.blur();
    await loadScanSettings();
  }

  // This sitting's photos, the newest first, with the thumbnails their
  // conversion publishes; a shot still on its way from the camera is a
  // placeholder ahead of them.
  const SCAN_PENDING_MS = 90000;
  function refreshScanStrip() {
    // Every three seconds the camera's own settings are read again (its dials may have moved).
    if (++liveLoupe.scanTicks % 6 === 0) void loadScanSettings();
    const items = liveLoupe.scanItems.filter((item) => state.fileQueue.includes(item)).reverse();
    const now = Date.now();
    liveLoupe.scanPending = liveLoupe.scanPending.filter((taken) => now - taken < SCAN_PENDING_MS);
    const pending = liveLoupe.scanPending.length;
    loupeElement('scanCount').textContent = getInterpolatedText('scanCount', { count: String(items.length) }, `${items.length} taken`);
    loupeElement('scanRailNote').hidden = items.length + pending > 0;
    const folder = loupeElement('scanFolder');
    const phone = liveLoupe.scanSource === 'phone';
    const savedTo = hotFolder && !phone ? folderName(hotFolder.path) : '';
    folder.parentElement.hidden = !savedTo;
    folder.textContent = getInterpolatedText('scanFolder', { folder: savedTo }, `Saved to “${savedTo}”`);
    folder.title = hotFolder?.path ?? '';
    const frames = loupeElement('scanFrames');
    const removeLabel = phone ? getLocalizedText('scanRemovePhone', 'Discard this shot') : getLocalizedText('scanRemove', 'Discard this shot (moves the file to the Trash)');
    const openLabel = getLocalizedText('scanOpenLast', 'Open this photo in the editor');
    const waiting = getLocalizedText('scanArriving', 'On its way…');
    const total = pending + items.length;
    while (frames.children.length > total) frames.lastChild.remove();
    while (frames.children.length < total) {
      const frame = document.createElement('div');
      frame.className = 'scan-frame';
      frame.innerHTML = '<button type="button" class="scan-open"><img alt=""><span></span></button><button type="button" class="scan-remove">×</button>';
      frame.firstChild.addEventListener('click', () => {
        const item = frame.scanItem;
        if (!item || !state.fileQueue.includes(item)) return;
        closeLoupe();
        void switchToFile(state.fileQueue.indexOf(item));
      });
      frame.lastChild.addEventListener('click', () => { void discardScanItem(frame.scanItem); });
      frames.append(frame);
    }
    for (let index = 0; index < total; index++) {
      const frame = frames.children[index];
      const item = index < pending ? null : items[index - pending];
      frame.scanItem = item;
      const [open, remove] = frame.children;
      const [image, name] = open.children;
      frame.dataset.state = !item ? 'pending' : item.thumbnail ? 'ready' : 'converting';
      open.disabled = !item;
      remove.hidden = !item;
      name.textContent = item ? item.file.name : waiting;
      open.title = item ? openLabel : '';
      image.alt = item ? item.file.name : '';
      remove.title = removeLabel;
      remove.setAttribute('aria-label', item ? `${removeLabel}: ${item.file.name}` : removeLabel);
      if (item?.thumbnail) { if (image.getAttribute('src') !== item.thumbnail) image.src = item.thumbnail; }
      else if (image.hasAttribute('src')) image.removeAttribute('src');
    }
  }

  // A shot the user discards: its file goes to the Trash (it can be put
  // back from there) and the photo leaves the list.
  let scanDiscarding = false;
  async function discardScanItem(item) {
    if (scanDiscarding || !item || !state.fileQueue.includes(item)) return;
    scanDiscarding = true;
    try {
      const path = hotFolderPaths.get(item.file);
      if (path) await window.__TAURI__.core.invoke('tether_trash', { path });
      if (!await removeQueueItem(item)) throw new Error('the photo could not be removed from the list');
      liveLoupe.scanItems = liveLoupe.scanItems.filter((entry) => entry !== item);
      showToast(path
        ? getInterpolatedText('scanRemoved', { name: item.file.name }, `${item.file.name} moved to the Trash`)
        : getInterpolatedText('scanRemovedPhone', { name: item.file.name }, `${item.file.name} discarded`));
    } catch (error) {
      console.warn('Discarding a shot failed:', error);
      showToast(getLocalizedText('scanRemoveFailed', 'This shot could not be discarded.'));
    } finally {
      scanDiscarding = false;
      refreshScanStrip();
    }
  }

  async function openScan(source = 'camera') {
    if (source === 'camera' ? !hasPlatformCapability('tether') : !loupeSupported()) return;
    // Coming back from the editor continues the sitting: its photos stay on the strip.
    liveLoupe.scanItems = source === liveLoupe.scanSource ? liveLoupe.scanItems.filter((item) => state.fileQueue.includes(item)) : [];
    liveLoupe.scan = true;
    liveLoupe.scanSource = source;
    applyScanMode();
    await openLoupe(null);
  }

  // Phone scan: the same sitting with the device's own camera. Each shot is
  // a file in the photo list, as a camera's would be.
  function openPhoneScan() {
    return openScan('phone');
  }

  // No camera yet: the scan waits on this screen and starts when one is plugged in.
  async function waitForTetheredCamera(generation) {
    const overlay = loupeElement('loupeOverlay');
    const current = () => liveLoupe.generation === generation && liveLoupe.scan && !overlay.hidden;
    const unlisten = await window.__TAURI__.event.listen('tether-cameras', ({ payload }) => {
      if (!current()) { unlisten(); return; }
      if (payload.some((camera) => camera.supported)) { unlisten(); void openLoupe(null); }
    });
    if (!current()) unlisten();
  }

  // Converts in the loupe's own worker (not the editor's preview worker,
  // whose cached source and analysis it would evict). The frame's pixels are
  // handed over, not copied. convertAdjustedFrame is the same code on either
  // side, so the fallback shows the same pixels.
  async function convertLoupeFrame(frame) {
    const recipe = loupeRecipe(frame);
    const client = liveLoupe.convert;
    if (client && !loupeWorkerFailed) {
      try {
        const imageData = await client({ imageData: frame, settings: recipe.router, adjust: recipe.adjust, recipe, options: LOUPE_CONVERSION_OPTIONS, transfer: true });
        loupeDebugCounters.workerConversions++;
        return { imageData, recipe: recipe.name };
      } catch (error) {
        // A worker released by closing the loupe, or a conversion that would
        // fail on the main thread too, is not a worker failure.
        if (liveLoupe.convert !== client || ![WORKER_UNAVAILABLE, WORKER_CRASHED, WORKER_TIMEOUT].includes(error?.code)) throw error;
        console.warn('Loupe worker failed; converting on the main thread from now on:', error);
        loupeWorkerFailed = true;
        client.dispose();
        liveLoupe.convert = null;
        // This frame went to the worker; the next one converts here.
        return null;
      }
    }
    const output = await convertAdjustedFrame({ imageData: frame, settings: recipe.router, adjust: recipe.adjust, options: { ...LOUPE_CONVERSION_OPTIONS }, lutScratch: adjustmentLutScratch });
    loupeDebugCounters.mainConversions++;
    return output ? { imageData: new ImageData(output.data, output.width, output.height), recipe: recipe.name } : null;
  }

  // Paced by the camera, not the display: each presented camera frame is
  // converted at most once, one conversion at a time. Frames that arrive
  // while one converts are dropped, and the newest is converted when it
  // finishes. The raw view neither grabs nor converts.
  function startLoupeFrames() {
    const video = loupeElement('loupeVideo');
    const canvas = loupeElement('liveLoupeCanvas');
    const overlay = loupeElement('loupeOverlay');
    const stream = liveLoupe.stream;
    const alive = () => liveLoupe.running && liveLoupe.stream === stream;
    let presented = 0;
    let converted = 0;
    const seen = new Set();
    let inFlight = false;
    let pacing = '';

    let liveAnnounced = false;
    const announceLive = () => {
      if (liveAnnounced || !(video.readyState >= 2 && video.videoWidth > 0)) return;
      liveAnnounced = true;
      const recipe = liveLoupe.recipe?.name || (state.currentStep >= 3 && state.originalImageData
        ? state.loadedFile?.name || '' : getLocalizedText('loupeRecipeAuto', 'automatic'));
      setLoupeStatus(getInterpolatedText('loupeLive', {
        width: String(video.videoWidth), height: String(video.videoHeight), recipe
      }, `Live, ${video.videoWidth}×${video.videoHeight}, recipe: ${recipe}`));
    };

    const convertNewest = async () => {
      if (!alive() || inFlight || liveLoupe.view === 'raw' || presented === converted) return;
      if (!(video.readyState >= 2 && video.videoWidth > 0)) return;
      inFlight = true;
      converted = presented;
      if (pacing === 'video-frame') {
        if (seen.has(converted)) loupeDebugCounters.repeatedFrames++;
        seen.add(converted);
        if (seen.size > 256) seen.clear();
      }
      try {
        const frame = grabLoupeFrame(video, LOUPE_PREVIEW_SIDE);
        // Before the conversion: the frame's pixels go to the worker.
        const peaking = liveLoupe.peaking ? loupePeaking(video, frame) : null;
        const result = await convertLoupeFrame(frame);
        if (!alive()) return;
        if (result) {
          if (peaking && liveLoupe.peaking) paintFocusPeaking(result.imageData, peaking);
          overlay.dataset.peaking = peaking ? String(peaking.count) : '';
          if (canvas.width !== result.imageData.width || canvas.height !== result.imageData.height) {
            canvas.width = result.imageData.width;
            canvas.height = result.imageData.height;
          }
          canvas.getContext('2d').putImageData(result.imageData, 0, 0);
          liveLoupe.frames++;
          loupeDebugCounters.conversions++;
          overlay.dataset.frames = String(liveLoupe.frames);
          if (liveLoupe.frames === 1 || liveLoupe.frames % 15 === 0) {
            setLoupeStatus(getInterpolatedText('loupeLive', {
              width: String(video.videoWidth),
              height: String(video.videoHeight),
              recipe: result.recipe
            }, `Live, ${video.videoWidth}×${video.videoHeight}, recipe: ${result.recipe}`));
          }
        }
      } catch (error) {
        if (!alive()) return;
        console.warn('Loupe frame failed:', error);
        await new Promise((resolve) => setTimeout(resolve, 300));
      } finally {
        inFlight = false;
      }
      convertNewest();
    };
    // Leaving the raw view converts the newest frame at once.
    liveLoupe.wake = () => { if (alive()) convertNewest(); };

    // Fallback: display frames, thinned to the camera's frame rate.
    const paceByDisplay = () => {
      if (!alive() || pacing === 'display') return;
      pacing = loupeDebugCounters.pacing = 'display';
      let rate = 30;
      try { rate = Number(liveLoupe.track?.getSettings?.().frameRate) || 30; } catch { rate = 30; }
      const interval = 1000 / Math.max(1, rate);
      let last = -Infinity;
      const tick = (now) => {
        if (!alive()) return;
        requestAnimationFrame(tick);
        // A little slack so a 30 fps camera takes every second 60 Hz frame.
        if (now - last < interval - 2) return;
        last = now;
        presented++;
        announceLive();
        convertNewest();
      };
      requestAnimationFrame(tick);
    };

    if (typeof video.requestVideoFrameCallback !== 'function') {
      paceByDisplay();
      return;
    }
    pacing = loupeDebugCounters.pacing = 'video-frame';
    let callbacks = 0;
    const onVideoFrame = (now, metadata) => {
      if (!alive() || pacing !== 'video-frame') return;
      video.requestVideoFrameCallback(onVideoFrame);
      presented = Number.isFinite(metadata?.presentedFrames) ? metadata.presentedFrames : presented + 1;
      callbacks++;
      announceLive();
      convertNewest();
    };
    video.requestVideoFrameCallback(onVideoFrame);
    // Some engines send no callbacks for a video kept at opacity 0 (the
    // converted view): give them LOUPE_FRAME_CALLBACK_WAIT_MS once it plays.
    const armWatchdog = () => {
      const previous = callbacks;
      setTimeout(() => {
        if (alive() && pacing === 'video-frame' && callbacks === previous) paceByDisplay();
      }, LOUPE_FRAME_CALLBACK_WAIT_MS);
    };
    liveLoupe.wake = () => {
      if (!alive()) return;
      convertNewest();
      if (liveLoupe.view === 'converted') armWatchdog();
    };
    if (video.readyState >= 2) armWatchdog();
    else video.addEventListener('loadeddata', armWatchdog, { once: true });
  }

  async function populateLoupeCameras() {
    const select = loupeElement('loupeCameraSelect');
    if (!select) return;
    let devices = [];
    try {
      devices = navigator.mediaDevices?.enumerateDevices ? (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput') : [];
    } catch (error) {
      console.warn('Loupe camera list failed:', error);
    }
    const tethered = liveLoupe.scan && liveLoupe.scanSource === 'phone' ? [] : await tetheredCameras();
    const current = liveLoupe.tether ? TETHER_PREFIX + liveLoupe.tether.id : liveLoupe.track?.getSettings?.().deviceId || '';
    const options = [
      ...tethered.map((camera) => ({ value: TETHER_PREFIX + camera.id, label: getInterpolatedText('loupeTetherLabel', { name: camera.name }, `${camera.name} (USB)`) })),
      ...devices.map((device, index) => ({ value: device.deviceId, label: device.label || getInterpolatedText('loupeCameraLabel', { index: String(index + 1) }, `Camera ${index + 1}`) }))
    ];
    select.replaceChildren(...options.map(({ value, label }) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      option.selected = value === current;
      return option;
    }));
    select.disabled = options.length < 2;
  }

  function configureLoupeTrackControls() {
    const zoom = loupeElement('loupeZoom');
    const torch = loupeElement('loupeTorch');
    let caps = {};
    let current = {};
    try { caps = liveLoupe.track?.getCapabilities?.() || {}; } catch { caps = {}; }
    try { current = liveLoupe.track?.getSettings?.() || {}; } catch { current = {}; }
    if (zoom) {
      const range = caps.zoom;
      const ok = Boolean(range && Number.isFinite(range.min) && Number.isFinite(range.max) && range.max > range.min);
      zoom.disabled = !ok;
      if (ok) {
        zoom.min = String(range.min);
        zoom.max = String(range.max);
        zoom.step = String(range.step || 0.1);
        zoom.value = String(current.zoom ?? range.min);
      }
    }
    if (torch) {
      const ok = Array.isArray(caps.torch) ? caps.torch.includes(true) : Boolean(caps.torch);
      torch.disabled = !ok;
      torch.checked = Boolean(current.torch);
    }
  }

  async function applyLoupeConstraint(constraint) {
    if (!liveLoupe.track) return;
    try {
      await liveLoupe.track.applyConstraints({ advanced: [constraint] });
    } catch (error) {
      console.warn('Loupe constraint failed:', error);
    }
  }

  async function openLoupe(deviceId = null) {
    const overlay = loupeElement('loupeOverlay');
    if (!overlay) return;
    if (!loupeSupported()) {
      void appAlert(getLocalizedText('loupeUnsupported', 'This browser cannot open a camera.'));
      return;
    }
    stopLoupeStream();
    const generation = liveLoupe.generation;
    const isCurrent = () => liveLoupe.generation === generation && !overlay.hidden;
    overlay.hidden = false;
    overlay.dataset.view = liveLoupe.view;
    overlay.dataset.frames = '0';
    liveLoupe.frames = 0;
    setLoupeStatus(getLocalizedText('loupeStarting', 'Starting camera…'));
    const phone = liveLoupe.scan && liveLoupe.scanSource === 'phone';
    if (phone) setScanPhase('connecting', getLocalizedText('loupeStarting', 'Starting camera…'));
    // A camera on USB that the app can drive comes first: it was plugged in for this.
    if (deviceId === null && !phone) {
      const [tethered] = await tetheredCameras();
      if (!isCurrent()) return;
      if (tethered) deviceId = TETHER_PREFIX + tethered.id;
      else if (liveLoupe.scan) {
        setScanPhase('waiting', getLocalizedText('scanWaiting', 'Waiting for the camera…'));
        void waitForTetheredCamera(generation);
        return;
      }
    }
    const video = deviceId
      ? { deviceId: { exact: deviceId } }
      : { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } };
    try {
      let stream;
      if (isTetherDevice(deviceId)) {
        stream = await openTetherStream(deviceId.slice(TETHER_PREFIX.length), isCurrent);
        if (!stream) {
          if (isCurrent()) await populateLoupeCameras();
          return;
        }
      } else {
        if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('No camera', 'NotFoundError');
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
        // The lens that focuses closest, unless the user chose a camera:
        // known only now, labels being readable once access was granted.
        if (deviceId === null) {
          const macro = preferredScanCamera(await (navigator.mediaDevices.enumerateDevices?.() ?? Promise.resolve([])).catch(() => []));
          if (macro && macro !== stream.getVideoTracks()[0]?.getSettings?.().deviceId) {
            try {
              const closer = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: macro } }, audio: false });
              for (const track of stream.getTracks()) track.stop();
              stream = closer;
            } catch (error) {
              console.warn('Macro camera failed; staying on the default one:', error);
            }
          }
        }
      }
      if (!isCurrent()) {
        for (const track of stream.getTracks()) track.stop();
        releaseTether();
        return;
      }
      liveLoupe.stream = stream;
    } catch (error) {
      if (!isCurrent()) return;
      console.warn('Loupe camera failed:', error);
      const denied = error?.name === 'NotAllowedError' || error?.name === 'SecurityError';
      const reason = getLocalizedText(denied ? 'loupeDenied' : 'loupeNoCamera', denied ? 'Camera access was denied.' : 'No camera available.');
      if (liveLoupe.scan) setScanPhase('failed', reason);
      else setLoupeStatus(reason);
      return;
    }
    const videoEl = loupeElement('loupeVideo');
    videoEl.srcObject = liveLoupe.stream;
    liveLoupe.track = liveLoupe.stream.getVideoTracks()[0] || null;
    try {
      await videoEl.play();
    } catch (error) {
      console.warn('Loupe video play failed:', error);
    }
    if (!isCurrent()) return;
    await populateLoupeCameras();
    if (!isCurrent()) return;
    configureLoupeTrackControls();
    liveLoupe.running = true;
    // The loupe's own conversion worker, started with its first frame and
    // released by stopLoupeStream.
    if (!loupeWorkerFailed) liveLoupe.convert = createConversionWorkerClient();
    loupeElement('loupeCaptureBtn').disabled = false;
    loupeElement('loupeCloseBtn')?.focus();
    if (liveLoupe.scan) setScanPhase('live');
    startLoupeFrames();
  }

  function closeLoupe() {
    const overlay = loupeElement('loupeOverlay');
    if (!overlay || overlay.hidden) return;
    stopLoupeStream();
    overlay.hidden = true;
    if (liveLoupe.scan) {
      liveLoupe.scan = false;
      applyScanMode();
    }
    // Back to what opened it; the menu's own button when that is out of sight.
    const opener = document.getElementById(liveLoupe.scanSource === 'phone' ? 'uploadLoupeBtn' : 'studioScan');
    (opener?.offsetParent ? opener : document.querySelector('#studioMenu > summary'))?.focus();
    // Captures made before any photo was open behave like added files.
    if (!state.originalImageData && state.fileQueue.length > 0) {
      void loadFile(state.fileQueue[Math.max(0, Math.min(state.currentFileIndex, state.fileQueue.length - 1))].file);
    }
  }

  async function captureLoupeFrame() {
    if (!liveLoupe.running || liveLoupe.capturing) return;
    const video = loupeElement('loupeVideo');
    if (!(video.videoWidth > 0)) return;
    liveLoupe.capturing = true;
    const button = loupeElement('loupeCaptureBtn');
    button.disabled = true;
    // A camera on USB takes the picture itself: its RAW arrives through the watch folder.
    if (liveLoupe.tether) {
      try {
        await window.__TAURI__.core.invoke('tether_capture');
        if (liveLoupe.scan) { liveLoupe.scanPending.push(Date.now()); refreshScanStrip(); }
        else showToast(getLocalizedText('loupeTetherShot', 'Shot taken. The photo is on its way…'));
      } catch (error) {
        console.warn('Tethered capture failed:', error);
        showToast(getLocalizedText(tetherErrorKey(error), 'The camera could not take the picture.'));
      } finally {
        liveLoupe.capturing = false;
        button.disabled = !liveLoupe.running;
      }
      return;
    }
    try {
      let blob = null;
      // ImageCapture returns the sensor's still resolution where supported;
      // otherwise the current video frame at stream resolution.
      if (typeof ImageCapture === 'function' && liveLoupe.track) {
        try {
          blob = await new ImageCapture(liveLoupe.track).takePhoto();
        } catch (error) {
          blob = null;
        }
      }
      if (!blob) {
        const surface = document.createElement('canvas');
        surface.width = video.videoWidth;
        surface.height = video.videoHeight;
        surface.getContext('2d').drawImage(video, 0, 0);
        blob = await new Promise((resolve) => surface.toBlob(resolve, 'image/png'));
      }
      if (!blob) throw new Error('Capture produced no image');
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
      const extension = blob.type === 'image/jpeg' ? 'jpg' : 'png';
      const file = new File([blob], `loupe-${stamp}.${extension}`, { type: blob.type || 'image/png', lastModified: Date.now() });
      const imported = addFilesToQueue([file]);
      applyScanFilm(imported);
      showToast(getInterpolatedText('loupeCaptured', { name: file.name }, `Captured ${file.name}`));
      if (liveLoupe.scan && imported.length) {
        liveLoupe.scanItems.push(...imported);
        state.scanStation?.arrive?.(imported);
        refreshScanStrip();
        // As with a camera's photo: nothing open, or what is open was discarded, opens the shot.
        if (!state.originalImageData || (state.loadedFile && !state.fileQueue.some((item) => item.file === state.loadedFile))) {
          await switchToFile(state.fileQueue.indexOf(imported[0]));
        }
      }
    } catch (error) {
      console.warn('Loupe capture failed:', error);
      void appAlert(getLocalizedText('loupeCaptureFailed', 'The capture failed.'));
    } finally {
      liveLoupe.capturing = false;
      button.disabled = !liveLoupe.running;
    }
  }

  loupeElement('loupeCloseBtn')?.addEventListener('click', closeLoupe);
  // Camera scan: Space shoots, so the hands stay on the film holder.
  document.addEventListener('keydown', (event) => {
    if (!liveLoupe.scan || loupeElement('loupeOverlay')?.hidden || event.code !== 'Space' || event.repeat) return;
    if (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable]')) return;
    event.preventDefault();
    void captureLoupeFrame();
  });
  for (const id of ['scanShutter', 'scanIso', 'scanCompensation']) {
    loupeElement(id)?.addEventListener('change', (event) => { void changeScanSetting(event.target); });
  }
  // Another folder for the photos: the camera is connected again with it.
  loupeElement('scanFolderChange')?.addEventListener('click', async () => {
    if (!liveLoupe.scan) return;
    const previous = hotFolder?.path;
    stopLoupeStream();
    await endHotFolder();
    await startHotFolder({ pick: true, scan: true });
    if (!hotFolder && previous) await startHotFolder({ scan: true });
    if (liveLoupe.scan && !loupeElement('loupeOverlay').hidden) void openLoupe(null);
  });
  loupeElement('scanRetry')?.addEventListener('click', () => { if (liveLoupe.scan) void openLoupe(null); });
  // Camera scan's entries (docs/tethered-capture.md): the welcome screen and
  // the menu always offer it where the shell can drive a camera, and say
  // which cameras; the header shows it while such a camera is plugged in.
  queueMicrotask(() => {
    if (!hasPlatformCapability('tether')) return;
    const { invoke } = window.__TAURI__.core;
    // No camera was tried on Windows yet: there every body is beta, and the
    // texts that name the verified ones say so instead.
    if (platformInfo.os === 'windows') {
      for (const key of ['scanEntryNote', 'scanSupported']) {
        for (const element of document.querySelectorAll(`[data-i18n="${key}"]`)) {
          element.dataset.i18n = `${key}Windows`;
          element.textContent = getLocalizedText(`${key}Windows`, element.textContent);
        }
      }
    }
    for (const id of ['uploadScanBtn', 'studioMenuScan']) {
      const entry = document.getElementById(id);
      if (!entry) continue;
      entry.hidden = false;
      entry.addEventListener('click', () => {
        const menu = document.getElementById('studioMenu');
        if (menu) menu.open = false;
        void openScan();
      });
    }
    const header = document.getElementById('studioScan');
    const plugged = (cameras) => { if (header) header.hidden = !cameras.some((camera) => camera.supported); };
    void window.__TAURI__.event.listen('tether-cameras', ({ payload }) => plugged(payload));
    void invoke('tether_cameras').then(plugged).catch((error) => console.warn('Tethered camera list failed:', error));
    // A photo the camera took but could not hand over.
    void window.__TAURI__.event.listen('tether-error', ({ payload }) => {
      console.warn('Tethered transfer failed:', payload);
      liveLoupe.scanPending.shift();
      showToast(getLocalizedText('scanTransferFailed', 'The photo could not be transferred. It is still on the camera’s card.'), 6000);
    });
  });
  loupeElement('loupeCaptureBtn')?.addEventListener('click', () => { void captureLoupeFrame(); });
  loupeElement('loupeCameraSelect')?.addEventListener('change', (event) => { void openLoupe(event.target.value || null); });
  loupeElement('loupeZoom')?.addEventListener('input', (event) => { void applyLoupeConstraint({ zoom: Number(event.target.value) }); });
  loupeElement('loupeTorch')?.addEventListener('change', (event) => { void applyLoupeConstraint({ torch: event.target.checked }); });
  loupeElement('scanFilmType')?.addEventListener('change', (event) => {
    liveLoupe.scanFilm = SCAN_FILM_CHOICES.includes(event.target.value) ? event.target.value : 'auto';
    writeLoupeChoice('scanFilm', liveLoupe.scanFilm);
    // The live view converts as the new film from its next frame.
    liveLoupe.recipe = null;
    liveLoupe.wake?.();
  });
  loupeElement('loupePeaking')?.addEventListener('change', (event) => {
    liveLoupe.peaking = event.target.checked;
    writeLoupeChoice('peaking', liveLoupe.peaking ? '1' : '');
  });
  loupeElement('loupeRaw')?.addEventListener('change', (event) => {
    liveLoupe.view = event.target.checked ? 'raw' : 'converted';
    const overlay = loupeElement('loupeOverlay');
    if (overlay) overlay.dataset.view = liveLoupe.view;
    if (liveLoupe.view === 'converted') liveLoupe.wake?.();
  });
  loupeElement('loupeOverlay')?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeLoupe();
    }
  });
  window.addEventListener('pagehide', stopLoupeStream);

  let hotFolder = null, hotFolderUnlisten = null, hotFolderEpoch = 0, hotFolderQuiet = null;
  // The arrivals that have been matched to each other.
  let hotFolderMatched = new WeakSet();
  // The folder of the last watch, which the shell remembers across launches: watched again without the picker.
  let hotFolderRemembered = null;
  let hotFolderImports = Promise.resolve();
  // Arrivals read but not yet queued, and the timer that queues them as one
  // batch (#247): the sampler emits a whole folder scan within milliseconds.
  let hotFolderBatch = [], hotFolderBatchTimer = null;
  // Where each arrival lives in the watched folder (a discarded scan is moved to the Trash from there).
  const hotFolderPaths = new WeakMap();
  const HOT_FOLDER_BATCH_MS = 1000;
  async function stopHotFolder() {
    hotFolderEpoch++; hotFolder = null; hotFolderMatched = new WeakSet();
    clearTimeout(hotFolderQuiet); hotFolderQuiet = null;
    watchRollSamples.clear();
    hotFolderBatch = []; clearTimeout(hotFolderBatchTimer); hotFolderBatchTimer = null;
    if (hotFolderUnlisten) { hotFolderUnlisten(); hotFolderUnlisten = null; }
    if (isTauriRuntime()) await window.__TAURI__.core.invoke('stop_watch_import_folder');
    updateHotFolderUI();
  }
  const folderName = path => path.split(/[\\/]/).filter(Boolean).pop() || path;
  // The person ends a watch, and the photos stay: what has not been matched yet is matched now.
  function endHotFolder() {
    if (hotFolderQuiet !== null) matchHotFolderRoll();
    return stopHotFolder();
  }
  function updateHotFolderUI() {
    const button = document.getElementById('studioWatchFolder');
    if (!button) return;
    button.textContent = hotFolder ? getInterpolatedText('watchFolderActive', { folder: folderName(hotFolder.path) }, `Stop watching ${hotFolder.path}`)
      : hotFolderRemembered ? getInterpolatedText('watchFolderResume', { folder: folderName(hotFolderRemembered) }, `Watch “${folderName(hotFolderRemembered)}”`)
      : getLocalizedText('watchFolder', 'Watch a folder…');
    const change = document.getElementById('studioWatchChange');
    if (change) {
      change.hidden = Boolean(hotFolder) || !hotFolderRemembered;
      change.textContent = getLocalizedText('watchFolderChange', 'Another folder…');
    }
  }
  // One stable file of the watched folder: read it (unless its name and
  // size are already queued or read for this batch) and hold it for the
  // batch that is queued a second after the last arrival.
  function receiveHotFolderArrival(payload, epoch) {
    hotFolderImports = hotFolderImports.then(async () => {
      if (epoch !== hotFolderEpoch || payload.session !== hotFolder?.session) return;
      if (hotFolderHas(payload.name, payload.size)) return;
      const file = await readDesktopImportFile(payload, window.__TAURI__.core.invoke, () => epoch === hotFolderEpoch);
      if (epoch !== hotFolderEpoch || hotFolderHas(file.name, file.size)) return;
      hotFolderPaths.set(file, payload.path);
      hotFolderBatch.push({ file, session: payload.session });
      clearTimeout(hotFolderBatchTimer);
      // A tethered camera's photo comes alone and whole: no batch to wait for.
      hotFolderBatchTimer = setTimeout(() => queueHotFolderBatch(epoch), payload.tethered ? 0 : HOT_FOLDER_BATCH_MS);
    }).catch(error => { console.warn('Hot folder import failed:', error); showToast(getLocalizedText('watchFolderFailed', 'Could not import the new file.')); });
  }

  function hotFolderHas(name, size) {
    return state.fileQueue.some(item => item.file.name === name && item.file.size === size)
      || hotFolderBatch.some(entry => entry.file.name === name && entry.file.size === size);
  }

  // Watch-folder arrivals take the normal import path (#247 part 4): one
  // addFilesToQueue call per batch, no conversion here. The first arrival
  // opens when nothing is open. Three or more at once, such as the photos the
  // folder already held, are measured as a roll like any other import. One
  // that comes alone gets its recipe from the light-table lane, at full
  // resolution from its one silent background decode (beginLaneTile), and
  // joins the roll as it grows.
  function queueHotFolderBatch(epoch) {
    hotFolderBatchTimer = null;
    const batch = hotFolderBatch;
    hotFolderBatch = [];
    if (epoch !== hotFolderEpoch || !batch.length) return;
    hotFolderImports = hotFolderImports.then(async () => {
      if (epoch !== hotFolderEpoch) return;
      // A folder lists its files in no order: by name, so that the first photo of a roll opens.
      const files = orderedFileIndices(batch).map(index => batch[index].file)
        .filter(file => !state.fileQueue.some(item => item.file.name === file.name && item.file.size === file.size));
      const imported = files.length ? addFilesToQueue(files, { importId: `watch:${batch[0].session}`, automaticRoll: false }) : [];
      if (!imported.length) return;
      if (imported.length >= 3 && !liveLoupe.scan) matchHotFolderRoll(imported);
      if (liveLoupe.scan) {
        applyScanFilm(imported);
        liveLoupe.scanItems.push(...imported);
        liveLoupe.scanPending.splice(0, imported.length);
        refreshScanStrip();
      }
      state.scanStation?.arrive?.(imported);
      showToast(imported.length === 1
        ? getInterpolatedText('watchFolderArrival', { name: imported[0].file.name }, `Imported ${imported[0].file.name}`)
        : getInterpolatedText('watchFolderArrivals', { count: String(imported.length) }, `Imported ${imported.length} files`));
      // Nothing open, or what is open was taken off the list (a discarded scan): open the arrival.
      if (!state.originalImageData || (state.loadedFile && !state.fileQueue.some((item) => item.file === state.loadedFile))) {
        await switchToFile(state.fileQueue.indexOf(imported[0]));
        noteHotFolderRecipe(imported[0]);
      }
    }).catch(error => { console.warn('Hot folder import failed:', error); showToast(getLocalizedText('watchFolderFailed', 'Could not import the new file.')); });
  }

  // What arrives in one watch is one roll, however slowly it comes: a camera brings a frame
  // every few seconds, a scanner one a minute. A photo counts once it has a recipe, or is
  // about to get it from a roll import (`batch`).
  function hotFolderRoll(batch = []) {
    return state.fileQueue.filter(item => hotFolder && item.importId === `watch:${hotFolder.session}`
      && (item.settings || automaticRollPendingItems.has(item) || batch.includes(item)) && !item.savedSettings && !item.userEdited);
  }

  // A watch-folder arrival's recipe is ready: the photo was opened, or the lane made it.
  function noteHotFolderRecipe(item) {
    if (hotFolder && item.importId === `watch:${hotFolder.session}`) scheduleHotFolderRoll();
  }

  // Every match measures the whole roll again. So it comes 2.5 s after the recipe that makes
  // three photos, or twice as many as were matched the last time, and else once nothing has
  // come for a while, or when the person ends the watch.
  function scheduleHotFolderRoll() {
    clearTimeout(hotFolderQuiet);
    hotFolderQuiet = null;
    const roll = hotFolderRoll(), fresh = roll.filter(item => !hotFolderMatched.has(item)).length;
    if (roll.length < 3 || !fresh) return;
    hotFolderQuiet = setTimeout(matchHotFolderRoll, 2 * fresh >= roll.length ? 2500 : 45_000);
  }
  function matchHotFolderRoll(batch) {
    clearTimeout(hotFolderQuiet);
    hotFolderQuiet = null;
    const roll = hotFolderRoll(batch);
    // Somebody wanted each of them on its own: so are those that come after.
    if (roll.some(item => item.onItsOwn && !item.settings?.rollFrame)) return;
    hotFolderMatched = new WeakSet(roll);
    scheduleAutomaticRollImport(roll, { prepared: true, again: true });
  }

  function mountHotFolderUI() {
    if (!hasPlatformCapability('watchFolder')) return;
    const button = document.createElement('button'); button.type = 'button'; button.id = 'studioWatchFolder';
    const change = document.createElement('button'); change.type = 'button'; change.id = 'studioWatchChange'; change.hidden = true;
    change.addEventListener('click', () => { void startHotFolder({ pick: true }); });
    const controls = document.createElement('div'); controls.id = 'studioWatchControls'; controls.append(button, change);
    void window.__TAURI__.core.invoke('remembered_import_folder').then((path) => { hotFolderRemembered = path || null; updateHotFolderUI(); }).catch(() => {});
    (state.originalImageData ? document.getElementById('studioScanGroup') : document.querySelector('.welcome-more'))?.append(controls); updateHotFolderUI();
    button.addEventListener('click', async () => {
      if (hotFolder) { await endHotFolder(); return; }
      await startHotFolder();
    });
  }
  // Asks for a folder and watches it; `hotFolder` stays null when the picker
  // is cancelled. Also the way a tethered camera gets the folder its photos
  // are written to (openTetherStream).
  // `scan`: a camera scan asks for it, and a folder of its own in Pictures
  // serves when none was chosen before, so no picker comes first.
  // `existing`: the photos that are in the folder already come too.
  async function startHotFolder({ pick = false, scan = false, existing = false } = {}) {
    if (hotFolder) return;
    const button = document.getElementById('studioWatchFolder');
    if (button) button.disabled = true;
    warmImportPipeline();
    try {
      const epoch = ++hotFolderEpoch;
      hotFolderUnlisten = await window.__TAURI__.event.listen('import-folder-file', ({ payload }) => receiveHotFolderArrival(payload, epoch));
      const importExisting = existing;
      // The remembered folder first; the picker when there is none, it is gone, or another one is wanted.
      if (!pick) hotFolder = await window.__TAURI__.core.invoke('watch_remembered_import_folder', { importExisting });
      if (!hotFolder && scan && !pick) hotFolder = await window.__TAURI__.core.invoke('watch_default_import_folder');
      const title = scan ? getLocalizedText('scanFolderPick', 'Choose a folder on this computer for the photos (not the camera)') : null;
      if (!hotFolder) hotFolder = await window.__TAURI__.core.invoke('watch_import_folder', { importExisting, title });
      if (hotFolder) hotFolderRemembered = hotFolder.path;
      if (!hotFolder && hotFolderUnlisten) { hotFolderUnlisten(); hotFolderUnlisten = null; }
      updateHotFolderUI();
      if (hotFolder && !scan && !existing) tellHotFolder();
    } catch (error) { await stopHotFolder(); console.warn('Folder watch failed:', error); showToast(getLocalizedText('watchFolderFailed', 'Could not watch this folder.')); }
    finally { if (button) button.disabled = false; }
  }

  // Says what happens from now on. What was in the folder before is offered here, once it
  // is known that there is something, and not as a choice to be made before.
  function tellHotFolder() {
    const folder = folderName(hotFolder.path), session = hotFolder.session, count = hotFolder.existing || 0;
    if (!count) {
      showToast(getInterpolatedText('watchFolderStarted', { folder }, `New photos in “${folder}” are added as they arrive.`));
      return;
    }
    showToast(getInterpolatedText('watchFolderHolds', { folder, count: String(count) }, `New photos in “${folder}” are added as they arrive. ${count} are there already.`), 9000, {
      action: { id: 'watch-existing', label: getLocalizedText('watchFolderTake', 'Add those too'), onClick: async () => {
        if (hotFolder?.session !== session) return;
        await stopHotFolder();
        await startHotFolder({ existing: true });
      } }
    });
  }

  function pauseLoupeRecipeRefresh(paused) {
    loupeRecipeRefreshPaused = Boolean(paused);
  }

  return {
    stopHotFolder, noteHotFolderRecipe, mountHotFolderUI, openPhoneScan, openScan,
    pauseLoupeRecipeRefresh, loupeDebugCounters
  };
}
