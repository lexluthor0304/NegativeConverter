export function createAppDialogs({
  getLocalizedText
}) {
  // --- In-app modal dialogs -------------------------------------------
  // window.alert() and window.confirm() are silently ignored inside the
  // macOS desktop build: WKWebView only shows JavaScript dialogs when the
  // host app implements the WKUIDelegate panels, and the Tauri runtime here
  // registers none. An unimplemented alert panel behaves as if OK were
  // pressed (nothing is shown) and an unimplemented confirm panel returns
  // false, so export failures were invisible and the auto-frame prompt
  // always answered "Cancel". These render in the page instead, which
  // behaves identically on every platform.
  let appDialogState = null;
  const appDialogQueue = [];

  function dismissAppDialog(result) {
    if (!appDialogState) return;
    const { overlay, resolve, onKeydown, previousFocus } = appDialogState;
    appDialogState = null;
    document.removeEventListener('keydown', onKeydown, true);
    overlay.remove();
    if (previousFocus && typeof previousFocus.focus === 'function') {
      try {
        previousFocus.focus();
      } catch (err) {
        // The element may have been removed while the dialog was open.
      }
    }
    resolve(result);
    presentNextAppDialog();
  }

  function presentNextAppDialog() {
    if (appDialogState) return;
    const next = appDialogQueue.shift();
    if (!next) return;
    const { message, showCancel, resolve } = next;

    const overlay = document.createElement('div');
    overlay.className = 'app-dialog-overlay';
    overlay.dataset.appDialog = 'true';
    overlay.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:10000', 'display:flex',
      'align-items:center', 'justify-content:center', 'padding:24px',
      'background:rgba(8,6,20,0.72)'
    ].join(';');

    const panel = document.createElement('div');
    panel.setAttribute('role', showCancel ? 'alertdialog' : 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.style.cssText = [
      'max-width:min(460px,100%)', 'width:100%',
      'background:var(--surface,#1a1430)',
      'border:1px solid var(--border,#3d2f6b)', 'border-radius:10px',
      'padding:20px', 'box-shadow:0 18px 48px rgba(0,0,0,0.55)',
      'color:var(--text,#eee)'
    ].join(';');

    const text = document.createElement('p');
    text.dataset.appDialogMessage = 'true';
    text.textContent = String(message == null ? '' : message);
    text.style.cssText = 'margin:0 0 18px;white-space:pre-wrap;line-height:1.5;font-size:14px';
    panel.appendChild(text);
    panel.setAttribute('aria-label', text.textContent);

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:10px;justify-content:flex-end';

    const buttonBase = 'padding:8px 18px;border-radius:6px;font:inherit;font-size:13px;cursor:pointer';
    let cancelBtn = null;
    if (showCancel) {
      cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.dataset.appDialogCancel = 'true';
      cancelBtn.textContent = getLocalizedText('dialogCancel', 'Cancel');
      cancelBtn.style.cssText = `${buttonBase};background:transparent;color:var(--text-muted,#b0a8c8);border:1px solid var(--border,#3d2f6b)`;
      cancelBtn.addEventListener('click', () => dismissAppDialog(false));
      actions.appendChild(cancelBtn);
    }

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.dataset.appDialogConfirm = 'true';
    confirmBtn.textContent = getLocalizedText('dialogOk', 'OK');
    confirmBtn.style.cssText = `${buttonBase};background:var(--accent,#d63aa0);color:#fff;border:1px solid var(--accent,#d63aa0)`;
    confirmBtn.addEventListener('click', () => dismissAppDialog(true));
    actions.appendChild(confirmBtn);

    panel.appendChild(actions);
    overlay.appendChild(panel);

    const onKeydown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dismissAppDialog(false);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        dismissAppDialog(true);
      } else if (event.key === 'Tab') {
        // Keep focus inside the dialog.
        const focusable = [cancelBtn, confirmBtn].filter(Boolean);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (event.shiftKey && active === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    appDialogState = { overlay, resolve, onKeydown, previousFocus: document.activeElement };
    document.addEventListener('keydown', onKeydown, true);
    document.body.appendChild(overlay);
    confirmBtn.focus();
  }

  // Dialogs are queued so a burst behaves like the sequential alert() calls
  // these replaced, instead of the last one hiding the rest.
  function openAppDialog(message, { showCancel = false } = {}) {
    return new Promise((resolve) => {
      appDialogQueue.push({ message, showCancel, resolve });
      presentNextAppDialog();
    });
  }

  function appAlert(message) {
    return openAppDialog(message, { showCancel: false });
  }

  function appConfirm(message) {
    return openAppDialog(message, { showCancel: true });
  }

  return {
    appAlert, appConfirm
  };
}
