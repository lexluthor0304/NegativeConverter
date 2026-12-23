// Whom an edit is for: the open photo alone, or every photo selected together with it.
//
// Usually nothing is selected, and then each photo counts as taken (item.selected), because an
// export without a selection is an export of the roll. A selection (state.picking) always holds
// the open photo and at least one more. A photo that is left out (item.leftOut: a scan cut into
// its pictures, a shot merged into another, a frame nobody wants) stays in the list and is no
// part of the roll for either.
export function createEditScope({ state, current, onChange = () => {} }) {
  const taken = () => state.fileQueue.filter(item => item.selected);
  const put = (picking, isTaken) => {
    state.picking = picking;
    for (const item of state.fileQueue) item.selected = !item.leftOut && isTaken(item);
    onChange();
  };
  const choose = items => {
    const chosen = new Set(items.filter(item => !item.leftOut));
    if (chosen.size < 2) scope.clear(); else put(true, item => chosen.has(item));
  };
  // The photo a selection is made from is part of it, also one that was left out.
  const openPhoto = () => { const open = current(); if (open) open.leftOut = false; return open; };
  const scope = {
    get active() { return Boolean(state.picking); },
    get whole() { return Boolean(state.picking) && state.fileQueue.every(item => item.selected || item.leftOut); },
    /** How many photos the whole roll is. */
    get available() { return state.fileQueue.filter(item => !item.leftOut).length; },
    get count() { return state.picking ? taken().length : 1; },
    /** The photos an edit to the open one reaches beside it. */
    others() {
      if (!state.picking) return [];
      const open = current();
      return taken().filter(item => item !== open);
    },
    clear() { put(false, () => true); },
    all() { if (state.fileQueue.length > 1) put(true, () => true); },
    /** Leaves photos out of the roll, or counts them in again. */
    leaveOut(items, out = true) {
      for (const item of items) item.leftOut = out;
      choose(state.picking ? taken() : []);
    },
    /** Takes a photo in, or out again. The open photo stays in, one that was left out comes back. */
    toggle(item) {
      const open = openPhoto(), chosen = new Set(state.picking ? taken() : []);
      item.leftOut = false;
      if (chosen.has(item) && item !== open) chosen.delete(item);
      else chosen.add(item);
      if (open) chosen.add(open);
      choose([...chosen]);
    },
    /** Takes a run of photos in, beside what is taken already. */
    extend(items) { choose([openPhoto(), ...(state.picking ? taken() : []), ...items].filter(Boolean)); },
    /** Another photo was opened. One from outside the selection ends it. */
    opened(item) { if (state.picking && !item?.selected) scope.clear(); },
    /** Photos came or went. New ones join a selection only while it is the whole roll. */
    settle(added = []) {
      if (!state.picking) return;
      const fresh = new Set(added), old = state.fileQueue.filter(item => !fresh.has(item));
      const whole = old.length > 0 && old.every(item => item.selected || item.leftOut);
      choose(state.fileQueue.filter(item => (fresh.has(item) ? whole : item.selected)));
    },
  };
  return scope;
}
