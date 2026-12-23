// Files and folders dropped anywhere in the window. While they are held over it a sheet says
// what letting go will do.

/** Every file under the dropped entries, folders in name order; `found(count)` as they come up. */
export async function readEntries(entries, found = () => {}) {
  const files = [];
  const inOrder = list => list.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  async function visit(entry) {
    // Folders of an operating system or a photo library, and AppleDouble files.
    if (!entry || entry.name.startsWith('.') || entry.name === '__MACOSX') return;
    if (entry.isFile) {
      const file = await new Promise(resolve => entry.file(resolve, () => resolve(null)));
      if (file) { files.push(file); found(files.length); }
      return;
    }
    const reader = entry.createReader(), children = [];
    // A folder is read about a hundred entries at a time, until it gives none.
    for (;;) {
      const batch = await new Promise(resolve => reader.readEntries(resolve, () => resolve([])));
      if (!batch.length) break;
      children.push(...batch);
    }
    for (const child of inOrder(children)) await visit(child);
  }
  for (const entry of entries) await visit(entry);
  return files;
}

/**
 * sheet: { element, title, note }. joining(): whether a roll is open. locked(): why nothing can be
 * added now, or false. text(key, values). opens(file): whether it is a photo or a project file.
 * take(files). notice(message).
 */
export function mountDropImport({ sheet, joining, locked, text, opens, take, notice, warm = () => {} }) {
  let over = false, reading = false;
  const carriesFiles = event => [...(event.dataTransfer?.types || [])].includes('Files');
  const show = (title, note, refused = false) => {
    sheet.title.textContent = title;
    sheet.note.textContent = note;
    sheet.element.toggleAttribute('data-refused', refused);
    sheet.element.hidden = false;
  };
  const hide = () => { over = false; if (!reading) sheet.element.hidden = true; };

  window.addEventListener('dragenter', event => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    if (over || reading) return;
    over = true;
    if (locked()) return show(text('dropBusy'), '', true);
    warm();
    show(text(joining() ? 'dropAdd' : 'dropOpen'), text('dropWhat'));
  });
  // Without this the page would be left for the dropped file.
  window.addEventListener('dragover', event => {
    event.preventDefault();
    if (carriesFiles(event) && event.dataTransfer) event.dataTransfer.dropEffect = over && locked() ? 'none' : 'copy';
  });
  // Between two elements of the page the pointer is still over the window.
  window.addEventListener('dragleave', event => { if (over && !event.relatedTarget) hide(); });
  window.addEventListener('dragend', hide);
  window.addEventListener('drop', async event => {
    event.preventDefault();
    if (!carriesFiles(event) || reading) return hide();
    if (locked()) { hide(); notice(text('dropBusy')); return; }
    // The list of what was dropped is gone once this event is over.
    const entries = [...(event.dataTransfer.items || [])].map(item => item.webkitGetAsEntry?.()).filter(Boolean);
    const plain = [...event.dataTransfer.files];
    const folders = entries.some(entry => entry.isDirectory);
    let files = plain;
    if (folders) {
      reading = true;
      const say = count => show(text(joining() ? 'dropAdd' : 'dropOpen'), text('dropReading', { count }));
      say(0);
      try { files = await readEntries(entries, count => { if (count % 10 === 0) say(count); }); }
      finally { reading = false; }
    }
    hide();
    const usable = files.filter(opens);
    if (usable.length) take(usable); else notice(text('dropEmpty'));
  });
}
