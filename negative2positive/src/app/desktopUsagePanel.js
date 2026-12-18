import '../styles/desktop-usage.css';
import { openDesktopUsage } from './desktopUsage.js';

export async function attachDesktopUsage({ platform, invoke, getText }) {
  const usage = await openDesktopUsage({ platform, invoke });
  if (!usage) return null;
  mountDesktopUsage({ usage, getText });
  return usage;
}

// Only mounted for a real desktop shell. The initial menu click just opens
// the explanation. Even pressing Enter a second time defaults to Cancel.
function mountDesktopUsage({ usage, getText }) {
  const menu = document.getElementById('studioMenu');
  const before = document.getElementById('studioMenuCheckUpdate');
  if (!usage || !before || !menu || document.getElementById('studioDesktopUsage')) return;
  const entry = document.createElement('button');
  entry.id = 'studioDesktopUsage';
  entry.type = 'button';
  entry.setAttribute('aria-haspopup', 'dialog');
  entry.innerHTML = '<span data-i18n="usageTitle"></span><span class="usage-state"></span>';
  const dialog = document.createElement('dialog');
  dialog.id = 'desktopUsageDialog';
  dialog.setAttribute('aria-labelledby', 'usageHeading');
  dialog.setAttribute('aria-describedby', 'usageScope usageFields usagePrivacy');
  dialog.innerHTML = [
    '<div class="usage-panel">',
    '<header><h2 id="usageHeading" data-i18n="usageTitle"></h2><span class="usage-state"></span></header>',
    '<p class="usage-preview" data-i18n="usagePreview"></p>',
    '<p id="usageScope" data-i18n="usageScope"></p>',
    '<p id="usageFields" data-i18n="usageFields"></p>',
    '<p id="usagePrivacy" data-i18n="usagePrivacy"></p>',
    '<p class="usage-error" data-i18n="usageSaveError" role="alert" hidden></p>',
    '<div class="usage-actions">',
    '<button type="button" id="usageCancel" data-i18n="dialogCancel" autofocus></button>',
    '<button type="button" id="usageApply"></button>',
    '</div></div>'
  ].join('');
  dialog.querySelector('.usage-preview').hidden = !usage.preview;
  const cancel = dialog.querySelector('#usageCancel');
  const apply = dialog.querySelector('#usageApply');
  let busy = false;
  function render() {
    const status = usage.uncertain ? 'usageUnknown' : usage.enabled ? 'usageOn' : 'usageOff';
    const disable = usage.uncertain || usage.enabled;
    for (const host of [entry, dialog]) {
      host.querySelector('.usage-state').dataset.i18n = status;
      host.dataset.active = String(usage.enabled && !usage.uncertain);
    }
    apply.dataset.i18n = disable ? 'usageDisable' : 'usageEnable';
    dialog.querySelector('.usage-error').hidden = !usage.uncertain;
    for (const host of [entry, dialog]) {
      for (const node of host.querySelectorAll('[data-i18n]')) node.textContent = getText(node.dataset.i18n);
    }
  }
  function close() {
    if (busy) return;
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
    menu.querySelector('summary')?.focus();
  }
  entry.addEventListener('click', () => {
    menu.open = false;
    render();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', ''); // Older WKWebView.
    cancel.focus();
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    if (event.key === 'Tab') {
      event.preventDefault();
      (document.activeElement === cancel ? apply : cancel).focus();
    }
  });
  cancel.addEventListener('click', close);
  apply.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    apply.disabled = cancel.disabled = true;
    const saved = await usage.setEnabled(!usage.enabled && !usage.uncertain);
    busy = false;
    apply.disabled = cancel.disabled = false;
    render();
    if (saved) close();
    else cancel.focus();
  });
  render();
  document.body.append(dialog);
  before.before(entry);
}
