// The keys. A command names its own ('mod+e', 'g', 'ArrowLeft'); mod is Command on a Mac and
// Control elsewhere. A key with mod works wherever the focus is; one without never takes a
// letter from a text field, an arrow from a slider or Enter from a button.

export const isMac = (platform = globalThis.navigator?.platform) => /Mac|iPhone|iPad/.test(platform || '');

const NAMES = { mac: { mod: '⌘', shift: '⇧', alt: '⌥' }, other: { mod: 'Ctrl', shift: 'Shift', alt: 'Alt' } };
const SHOWN = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Space: { zh: '空格', en: 'Space', ja: 'スペース', fr: 'Espace', de: 'Leertaste', es: 'Espacio', hi: 'स्पेस', th: 'เว้นวรรค', vi: 'Dấu cách', id: 'Spasi' }, '-': '−' };

function parse(keys) {
  const parts = keys.split(/\+(?=.)/);
  const key = parts.pop();
  return { key, mod: parts.includes('mod'), shift: parts.includes('shift'), alt: parts.includes('alt') };
}

/** 'mod+shift+z' as a person reads it: ⇧⌘Z on a Mac, Ctrl Shift Z elsewhere. */
export function keyLabel(keys, { mac = isMac(), language = 'en' } = {}) {
  const { key, mod, shift, alt } = parse(keys);
  const names = mac ? NAMES.mac : NAMES.other;
  const shown = SHOWN[key] ? SHOWN[key][language] || SHOWN[key] : key.length === 1 ? key.toUpperCase() : key;
  const before = [mac && alt && names.alt, mac && shift && names.shift, mod && names.mod, !mac && alt && names.alt, !mac && shift && names.shift].filter(Boolean);
  return mac ? before.join('') + shown : [...before, shown].join(' ');
}

/** Whether a key press is these keys. */
export function pressed(event, keys, { mac = isMac() } = {}) {
  const { key, mod, shift, alt } = parse(keys);
  const command = mac ? event.metaKey : event.ctrlKey;
  // Control on a Mac belongs to the system's own text keys, the Windows key to Windows.
  if (Boolean(command) !== mod || (mac ? event.ctrlKey : event.metaKey) || Boolean(event.altKey) !== alt) return false;
  if (key === 'Space') return event.code === 'Space' && !event.shiftKey;
  // A sign that needs Shift on one keyboard and not on another is that sign on both.
  const letter = /^[a-z]$/i.test(key) || key.length > 1;
  if (letter && Boolean(event.shiftKey) !== shift) return false;
  return event.key === key || event.key.toLowerCase() === key.toLowerCase();
}

/** Names each command's key in the tooltip of its button. */
export function showKeys({ commands, text, language }) {
  for (const { button, keys, title } of commands.list()) {
    const element = button && keys?.length && document.getElementById(button);
    if (!element) continue;
    const label = keyLabel(keys[0], { language });
    const words = title ? text(title) : element.textContent.trim();
    element.title = !['zh', 'ja'].includes(language) ? `${words} (${label})` : `${words}（${label}）`;
    element.setAttribute('aria-keyshortcuts', keys.map(entry => entry.replace('mod', isMac() ? 'Meta' : 'Control')).join(' '));
  }
}

const TYPING = 'textarea, select, [contenteditable], input:not([type="range"]):not([type="checkbox"]):not([type="radio"])';
// What has the focus takes these keys itself. A button only when it was reached by key: one
// that was just pressed with the pointer keeps the focus too, and must not be pressed again.
const PRESSED = 'button:focus-visible, a[href], summary:focus-visible, label[tabindex]:focus-visible, input:focus-visible';
const SLID = 'input[type="range"], input[type="radio"]';
const OWN_KEYS = { Space: PRESSED, Enter: PRESSED, ArrowLeft: SLID, ArrowRight: SLID, ArrowUp: SLID, ArrowDown: SLID, Home: SLID, End: SLID };

/**
 * commands: createCommands'. blocked(command): a dialog or a menu has the keys. failed(error):
 * says why a command did not run. Returns the function that takes them off again.
 */
export function mountShortcuts({ commands, blocked = () => false, failed = () => {}, target = document, mac = isMac() }) {
  const bound = commands.list().flatMap(command => (command.keys || []).map(keys => ({ command, keys })));
  const onKey = event => {
    if (event.defaultPrevented || event.isComposing) return;
    // Of the commands with this key, the first that can do something now.
    const ours = bound.filter(({ keys }) => pressed(event, keys, { mac }));
    if (!ours.length) return;
    const { command, keys } = ours.find(({ command: { id } }) => !commands.whyNot(id)) || ours[0];
    const focus = event.target instanceof Element ? event.target : null;
    // A key on its own is a letter to whoever is writing, whatever it does elsewhere.
    if (!(command.typing && keys.startsWith('mod+')) && focus?.closest(TYPING)) return;
    if (OWN_KEYS[keys] && focus?.closest(OWN_KEYS[keys])) return;
    if (blocked(command)) return;
    // Ours even when it can do nothing now: Command E must not become the browser's.
    const ready = !commands.whyNot(command.id);
    if (keys.startsWith('mod+') || ready) event.preventDefault();
    if (!ready || (event.repeat && !command.repeat)) return;
    if (keys === 'Space' || keys === 'Enter') focus?.closest('button, summary, label, input[type="checkbox"]')?.blur();
    commands.run(command.id, command.input ? { ...command.pressed } : {}).catch(failed);
  };
  target.addEventListener('keydown', onKey);
  return () => target.removeEventListener('keydown', onKey);
}
