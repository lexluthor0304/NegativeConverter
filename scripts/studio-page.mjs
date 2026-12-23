// What the browser scenarios need of the page: a control brought into sight the way a person gets
// to it (its part of the card, its drawer, its menu), and pressed with the real pointer.

/** Runs in every page of a scenario run (Page.addScriptToEvaluateOnNewDocument). */
export const STUDIO_PAGE = `
  /** Whether a message says that a project is open again. */
  window.__projectOpened = text => /(photo is|photos are) open, with (its|their) edits/.test(text);
  window.__find = target => typeof target === 'string' ? document.getElementById(target) || document.querySelector(target) : target;
  window.__show = target => {
    const node = window.__find(target);
    if (!node) return null;
    const pane = node.closest('.studio-pane');
    if (pane?.hidden) document.getElementById(pane.id.replace('studioPane-', 'studioTab-')).click();
    const sheet = node.closest('#exportDropdownMenu');
    if (sheet && !sheet.classList.contains('show')) document.getElementById('exportBtn').click();
    const own = node.closest('summary')?.parentElement;
    for (let box = node.closest('details'); box; box = box.parentElement.closest('details')) if (box !== own) box.open = true;
    node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = node.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y);
    return { x, y, width: r.width, height: r.height, visible: r.width > 0 && r.height > 0, disabled: Boolean(node.disabled),
      under: top && !node.contains(top) && !top.contains(node) ? top.id || top.className || top.tagName : null };
  };
`;

/** Presses a control by its id (or selector) with the real pointer; fails when it cannot be reached. */
export async function pressControl({ send, evaluate, fail }, target, { clicks = 1 } = {}) {
  const at = await evaluate(`window.__show(${JSON.stringify(target)})`);
  if (!at?.visible || at.disabled || at.under) fail(`the control cannot be pressed: ${target} ${JSON.stringify(at)}`);
  for (let count = 1; count <= clicks; count++) {
    const press = { x: at.x, y: at.y, button: 'left', clickCount: count };
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...press });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...press });
  }
  return at;
}

/**
 * The app as somebody finds it who has opened nothing here before. A roll is remembered, and the
 * same files opened again come back with their edits (pastRolls.js), so a scenario that uses a
 * fixture an earlier one edited has to start from here. Leaves the page on a file of the server:
 * no open document holds the database, and none writes the roll back as it goes.
 */
export async function forgetRolls({ send, evaluate, waitFor }, port, stores = ['nc_project_recovery']) {
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/robots.txt` });
  await waitFor('a page without the app', `location.pathname === '/robots.txt' && document.readyState === 'complete'`);
  await evaluate(`Promise.all(${JSON.stringify(stores)}.map(name => new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve(); request.onerror = () => reject(request.error);
  })))`);
}

/**
 * The app, open, as somebody finds it who was never here: no roll, no habit learned from one, no
 * drawer left open and no order chosen for the photos.
 */
export async function openAsNewVisitor({ send, evaluate, waitFor }, port) {
  await forgetRolls({ send, evaluate, waitFor }, port, ['nc_project_recovery', 'nc_learned_defaults_v1']);
  await evaluate(`localStorage.clear()`);
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?lang=en` });
  await waitFor('the app opens', `!!window.negativeConverter`);
}
