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

    const panel = document.createElement('div');
    panel.className = 'app-dialog';
    panel.setAttribute('role', showCancel ? 'alertdialog' : 'dialog');
    panel.setAttribute('aria-modal', 'true');

    const text = document.createElement('p');
    text.dataset.appDialogMessage = 'true';
    text.textContent = String(message == null ? '' : message);
    panel.appendChild(text);
    panel.setAttribute('aria-label', text.textContent);

    const actions = document.createElement('div');
    actions.className = 'app-dialog-actions';

    let cancelBtn = null;
    if (showCancel) {
      cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.dataset.appDialogCancel = 'true';
      cancelBtn.textContent = getLocalizedText('dialogCancel', 'Cancel');
      cancelBtn.addEventListener('click', () => dismissAppDialog(false));
      actions.appendChild(cancelBtn);
    }

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.dataset.appDialogConfirm = 'true';
    confirmBtn.textContent = getLocalizedText('dialogOk', 'OK');
    confirmBtn.className = 'primary';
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
