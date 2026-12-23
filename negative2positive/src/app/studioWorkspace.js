// The workspace around the photo: the bar on top, the grey card with its four parts and the
// roll below. The markup is in index.html; here it is wired to the editor and kept in step
// with its state by one flush.
import { exportSummary } from './exportControls.js';
import { isPrintModel } from '../silvercore/print/printLooks.js';
import { panelRelevance, inferSourceKind, RARE_PANELS } from './panelRelevance.js';
import { DEFAULT_FILE_LIST_SORT, normalizeFileListSort } from './fileListOrder.js';
import { createDiffedWriter, createCoalescedFlush } from './domWriter.js';
import { createPhotoSwitchPresentation, createPhotoSwitchVeil, syncPhotoSwitchFeedback } from './photoSwitchVeil.js';
import { mountStudioFrame } from './studioFrame.js';
import { isMac, keyLabel } from './shortcuts.js';
import { studioText } from './studioText.js';
import { interpolateText, splitName } from './textUtils.js';
import { frameAsks, frameNotice } from './reviewQueue.js';
import { isMonochromeFilm } from './filmTypeOverride.js';

export { studioText };

const TABS = ['expired', 'edit', 'composition', 'repair', 'conversion'];

// Elements the flush writes (or reads), looked up once at mount.
const STUDIO_SYNC_IDS = [
  'studioScanGroup', 'studioTab-expired', 'studioExpiredMode',
  'studioImportAutoCrop', 'studioAutoCrop', 'studioRestoreFrame', 'studioFilmBase',
  'studioCompositionHint', 'studioConfirmAnalysis', 'maskAreaBtn', 'studioAnalysisStatus', 'studioFrameNotice', 'studioColorControls', 'studioHistory',
  'studioExport', 'studioExportSummary', 'studioStatus', 'studioFilename', 'studioSelection', 'studioClearSelection',
  'studioScope', 'scopePhoto', 'scopeSome', 'scopeRoll', 'scopeNote', 'scopeHint', 'scopeMatch',
  'dustQuickBtn', 'exportZipBtn', 'exportSingleBtn', 'exportAllBtn', 'undoBtn', 'redoBtn', 'studioRetry',
  'studioResetAll', 'studioRestart', 'exportSprocketBtn', 'studioExportBorder', 'studioSaveProject',
  'studioOpenProject', 'studioRestoreProject', 'studioWelcomeRestore', 'studioWelcomeRestoreBtn', 'studioMergeMenu', 'studioMergeAverage',
  'studioMergeHdr', 'studioSplitScans', 'studioNewSession', 'studioAdd', 'studioLoupe', 'studioScan', 'studioMenuScan',
  'stageHint', 'stageHintText', 'exportBtn', 'filmSettingsSection', 'studioCrop', 'cropTitle', 'cropHint', 'cropAngleField', 'cropLineHint', 'cropWholeBtn',
  'studioPhotoSwitchFeedback', 'studioPhotoSwitchMessage', 'studioPhotoSwitchHint', 'canvasContainer',
  'previewToolbar', 'canvasTransformWrapper', 'studioBorderPreviewOff', 'sprocketPreviewBtn',
  'studioColorCorrect', 'studioColorCorrectStatus', 'studioDetail', 'studioShowDetail', 'studioDetailHint',
];
// Shown once a photo is converted, hidden before.
const STUDIO_STEP3_SECTIONS = ['toneSection', 'colorSection', 'cmySection', 'additionalSection', 'consoleSection',
  'aiBrushSection', 'dustRemovalSection', 'advancedSection', 'enlargerSection', 'testStripSection', 'paperSection',
  'dodgeBurnSection', 'flatFieldSection', 'labMatchSection', 'metadataSection', 'recipeSection', 'expiredSection'];

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* a private window keeps nothing */ } },
};

// The sort control changes list order only. Synchronizing its state never dispatches change, so
// language and processing updates cannot reorder the roll or start photo activation.
export function createPhotoSortControl({ select, onSortFiles }) {
  select.value = DEFAULT_FILE_LIST_SORT;
  select.addEventListener('change', () => {
    if (!select.disabled) onSortFiles?.(normalizeFileListSort(select.value));
  });
  return {
    // Writes only what differs; returns the number of writes.
    sync({ state, busy, photoSwitching, exportLocked }) {
      let writes = 0;
      const value = normalizeFileListSort(state.fileListSort);
      if (select.value !== value) { select.value = value; writes++; }
      const disabled = !state.fileQueue.length || Boolean(state.cropping || exportLocked || (busy && !photoSwitching));
      if (select.disabled !== disabled) { select.disabled = disabled; writes++; }
      return writes;
    },
  };
}

