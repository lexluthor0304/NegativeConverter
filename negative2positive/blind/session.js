export const letters = 'ABCD';
export const groups = {
  studio: 'Studio 默认成片', framing: '自动取景', film: '引擎实拍', software: '跨软件对照',
  matched: '亮度对齐', synthetic: '合成测试图', local: '自选照片',
};
export const reasons = ['整体观感', '颜色自然', '肤色', '高光与阴影', '细节与颗粒'];
const supported = /\.(?:jpe?g|png|webp|tiff?)$/i;

function uniform(max) {
  const word = new Uint32Array(1);
  const ceiling = Math.floor(2 ** 32 / max) * max;
  do { crypto.getRandomValues(word); } while (word[0] >= ceiling);
  return word[0] % max;
}

export function shuffle(items, draw = uniform) {
  const order = items.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = draw(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function checkCount(n) {
  if (n < 2 || n > 4) throw new Error('每张底片需要 2 到 4 个版本。');
}

export function fromFiles(files, directory = false) {
  if (!directory) {
    checkCount(files.length);
    if (files.some(f => !supported.test(f.name))) throw new Error('请选择 JPEG、PNG、WebP 或 TIFF 文件。');
    if (new Set(files.map(f => f.name)).size !== files.length) throw new Error('文件名重复。请改用按软件分组的文件夹。');
    return [{ id: '01', type: 'local', entries: files.map(file => ({ name: file.name, file })) }];
  }
  // Each subdirectory is a method. Never silently rank unmatched exposures.
  const scenes = new Map(), methods = new Set();
  for (const file of files) {
    const parts = file.webkitRelativePath.split('/');
    if (parts.some(p => p.startsWith('.')) || !supported.test(file.name)) continue;
    if (parts.length !== 3) throw new Error('请按「总文件夹 / 软件名 / 帧号」存放导出照片。');
    const [, name, filename] = parts;
    const id = filename.replace(supported, '').normalize('NFC');
    if (!scenes.has(id)) scenes.set(id, { id, type: 'local', entries: [] });
    const entries = scenes.get(id).entries;
    if (entries.some(entry => entry.name === name)) throw new Error('同一软件文件夹内有重名的帧，请每帧只保留一个版本。');
    entries.push({ name, file });
    methods.add(name);
  }
  checkCount(methods.size);
  const all = Array.from(scenes.values());
  if (all.some(scene => scene.entries.length !== methods.size)) {
    throw new Error('不同软件的帧号对不上。请检查各文件夹的照片数量和文件名，扩展名可以不同。');
  }
  return all.sort((a, b) => a.id.localeCompare(b.id, 'zh', { numeric: true }));
}

export function startSession(scenes, draw = uniform) {
  if (!scenes.length) throw new Error('没有找到可用照片。');
  return scenes.map(scene => {
    checkCount(scene.entries.length);
    const reason = scene.type === 'framing' ? groups.framing : scene.type === 'matched' ? reasons[1] : reasons[0];
    return { ...scene, entries: shuffle(scene.entries, draw), vote: null, reason, note: '' };
  });
}

// Check for identical files, not for similar-looking pictures. A control is
// still presented blind. It has no bearing on the ranking of the versions.
export async function identicalOutputs(entries) {
  const [first, ...rest] = entries;
  if (!rest.length) return false;
  if (first.sha256) return rest.every(e => e.sha256 === first.sha256);
  if (!first.file?.size || rest.some(e => e.file?.size !== first.file.size)) return false;
  // Only equal-size local files need comparison. Avoid retaining a second
  // full copy of a high-resolution TIFF alongside its decoded pixels.
  const block = 512 * 1024;
  for (let offset = 0; offset < first.file.size; offset += block) {
    const read = async file => new Uint8Array(await file.slice(offset, offset + block).arrayBuffer());
    const a = await read(first.file);
    for (const entry of rest) {
      const b = await read(entry.file);
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    }
  }
  return true;
}

export function report(scenes) {
  const tally = new Map();
  const frames = scenes.map(({ id, type, input, entries, vote, note, reason, credit, identical = false }, index) => {
    if (!(vote === 'tie' || vote === 'skip' || Number.isInteger(vote) && entries[vote])) {
      throw new Error('请先完成每组评分，可以跳过不适合比较的照片。');
    }
    const candidates = entries.map(({ name, sha256, geometry, profileSha256, medianY, previewGain }, slot) => {
      const result = typeof vote === 'string' ? vote : slot === vote ? 'win' : 'loss';
      if (!identical) {
        const key = JSON.stringify([type, name]);
        if (!tally.has(key)) tally.set(key, { type, name, win: 0, loss: 0, tie: 0, skip: 0 });
        tally.get(key)[result]++;
      }
      return { label: letters[slot], name, sha256, geometry, profileSha256, medianY, previewGain, result };
    });
    return { frame: index + 1, id, type, input, candidates, note, reason, credit, identical };
  });
  const summary = Array.from(tally.values()).sort((a, b) => a.type.localeCompare(b.type) || b.win - a.win || a.name.localeCompare(b.name));
  return { schema: 1, summary, frames };
}

export function exportCsv({ frames }) {
  const rows = [['frame', 'id', 'type', 'blind_label', 'source', 'vote', 'criterion', 'note', 'sha256',
    'author', 'work', 'license', 'changes', 'identical_files', 'input_sha256', 'profile_sha256', 'median_y16', 'preview_gain']];
  for (const frame of frames) for (const c of frame.candidates) {
    const { credit } = frame;
    rows.push([frame.frame, frame.id, frame.type, c.label, c.name, c.result, frame.reason, frame.note, c.sha256,
      credit?.author, credit?.source, credit?.license, credit?.changes, frame.identical, frame.input, c.profileSha256,
      c.medianY, c.previewGain]);
  }
  function cell(value) {
    const text = String(value ?? '');
    // Filenames and comments can look like spreadsheet formulas.
    return '"' + (/^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
  }
  return '\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
