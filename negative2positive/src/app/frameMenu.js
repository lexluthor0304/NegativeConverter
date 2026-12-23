// The menu of one frame of the roll: what can be done to it without opening it.

/** itemsFor(item) -> [{ label, run, disabled }]; an entry that is null is left out. */
export function createFrameMenu({ itemsFor, label }) {
  const menu = document.createElement('div');
  menu.className = 'frame-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  document.body.append(menu);
  let opener = null;

  function close({ refocus = false } = {}) {
    if (menu.hidden) return;
    menu.hidden = true;
    if (refocus) opener?.focus({ preventScroll: true });
    opener = null;
  }
  const buttons = () => [...menu.querySelectorAll('button:not(:disabled)')];
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); close({ refocus: true }); return; }
    const list = buttons(), at = list.indexOf(document.activeElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    list[(next + list.length) % list.length]?.focus();
  });
  document.addEventListener('pointerdown', event => { if (!menu.contains(event.target)) close(); }, { capture: true });
  window.addEventListener('blur', () => close());
  window.addEventListener('resize', () => close());
  document.addEventListener('scroll', event => { if (!menu.contains(event.target)) close(); }, { capture: true, passive: true });

  /** at: the button it hangs from, or the point that was pressed. */
  function open(item, at) {
    const entries = itemsFor(item).filter(Boolean);
    if (!entries.length) return;
    menu.replaceChildren(...entries.map(entry => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.textContent = entry.label;
      button.disabled = Boolean(entry.disabled);
      button.addEventListener('click', () => { close({ refocus: true }); entry.run(); });
      return button;
    }));
    menu.setAttribute('aria-label', label(item));
    const box = at.getBoundingClientRect?.();
    opener = box ? at : document.activeElement;
    menu.hidden = false;
    // Below and to the right of where it was asked for, and inside the window.
    const { width, height } = menu.getBoundingClientRect(), edge = 8;
    const x = box ? box.right - width : at.x, y = box ? box.bottom + 4 : at.y;
    menu.style.left = `${Math.max(edge, Math.min(x, window.innerWidth - width - edge))}px`;
    menu.style.top = `${y + height > window.innerHeight - edge ? Math.max(edge, (box ? box.top - 4 : at.y) - height) : y}px`;
    buttons()[0]?.focus({ preventScroll: true });
  }
  return { open, close };
}
