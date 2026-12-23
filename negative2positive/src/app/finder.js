// Finds a tool by what it is called: every command, and every control on the grey card, in the
// language on screen or in English. Enter runs the command or shows the control where it is.

import { finderWords } from './finderWords.js';

// Not on the card now; a tab that is not open is, and so is a tool few people need.
const PUT_AWAY = '[hidden]:not(.studio-pane, [data-rare])';

const fold = text => String(text).normalize('NFKC').toLowerCase().trim();

/** How well `query` finds a text: the lower the better, null for not at all. */
export function matchRank(query, text) {
  const wanted = fold(query), inside = fold(text);
  if (!wanted) return 0;
  const at = inside.indexOf(wanted);
  if (at === 0) return inside.length === wanted.length ? 0 : 1;
  if (at > 0) return /[\s/(（·,，、]/.test(inside[at - 1]) ? 2 : 3;
  // Every word somewhere: "film type" finds "Type of film".
  const words = wanted.split(/\s+/);
  return words.length > 1 && words.every(word => inside.includes(word)) ? 4 : null;
}

// The other words of an entry are many: a whole one is as good as its title, the beginning of
// one is little, and "red" inside "blurred" is nothing.
function wordRank(query, words) {
  const wanted = fold(query), inside = ` ${fold(words || '')} `;
  if (!wanted || !words) return null;
  if (inside.includes(` ${wanted} `)) return 1.2;
  return inside.includes(/^[\x00-\x7f]*$/.test(wanted) ? ` ${wanted}` : wanted) ? 5 : null;
}

/** entries: [{ title, also: [other names], words, within }], best first; what stands higher wins a tie. */
export function findEntries(entries, query, most = 40) {
  return entries.map((entry, index) => {
    const ranks = [matchRank(query, entry.title)];
    for (const name of entry.also || []) { const rank = matchRank(query, name); ranks.push(rank === null ? null : rank + .5); }
    ranks.push(wordRank(query, entry.words));
    if (entry.within) { const rank = matchRank(query, entry.within); ranks.push(rank === null ? null : rank + 6); }
    const found = ranks.filter(rank => rank !== null);
    return found.length ? { entry, index, rank: Math.min(...found) } : null;
    // A setting that is in two places is found in the first.
  }).filter((match, _, all) => match && all.find(other => other?.entry.title === match.entry.title) === match)
    .sort((a, b) => a.rank - b.rank || a.index - b.index).slice(0, most).map(({ entry }) => entry);
}

/**
 * entries(): what can be found now: { title, also, words, within, keys, disabled, run }.
 * text(key): 'findPlaceholder', 'findNone' and the title 'find'.
 */
export function createFinder({ entries, text }) {
  let dialog = null, input = null, list = null, none = null, all = [], shown = [], at = 0;
  const make = (tag, attributes = {}) => {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  };

  function mark(next) {
    at = shown.length ? (next + shown.length) % shown.length : -1;
    [...list.children].forEach((row, index) => row.setAttribute('aria-selected', String(index === at)));
    if (at < 0) { input.removeAttribute('aria-activedescendant'); return; }
    input.setAttribute('aria-activedescendant', list.children[at].id);
    list.children[at].scrollIntoView({ block: 'nearest' });
  }
  function draw() {
    // With nothing typed: what can be done now.
    shown = input.value.trim() ? findEntries(all, input.value) : all.filter(entry => !entry.disabled && !entry.within);
    list.replaceChildren(...shown.map((entry, index) => {
      const row = make('li', { role: 'option', id: `finderEntry${index}`, 'aria-selected': 'false', 'aria-disabled': String(Boolean(entry.disabled)) });
      const title = make('span');
      title.textContent = entry.title;
      row.append(title);
      if (entry.keys) { const keys = make('kbd'); keys.textContent = entry.keys; row.append(keys); }
      if (entry.within) { const place = make('small'); place.textContent = entry.within; row.append(place); }
      row.addEventListener('pointermove', () => { if (at !== index) mark(index); });
      row.addEventListener('click', () => take(entry));
      return row;
    }));
    none.hidden = shown.length > 0;
    mark(0);
  }
  function take(entry) {
    if (!entry || entry.disabled) return;
    dialog.close();
    // Once this press is over: a menu it opens would take the rest of it for a press beside it.
    setTimeout(entry.run);
  }
  function build() {
    dialog = make('dialog', { class: 'finder' });
    input = make('input', { type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'finderList', 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'go' });
    list = make('ul', { id: 'finderList', role: 'listbox' });
    none = make('p', { role: 'status' });
    dialog.append(input, list, none);
    input.addEventListener('input', draw);
    dialog.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing) return;
      const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[event.key];
      if (step) { event.preventDefault(); mark(Math.abs(step) > 1 ? Math.min(Math.max(at + step, 0), shown.length - 1) : at + step); }
      else if (event.key === 'Enter') { event.preventDefault(); take(shown[at]); }
    });
    // A press beside it closes it.
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    document.body.append(dialog);
  }

  return {
    get open() { return Boolean(dialog?.open); },
    show(query = '') {
      if (!dialog) build();
      if (dialog.open) return;
      all = entries();
      input.value = query;
      input.placeholder = text('findPlaceholder');
      input.setAttribute('aria-label', text('find'));
      list.setAttribute('aria-label', text('find'));
      none.textContent = text('findNone');
      dialog.showModal();
      draw();
      input.focus();
    },
    close() { if (dialog?.open) dialog.close(); },
  };
}