// The menus close on Escape and on a press anywhere else.
function mountMenus(menus) {
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    for (const menu of menus) {
      if (menu.open && menu.contains(document.activeElement)) menu.querySelector('summary').focus();
      menu.open = false;
    }
  });
  document.addEventListener('click', event => {
    for (const menu of menus) if (!menu.contains(event.target)) menu.open = false;
  });
}

// With nothing open, and room for them, the site's links and the languages stand in the bar on
// top. With a photo open the bar is for work and they wait in the menu, as they do on a phone.
// The phone app keeps the store's rules: no links to other shops and downloads.
function createHeaderLinks($, body) {
  const nav = $('studioPublicLinks');
  const menu = $('studioMenuLinks');
  const languages = nav.querySelector('.lang-selector');
  const links = [...nav.children].filter(node => node !== languages);
  const mobileShell = document.documentElement.classList.contains('shell-mobile');
  const narrow = window.matchMedia?.('(max-width: 1000px)');
  let placed = null;
  const place = () => {
    const inMenu = body.classList.contains('studio-loaded') || mobileShell || Boolean(narrow?.matches);
    if (placed === inMenu) return false;
    placed = inMenu;
    if (!mobileShell) (inMenu ? menu : nav).append(...links);
    (inMenu ? $('studioLanguages') : nav).append(languages);
    return true;
  };
  narrow?.addEventListener?.('change', place);
  place();
  return { place };
}

// The drawers a person leaves open are open the next time.
function rememberDrawers(panel) {
  const KEY = 'nc_open_drawers_v1';
  const open = new Set((store.get(KEY) || '').split(' ').filter(Boolean));
  for (const drawer of panel.querySelectorAll('.studio-drawer')) {
    if (open.has(drawer.id)) drawer.open = true;
    drawer.addEventListener('toggle', () => {
      if (drawer.open === open.has(drawer.id)) return;
      if (drawer.open) open.add(drawer.id); else open.delete(drawer.id);
      store.set(KEY, [...open].join(' '));
    });
  }
}

