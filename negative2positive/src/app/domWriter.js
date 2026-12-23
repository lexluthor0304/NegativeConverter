// Writing to the DOM only where it differs, and once per burst of changes. The workspace keeps
// its whole chrome in step through these two.

// One DOM write for the Studio flush. Keys: a property ('textContent',
// 'disabled', 'hidden', 'inert', 'checked', 'title'), '@attr' (null removes
// it), '.class' (toggled by truthiness), 'style.prop' or 'dataset.key'
// (undefined deletes it).
function writeValue(el, key, value) {
  if (key[0] === '@') {
    if (value == null) el.removeAttribute(key.slice(1));
    else el.setAttribute(key.slice(1), value);
  } else if (key[0] === '.') el.classList.toggle(key.slice(1), Boolean(value));
  else if (key.startsWith('style.')) el.style[key.slice(6)] = value;
  else if (key.startsWith('dataset.')) {
    if (value === undefined) delete el.dataset[key.slice(8)];
    else el.dataset[key.slice(8)] = value;
  } else el[key] = value;
}

export const writeDirectly = (el, key, value) => { if (el) writeValue(el, key, value); };
const BOOLEAN_PROPERTIES = new Set(['disabled', 'hidden', 'inert', 'checked']);

// The same writes, made only where the live DOM differs. It compares with the
// element itself rather than a remembered last write, because legacy code
// still changes some of these nodes behind the flush's back. None of these
// reads forces layout.
export function createDiffedWriter() {
  const counters = { writes: 0 };
  function set(el, key, value) {
    if (!el) return false;
    let current;
    let next = value;
    if (key[0] === '@') {
      current = el.getAttribute(key.slice(1));
      next = value == null ? null : String(value);
    } else if (key[0] === '.') {
      current = el.classList.contains(key.slice(1));
      next = Boolean(value);
    } else if (key.startsWith('style.')) current = el.style[key.slice(6)];
    else if (key.startsWith('dataset.')) {
      current = el.dataset[key.slice(8)];
      next = value === undefined ? undefined : String(value);
    } else {
      current = el[key];
      if (key === 'textContent' || key === 'title') next = String(value ?? '');
      else if (BOOLEAN_PROPERTIES.has(key)) next = Boolean(value);
    }
    if (current === next) return false;
    writeValue(el, key, next);
    counters.writes++;
    return true;
  }
  return { set, counters };
}

// sync() marks the chrome stale; every call in one synchronous burst becomes a
// single run at the next microtask checkpoint. That checkpoint comes before
// the next task, so inert and disabled still apply before a queued click; a
// requestAnimationFrame flush would not. flush() runs a pending one now, for
// callers that read the result in the same turn.
export function createCoalescedFlush(run, { schedule = queueMicrotask } = {}) {
  const counters = { syncs: 0, flushes: 0 };
  let dirty = false;
  let queued = false;
  const flushNow = () => {
    dirty = false;
    counters.flushes++;
    run();
  };
  return {
    counters,
    sync() {
      counters.syncs++;
      dirty = true;
      if (queued) return;
      queued = true;
      schedule(() => {
        queued = false;
        if (dirty) flushNow();
      });
    },
    flush() {
      if (dirty) flushNow();
    },
  };
}
