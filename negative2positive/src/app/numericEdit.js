// A pointer drag, keyboard range edit or typed value has one before-image.
// Enter followed by blur commits once. Discard a draft if its photo changed.
export function numericEdit({ read, capture, commit, owner }) {
  let draft;
  return {
    begin(value) {
      if (draft && draft.photo !== owner()) draft = null;
      if (!draft && value !== read()) draft = { photo: owner(), before: read(), snapshot: capture() };
    },
    finish(value) {
      const edit = draft;
      draft = null;
      if (!edit || edit.photo !== owner()) return false;
      if (edit.before !== value) commit(edit.snapshot);
      return true;
    },
    reset() { draft = null; }
  };
}