const CONTROLS = 'input:not([type="number"]):not([type="hidden"]):not([type="file"]), select, button';
const wordsOf = element => element?.textContent.replace(/\s+/g, ' ').trim() || '';
// A control by the words beside it.
function nameOf(control) {
  const by = control.getAttribute('aria-labelledby');
  if (by) return wordsOf(document.getElementById(by.split(' ')[0]));
  const label = control.labels?.[0];
  if (label) return wordsOf(label.querySelector('span span') || label.querySelector('span') || label);
  return control.tagName === 'BUTTON' ? wordsOf(control) : control.getAttribute('aria-label') || '';
}

/** What a menu keeps folded away, as entries: its settings. open(): opens the menu itself. */
export function menuEntries(menu, { open, within, english = () => null }) {
  const entries = [];
  for (const part of menu.querySelectorAll('details')) {
    if (part.closest('[hidden]')) continue;
    const summary = part.querySelector('summary');
    const place = [within, wordsOf(summary.querySelector('span') || summary)].join(' / ');
    for (const control of part.querySelectorAll(`${CONTROLS}, a[href]`)) {
      const link = control.tagName === 'A';
      const title = link ? wordsOf(control) : nameOf(control);
      if (!title || control.closest('[hidden], .export-quality-section:not(.show)') || control.style.display === 'none') continue;
      entries.push({
        title, within: place, also: [english(control)].filter(Boolean), words: finderWords[control.id], disabled: control.disabled,
        run: () => {
          if (link) { control.click(); return; }
          open();
          part.open = true;
          control.scrollIntoView({ block: 'nearest' });
          control.focus({ preventScroll: true });
        },
      });
    }
  }
  return entries;
}

/**
 * The controls of the grey card, as entries: each input, select and button, and the part of the
 * card and the drawer it is in. english(element): its English name. taken: the names the
 * commands have already.
 */
export function cardEntries(card, { reveal, english = () => null, taken = [] }) {
  const words = wordsOf;
  const parts = [];
  for (const pane of card.querySelectorAll('.studio-pane')) {
    const tab = document.getElementById(pane.getAttribute('aria-labelledby'));
    if (!tab || tab.hidden) continue;
    for (const drawer of pane.querySelectorAll('details')) {
      const summary = drawer.querySelector('summary');
      if (!drawer.closest(PUT_AWAY) && words(summary)) parts.push({ element: summary, title: words(summary.querySelector('span') || summary), within: words(tab) });
    }
    // A group of sliders under a name of its own.
    for (const name of pane.querySelectorAll('.control-group-title')) {
      const first = name.parentElement.querySelector(CONTROLS);
      if (first && !name.closest(PUT_AWAY)) parts.push({ element: first, title: words(name.querySelector('span') || name), within: words(tab) });
    }
    for (const control of pane.querySelectorAll(CONTROLS)) {
      if (control.closest(`${PUT_AWAY}, summary, .ring-around, .studio-looks, .console-keypad, [data-studio-proxy]`) || control.style.display === 'none') continue;
      const drawer = control.closest('details')?.querySelector('summary');
      parts.push({ element: control, title: nameOf(control), within: [words(tab), drawer && words(drawer.querySelector('span') || drawer)].filter(Boolean).join(' / ') });
    }
  }
  const seen = new Set(), known = new Set(taken);
  return parts.filter(({ title, within }) => {
    const key = `${title}\n${within}`;
    if (title.length < 2 || title.length > 60 || known.has(title) || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(({ element, title, within }) => ({
    title, within, also: [english(element)].filter(Boolean), words: finderWords[element.id],
    run: () => {
      const found = reveal(element);
      found?.focus({ preventScroll: true });
      // One that cannot be used yet takes no focus: its drawer does.
      if (found && document.activeElement !== found) found.closest('details')?.querySelector('summary').focus({ preventScroll: true });
      const row = found?.closest('.slider-control, .control-group, label, details') || found;
      row?.animate?.([{ backgroundColor: 'rgb(255 255 255 / .5)' }, { backgroundColor: 'transparent' }], { duration: 900 });
    },
  }));
}