export function mountStudioWorkspace({ getState, getLanguage, isExportLocked, isCropAreaDetecting = () => false, aiModelFailed = () => false, onTabSelect = () => {}, scope, onMatch, onStyle, onReset, onResetAll, onRestart, onNewSession, onAdd = () => {}, onSortFiles, onRetry, onConfirm, onExportBorder, onFloatLab, onAutoCrop, onRestoreFrame, onConfirmAnalysis, onSplitScans, onSplitRoll, picturesTogether = () => null, onMergeShots, onLoupe, onScan, onFind, onSaveProject, onOpenProject, onRestoreProject, onExpiredMode, onColorCorrect = () => {}, hiddenDetail = () => null, onShowDetail = () => {} }) {
  const $ = id => document.getElementById(id);
  const t = key => (studioText[getLanguage()] || studioText.en)[key];
  const body = document.body;
  // Every write to the chrome goes through this, so a flush with nothing to change touches no DOM.
  const writer = createDiffedWriter();
  const set = writer.set;
  // A compact screen (a phone in any shell, a short window) opens with Photos
  // collapsed so the photo gets the room; Photos expands the strip on demand.
  if (window.matchMedia?.('(max-width: 700px), (max-height: 540px)').matches) {
    body.classList.add('studio-strip-hidden');
  }
  const frame = mountStudioFrame();
  const touch = Boolean(window.matchMedia?.('(hover: none) and (pointer: coarse)').matches);
  const hasCamera = typeof navigator.mediaDevices?.getUserMedia === 'function';

  // ---- The bar on top ----
  const headerLinks = createHeaderLinks($, body);
  const menu = $('studioMenu');
  mountMenus([menu]);
  const press = (id, action) => $(id).addEventListener('click', action);
  const pressAndClose = (id, action) => press(id, () => { menu.open = false; action(); });
  press('studioAdd', () => onAdd());
  press('studioScan', () => onScan?.());
  pressAndClose('studioLoupe', () => onLoupe?.());
  pressAndClose('studioFind', () => onFind?.());
  pressAndClose('studioExpiredMode', () => onExpiredMode?.());
  // Closed photos can be opened again as they were; where they cannot, this asks first.
  pressAndClose('studioNewSession', async () => {
    if (!getState().mobileRecoveryEnabled || !getState().originalImageData || await onConfirm(t('newConfirm'))) onNewSession();
  });
  $('studioLoupe').hidden = !hasCamera;
  menu.querySelector('.shortcut').dataset.key = keyLabel('mod+k', { language: getLanguage() });
  for (const id of ['studioImportAutoCrop', 'studioAutoCrop']) {
    $(id).addEventListener('change', event => onAutoCrop(event.target.checked));
  }

  // Professional tools: the switch in the menu, off for a new visitor.
  const PANELS_KEY = 'nc_advanced_panels_v1';
  let advancedPanels = store.get(PANELS_KEY) === 'on' || (!store.get(PANELS_KEY) && store.get('nc_paradigm_v1') === 'enlarger');
  const advancedInput = $('studioAdvancedPanels');
  advancedInput.addEventListener('change', event => {
    advancedPanels = event.target.checked;
    store.set(PANELS_KEY, advancedPanels ? 'on' : 'off');
    applyPanelRelevance(getState());
  });
  const relevanceNodes = new Map();
  const asked = new Set();
  const relevanceNode = id => {
    if (!relevanceNodes.get(id)) relevanceNodes.set(id, $(id));
    return relevanceNodes.get(id);
  };
  function applyPanelRelevance(state) {
    set(advancedInput, 'checked', advancedPanels);
    const visible = panelRelevance({
      filmType: state.filmType, positiveMode: state.positiveMode, monochrome: isMonochromeFilm(state),
      expiredEnabled: state.expiredEnabled || state.expiredSession,
      sourceKind: inferSourceKind({ ...state.loadedFile, name: state.loadedFile?.name, type: state.loadedFile?.type, make: state.rawMetadata?.cameraMaker, model: state.rawMetadata?.cameraModel }),
      fileCount: state.fileQueue.length, hasRebate: state.filmEdge?.found || state.sprocketPreviewEnabled || state.exportSprocketHolesEnabled,
      earlierModel: state.filmType === 'positive' || !isPrintModel(state.coreColorModel), scannerProfile: state.coreEnhancedProfile !== 'none',
    }, { advanced: advancedPanels, asked, active: {
      coreTintControl: Boolean(state.coreTint), coreCyanControl: Boolean(state.coreCyan), coreSaturationControl: state.coreSaturation !== 100,
      studioFlatField: Boolean(state.flatFieldId || Object.keys(state.flatFields || {}).length),
      studioLabMatch: Boolean(state.look), paperSection: state.corePaper && state.corePaper !== 'none',
      enlargerSection: state.controlParadigm === 'enlarger',
      colorSection: state.coreWbMode !== 'auto' || state.corePreSaturation !== 100,
      additionalSection: Boolean(state.cyan || state.magenta || state.yellow),
      studioConsole: Boolean(state.cyan || state.magenta || state.yellow),
      studioDodgeBurn: Boolean(state.localExposure?.strokes?.length),
      studioTestStrip: Boolean(relevanceNode('testStripTiles')?.children.length),
      studioAiModel: aiModelFailed(),
      studioEngine: state.coreCurvePrecision !== 'auto' || state.coreUseWebGL === false || state.coreBorderBuffer !== 10,
    } });
    for (const [id, show] of Object.entries(visible)) set(relevanceNode(id), 'hidden', !show);
  }

  // ---- Export ----
  press('openFloatLab', () => {
    if (isExportLocked()) return;
    $('exportDropdownMenu').classList.remove('show');
    onFloatLab?.();
  });
  // A setting is chosen without closing the menu it is in.
  for (const part of ['studioExportSettings', 'studioExportMore']) {
    $(part).addEventListener('click', event => {
      if (!event.target.closest('.export-dropdown-item')) event.stopPropagation();
    });
  }
  $('studioExportBorder').closest('label').addEventListener('click', event => event.stopPropagation());
  $('studioExportBorder').addEventListener('change', event => onExportBorder(event.target.checked));

  // ---- The first screen ----
  if (touch) $('welcomeText').dataset.studio = 'subtitleTouch';
  $('uploadLoupeBtn').hidden = !(touch && hasCamera);
  press('uploadLoupeBtn', () => onLoupe?.());
  // The recovery copy's way back from the empty workspace, where a restarted page (a crash, an
  // iOS memory kill) lands: the roll's own menu, which also offers it, only shows with photos.
  press('studioWelcomeRestoreBtn', () => onRestoreProject?.({ pickOriginals: true }));

  // ---- The grey card ----
  const panel = $('controlsPanel');
  const tabs = $('studioTabs');
  const panes = Object.fromEntries(TABS.map(key => [key, $(`studioPane-${key}`)]));
  const tabButtons = Object.fromEntries(TABS.map(key => [key, $(`studioTab-${key}`)]));
  let activeTab = 'edit';
  let scheduler = null;
  function selectTab(key) {
    activeTab = key;
    for (const name of TABS) {
      panes[name].hidden = name !== key;
      tabButtons[name].setAttribute('aria-selected', String(name === key));
      tabButtons[name].tabIndex = name === key ? 0 : -1;
    }
    onTabSelect(key);
    scheduler?.sync();
  }
  for (const key of TABS) tabButtons[key].addEventListener('click', () => selectTab(key));
  tabs.addEventListener('keydown', event => {
    const keys = TABS.filter(key => !tabButtons[key].hidden);
    let index = Math.max(0, keys.indexOf(activeTab));
    if (event.key === 'ArrowRight') index = (index + 1) % keys.length;
    else if (event.key === 'ArrowLeft') index = (index + keys.length - 1) % keys.length;
    else if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = keys.length - 1;
    else return;
    event.preventDefault();
    selectTab(keys[index]);
    tabButtons[keys[index]].focus();
  });
  rememberDrawers(panel);
  for (const id of RARE_PANELS) relevanceNode(id).dataset.rare = '';
  // Brings a control into view, whichever part of the card or drawer it is in.
  function reveal(target) {
    const element = typeof target === 'string' ? $(target) : target;
    if (!element) return null;
    const rare = element.closest('[data-rare]');
    if (rare) {
      asked.add(rare.id);
      applyPanelRelevance(getState());
    }
    const pane = element.closest('.studio-pane');
    if (pane) {
      showControls(true);
      selectTab(TABS.find(key => panes[key] === pane));
    }
    for (let node = element; node; node = node.parentElement) {
      if (node.tagName === 'DETAILS') node.open = true;
    }
    element.scrollIntoView({ block: 'center' });
    return element;
  }
  const basic = $('studioBasic');
  const lookButtons = [...basic.querySelectorAll('[data-model]')];
  for (const button of lookButtons) button.addEventListener('click', () => onStyle(button.dataset.model));
  press('studioReset', onReset);
  press('studioColorCorrect', () => onColorCorrect());
  press('studioShowDetail', () => onShowDetail());
  press('studioRestoreFrame', onRestoreFrame);
  press('studioConfirmAnalysis', onConfirmAnalysis);
  press('studioRetry', onRetry);
  press('studioResetAll', onResetAll);
  press('studioRestart', async () => { if (await onConfirm(t('restartConfirm'))) onRestart(); });
  const proxies = [...document.querySelectorAll('[data-studio-proxy]')].map(button => [button, $(button.dataset.studioProxy)]);
  for (const [button, source] of proxies) button.addEventListener('click', () => source.click());

  // ---- The print ----
  // The film border preview holds for every photo until it is turned off, from a drawer that may
  // no longer be open: the viewer names it while it is on.
  press('studioBorderPreviewOff', () => $('sprocketPreviewBtn').click());
  press('studioFrameNotice', () => {
    if (node.studioFrameNotice.dataset.status === 'pictures') { onSplitRoll(); return; }
    reveal(panes.composition.firstElementChild);
    tabButtons.composition.focus();
  });
  const veil = createPhotoSwitchVeil();
  const photoSwitchPresentation = createPhotoSwitchPresentation(veil, { label: () => t('provisionalPreview') });
  $('canvasContainer').append(veil);

  // ---- The roll ----
  const strip = $('studioFilmstrip');
  const photoSort = createPhotoSortControl({ select: $('studioPhotoSort'), onSortFiles });
  const splitTrim = $('studioSplitTrim');
  splitTrim.addEventListener('input', () => { splitTrim.nextElementSibling.value = splitTrim.value + '%'; });
  pressAndClose('studioSplitScans', () => onSplitScans?.({ trim: Number(splitTrim.value) / 100, develop: $('studioSplitDevelop').checked }));
  pressAndClose('studioMergeAverage', () => onMergeShots?.('average'));
  pressAndClose('studioMergeHdr', () => onMergeShots?.('hdr'));
  pressAndClose('studioSaveProject', () => onSaveProject?.());
  pressAndClose('studioOpenProject', () => onOpenProject?.());
  pressAndClose('studioRestoreProject', () => onRestoreProject?.());

  // ---- Whom an edit is for ----
  press('scopePhoto', () => scope.clear());
  press('studioClearSelection', () => scope.clear());
  press('scopeRoll', () => scope.all());
  press('scopeMatch', () => onMatch(activeTab === 'composition' ? 'crop' : 'colour'));

  // ---- Layout ----
  const togglePanel = $('studioTogglePanel');
  const toggleStrip = $('studioToggleStrip');
  const toggleSheet = $('studioToggleLightTable');
  const sheetLabel = toggleSheet.querySelector('[data-studio]');
  const list = $('fileListItems');
  // Layout changes need no event: main.js observes the elements whose size
  // matters (viewer, histogram, curve).
  function syncLayout() {
    const state = getState();
    const photos = state.fileQueue.length;
    // One photo is no roll to look at, and framing needs the print.
    if (photos < 2 || state.cropping) body.classList.remove('studio-lighttable');
    const sheet = body.classList.contains('studio-lighttable');
    // Its card holds what a crop is made with.
    const panelHidden = body.classList.contains('studio-panel-hidden') && !state.cropping;
    const stripHidden = body.classList.contains('studio-strip-hidden');
    set(panel, 'hidden', panelHidden);
    const panelText = t(panelHidden ? 'showPanel' : 'hidePanel');
    set(togglePanel, 'title', panelText);
    set(togglePanel, '@aria-label', panelText);
    set(togglePanel, '@aria-expanded', String(!panelHidden));
    set(toggleStrip, '@aria-expanded', String(!stripHidden));
    set(toggleStrip, 'title', t(stripHidden ? 'showStrip' : 'hideStrip'));
    set(toggleSheet, 'hidden', photos < 2);
    set(toggleSheet, '@aria-pressed', String(sheet));
    const sheetText = t(sheet ? 'photoView' : 'lightTable');
    set(toggleSheet, 'title', t(sheet ? 'photoView' : 'lightTableHint'));
    set(toggleSheet, '@aria-label', sheetText);
    set(sheetLabel, 'dataset.studio', sheet ? 'photoView' : 'lightTable');
    set(sheetLabel, 'textContent', sheetText);
    frame.sync({ photos, bare: panelHidden, sheet });
  }
  // The whole roll as one contact sheet in the place of the print, or the print again.
  function showRoll(on = !body.classList.contains('studio-lighttable')) {
    if (getState().cropping) return;
    body.classList.toggle('studio-lighttable', on);
    if (on) body.classList.remove('studio-strip-hidden');
    syncLayout();
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  // Nothing but the print: the controls and the roll beside it step aside.
  function showControls(on = body.classList.contains('studio-panel-hidden')) {
    if (getState().cropping) return;
    body.classList.toggle('studio-panel-hidden', !on);
    syncLayout();
  }
  toggleSheet.addEventListener('click', () => showRoll());
  togglePanel.addEventListener('click', () => showControls());
  toggleStrip.addEventListener('click', () => {
    if (!body.classList.toggle('studio-strip-hidden')) {
      syncLayout();
      list.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    } else syncLayout();
  });
  selectTab('edit');

  // Everything the flush writes, resolved once.
  const node = Object.fromEntries(STUDIO_SYNC_IDS.map(id => [id, $(id)]));
  const importActions = document.querySelector('.welcome-more');
  const sectionNodes = STUDIO_STEP3_SECTIONS.map(id => $(id));
  // syncPhotoSwitchFeedback's view of the document, with the cached lookups.
  const feedbackDocument = {
    body,
    getElementById: id => node[id] || $(id),
    querySelectorAll: selector => document.querySelectorAll(selector),
    createElement: tag => document.createElement(tag),
  };
  // Collected again when the language changes, which is when setLanguage may have rewritten
  // the markup.
  let studioNodes = [];
  let labelledNodes = [];
  let studioNodesLanguage = null;
  // Filmstrip rows are reconciled only when the switch target, the current
  // photo, the rendered rows (markRowsChanged) or the language changed.
  let rowsVersion = 0;
  let rowsKey = [];
  let rowWalks = 0;
  let lastFlushWrites = 0;

  function flushNow() {
    const state = getState();
    const language = getLanguage();
    if (language !== studioNodesLanguage) {
      studioNodes = [...document.querySelectorAll('[data-studio]')];
      labelledNodes = [...document.querySelectorAll('[data-studio-label]')];
      studioNodesLanguage = language;
    }
    const loaded = Boolean(state.originalImageData);
    const ready = loaded && state.currentStep >= 3 && Boolean(state.processedImageData);
    // The desktop hot-folder controls are created after mount.
    const watcher = node.studioWatchControls || (node.studioWatchControls = $('studioWatchControls'));
    const watchParent = loaded ? node.studioScanGroup : importActions;
    if (watcher && watcher.parentElement !== watchParent) { watchParent.append(watcher); writer.counters.writes++; }
    set(body, '.studio-loaded', loaded);
    if (headerLinks.place()) writer.counters.writes++;
    set(body, '.studio-ready', ready);
    for (const element of studioNodes) set(element, 'textContent', t(element.dataset.studio));
    for (const element of labelledNodes) {
      set(element, '@aria-label', t(element.dataset.studioLabel));
      if (element.title) set(element, 'title', t(element.dataset.studioLabel));
    }
    // The tab belongs to the explicit session: outside it the rescue is the
    // Print pane's colour correction switch, which needs no tab of its own.
    const expiredFlow = Boolean(state.expiredSession);
    set(body, '.studio-expired', expiredFlow);
    set(node['studioTab-expired'], 'hidden', !expiredFlow);
    if (!expiredFlow && activeTab === 'expired') selectTab('edit');
    set(node.studioExpiredMode, 'textContent', t(state.expiredSession ? 'expiredModeOff' : 'expiredModeOn'));
    set(node.studioExpiredMode, '@aria-pressed', String(Boolean(state.expiredSession)));
    const photoSwitching = body.dataset.photoSwitching === 'true';
    const target = photoSwitching && state.fileQueue.includes(state.photoSwitchTarget) ? state.photoSwitchTarget : null;
    const nextRowsKey = [target, state.currentFileIndex, rowsVersion, language];
    const rows = nextRowsKey.some((value, index) => value !== rowsKey[index]);
    rowsKey = nextRowsKey;
    if (rows) rowWalks++;
    const switching = syncPhotoSwitchFeedback({ state, document: feedbackDocument, text: t, rows, set, presentation: photoSwitchPresentation });
    // A RAW import opens through the veil before anything is decoded: lay
    // the viewer and filmstrip out instead of the empty state.
    set(body, '.studio-opening', !loaded && Boolean(switching));
    const busy = body.dataset.studioBusy === 'true' || Boolean(switching);
    const locked = busy || state.cropping || isExportLocked();
    for (const id of ['studioImportAutoCrop', 'studioAutoCrop']) set(node[id], 'checked', Boolean(state.autoFrame.onImport));
    set(node.studioCompositionHint, 'textContent', t(state.autoFrame.onImport ? 'compositionHint' : 'compositionHintWhole'));
    set(node.studioRestoreFrame, 'disabled', !loaded || locked || !(state.cropRegion || state.rotationAngle % 90 || scope.active));
    const frameMeta = state.autoFrame.lastDiagnostics;
    // The provisional positive is shown while the frame detection finishes.
    const detecting = body.dataset.studioDetecting;
    // So is the one Apply Crop converts with the crop-area detection's miss
    // outcome (#245): until that detection ends, the outcome is not a
    // request to confirm the image area (R1-148).
    const areaDetecting = isCropAreaDetecting();
    const frameDetecting = detecting === 'frame' || areaDetecting;
    const areaReview = Boolean(frameMeta?.analysisNeedsReview) && frameAsks(frameMeta) && !areaDetecting;
    // A photo restored without its original (#249) rebuilds it for a tool.
    const preparing = body.dataset.studioPreparing === 'original';
    set(node.studioConfirmAnalysis, 'disabled', !loaded || locked || state.cropping || busy);
    set(node.maskAreaBtn, 'disabled', !loaded || locked || state.cropping || busy);
    set(node.studioAnalysisStatus, 'textContent', t(areaReview ? 'analysisReview' : 'analysisHint'));
    const pictures = picturesTogether(state.fileQueue[state.currentFileIndex]);
    const notice = switching || !ready || state.samplingMode ? null
      : frameNotice(frameMeta, { preparing, detecting: frameDetecting, pictures, reviewed: state.reviewed });
    set(node.studioFrameNotice, 'hidden', !notice?.key);
    if (notice) set(node.studioFrameNotice, 'dataset.status', notice.status);
    if (notice?.key) {
      set(node.studioFrameNotice, 'textContent', t(notice.key));
      set(node.studioFrameNotice, 'title', notice.status === 'pictures' ? interpolateText(t('splitOffer'), { count: pictures.length }) : t(notice.key));
    }
    set(node.studioFrameNotice, 'disabled', Boolean(state.cropping || busy));
    set(node.studioBorderPreviewOff, 'hidden', !loaded || !state.sprocketPreviewEnabled || Boolean(state.cropping));
    set(node.studioBorderPreviewOff, 'disabled', Boolean(busy || node.sprocketPreviewBtn?.disabled));
    // Only a colour negative has a mask to take off.
    set(node.studioFilmBase, 'hidden', state.filmType !== 'color');
    set(panel, 'inert', busy);
    // The toolbar (rotate, mirror, crop) and the brushes and samplers on the
    // photo edit it too, outside the panel: a photo's detection tail shows
    // it with no overlay over them. The container keeps zoom, pan and a
    // drop, which supersedes the photo as the filmstrip does.
    set(node.previewToolbar, 'inert', busy);
    set(node.canvasTransformWrapper, 'inert', busy);
    // Photo activation locks editing, not navigation: rapid browsing must
    // be able to supersede a slow decode, or the detection tail of a photo
    // already on screen, without touching the old photo.
    const navigable = body.dataset.photoSwitching === 'true' || Boolean(detecting);
    set(strip, 'inert', busy && !navigable);
    // One photo is no roll: the room is the print's.
    set(strip, 'hidden', state.fileQueue.length < 2);
    writer.counters.writes += photoSort.sync({ state, busy, photoSwitching: navigable, exportLocked: isExportLocked() });
    syncLayout();
    set(node.studioColorControls, 'disabled', Boolean(!ready || busy || state.cropping));
    set(node.studioHistory, 'hidden', !loaded);
    set(node.studioHistory, 'inert', busy);
    set(node.studioExport, 'hidden', !loaded);
    // Only the viewer-local live region announces a pending activation, so
    // assistive technology does not read two competing progress messages.
    set(node.studioStatus, '@aria-live', switching ? 'off' : 'polite');
    const pick = state.samplingMode ? t(state.samplingMode === 'filmBase' ? 'baseSampleHint' : 'sampleHint') : '';
    set(node.stageHint, 'hidden', !pick);
    if (pick) set(node.stageHintText, 'textContent', pick);
    set(node.studioStatus, 'textContent', pick ? pick
      : switching?.message || t(busy ? 'processing' : ready ? 'ready' : loaded ? 'failed' : 'empty'));
    // Which message it is, for the layout (workspace.css): only "ready" gives up its place.
    set(node.studioStatus, 'dataset.state', state.samplingMode ? 'sampling' : switching ? 'switching'
      : busy ? 'busy' : ready ? 'ready' : loaded ? 'failed' : 'empty');
    const [nameStart, nameEnd] = splitName(switching?.item.file.name || state.loadedFile?.name);
    set(node.studioFilename.firstElementChild, 'textContent', nameStart);
    set(node.studioFilename.lastElementChild, 'textContent', nameEnd);

    // The roll, and whom an edit is for (editScope.js).
    const total = state.fileQueue.length;
    const picking = scope.active, whole = scope.whole;
    const count = state.fileQueue.filter(item => item.selected).length;
    const counted = (key, number = count) => interpolateText(t(key), { count: number });
    set(body, '.studio-picking', picking);
    set(node.studioSelection, 'textContent', picking ? counted('selected') : counted('allPhotos', scope.available));
    set(node.studioClearSelection, 'hidden', !picking);
    set(node.studioScope, 'hidden', total < 2);
    set(node.studioScope, 'inert', Boolean(locked));
    set(node.scopePhoto, '@aria-pressed', String(!picking));
    set(node.scopeSome, 'hidden', !picking || whole);
    set(node.scopeSome, '@aria-pressed', String(picking && !whole));
    set(node.scopeSome, 'textContent', counted('scopeSome'));
    set(node.scopeRoll, '@aria-pressed', String(whole));
    set(node.scopeRoll, 'textContent', counted('scopeRoll', scope.available));
    const framing = activeTab === 'composition';
    set(node.scopeNote, 'hidden', !picking);
    set(node.scopeHint, 'textContent', counted('scopeHint'));
    set(node.scopeMatch, 'textContent', t(framing ? 'scopeMatchCrop' : 'scopeMatch'));
    set(node.scopeMatch, 'title', t(framing ? 'scopeMatchCropHint' : 'scopeMatchHint'));
    set(node.scopeMatch, 'disabled', !ready);

    // The colour correction: pressed while the open photo has it.
    const corrected = ready && Boolean(state.expiredEnabled);
    set(node.studioColorCorrect, 'disabled', Boolean(!ready || locked));
    set(node.studioColorCorrect, '@aria-pressed', String(corrected));
    set(node.studioColorCorrectStatus, 'hidden', !corrected || !state.expiredAnalysis);
    // Detail that does not show: a switch on the photos that have it.
    const detail = ready ? hiddenDetail() : null;
    set(node.studioDetail, 'hidden', !detail);
    if (detail) {
      set(node.studioShowDetail, 'disabled', Boolean(locked));
      set(node.studioShowDetail, '@aria-pressed', String(detail.on));
      set(node.studioDetailHint, 'textContent', t(detail.on ? 'detailShown' : { bright: 'detailBright', dark: 'detailDark', both: 'detailBoth' }[detail.gain]));
    }
    set(node.dustQuickBtn, 'disabled', Boolean(!ready || locked));
    set(node.exportZipBtn, 'hidden', total < 2);
    set(node.exportZipBtn, 'textContent', counted(picking && !whole ? 'exportSelected' : 'exportAll'));
    set(node.exportSingleBtn, 'textContent', t(state.exportFormat === 'dng' ? 'exportCurrentDng' : 'exportCurrent'));
    set(node.exportAllBtn, 'textContent', counted('exportIndividual'));
    set(node.studioRetry, 'disabled', Boolean(!loaded || busy || state.cropping));
    set(node.studioResetAll, 'disabled', Boolean(!ready || locked));
    set(node.studioRestart, 'disabled', Boolean(!loaded || locked));
    set(node.exportSprocketBtn, 'disabled', Boolean(!ready || locked || state.exportFormat === 'dng'));
    set(node.studioExportSummary, 'textContent', exportSummary(state));
    set(node.studioExportBorder, 'checked', Boolean(state.exportSprocketHolesEnabled));
    set(node.studioExportBorder, 'disabled', Boolean(!ready || locked));
    set(node.studioSaveProject, 'disabled', Boolean(locked || !total));
    set(node.studioOpenProject, 'disabled', Boolean(locked));
    set(node.studioRestoreProject, 'hidden', !state.projectRecoveryAvailable);
    set(node.studioWelcomeRestore, 'hidden', !state.projectRecoveryAvailable || state.fileQueue.length > 0);
    set(node.studioWelcomeRestoreBtn, 'disabled', Boolean(locked || state.mobileRecoveryRestoring));
    set(node.studioMergeMenu, 'hidden', total < 2);
    const mergeable = !locked && picking && count <= 5;
    set(node.studioMergeAverage, 'disabled', !mergeable);
    set(node.studioMergeHdr, 'disabled', !mergeable);
    const scans = state.fileQueue.filter(item => item.selected && !item.scanCell).length;
    set(node.studioSplitScans, 'disabled', Boolean(locked || !scans));
    set(node.studioSplitScans, 'textContent', counted('splitScans', scans));
    set(node.studioNewSession, 'hidden', !total);
    set(node.studioNewSession, 'disabled', Boolean(locked));
    set(node.studioAdd, 'disabled', Boolean(locked));
    set(node.studioLoupe, 'disabled', Boolean(locked));
    set(node.studioLoupe, 'title', t('loupeHint'));
    for (const button of [node.studioScan, node.studioMenuScan]) {
      set(button, 'disabled', Boolean(locked));
      set(button, 'title', t('scanHint'));
    }
    for (const button of [togglePanel, toggleStrip, toggleSheet]) set(button, 'disabled', Boolean(state.cropping));
    set(body, '.studio-cropping', Boolean(state.cropping));
    set(node.studioCrop, 'hidden', !state.cropping);
    const measuring = Boolean(state.cropping && state.cropDraft?.analysisOnly);
    set(body, '.studio-measuring', measuring);
    if (state.cropping) {
      set(node.cropTitle, 'dataset.studio', measuring ? 'confirmAnalysis' : 'cropTitle');
      set(node.cropHint, 'dataset.studio', measuring ? 'analysisHint' : 'cropHint');
      for (const part of [node.cropTitle, node.cropHint]) set(part, 'textContent', t(part.dataset.studio));
      for (const part of [node.cropAngleField, node.cropWholeBtn]) set(part, 'hidden', measuring);
      set(node.cropLineHint, 'hidden', touch);
      set(node.cropLineHint, 'textContent', interpolateText(t('cropLineHint'), { key: isMac() ? '⌘' : 'Ctrl' }));
    }
    for (const [button, source] of proxies) set(button, 'disabled', Boolean(!loaded || locked || source.disabled));
    // Sole writer of the export button's label and disabled state.
    set(node.exportBtn, 'disabled', Boolean(!ready || locked));
    set(node.exportBtn, 'textContent', t('export'));
    for (const button of lookButtons) set(button, '@aria-pressed', String(state.coreColorModel === button.dataset.model));
    if (loaded) {
      set(panel, 'style.display', 'flex');
      set(node.filmSettingsSection, 'style.display', 'block');
      for (const section of sectionNodes) set(section, 'style.display', ready ? '' : 'none');
    }
    applyPanelRelevance(state);
  }

  scheduler = createCoalescedFlush(() => {
    const before = writer.counters.writes;
    try {
      flushNow();
    } finally {
      lastFlushWrites = writer.counters.writes - before;
    }
  });

  return {
    text: t,
    selectTab,
    reveal,
    showRoll,
    showControls,
    photoSwitchPresentation,
    sync: scheduler.sync,
    // Only the cold-switch announcement needs its writes in the same turn.
    flush: scheduler.flush,
    // The file list rendered: its rows may have been recreated or re-marked.
    markRowsChanged() {
      rowsVersion++;
    },
    debugCounters: () => ({ ...scheduler.counters, writes: writer.counters.writes, lastFlushWrites, rowWalks }),
  };
}
