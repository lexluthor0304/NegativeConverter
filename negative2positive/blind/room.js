import { letters, groups, reasons, fromFiles, startSession, identicalOutputs, report, exportCsv } from './session.js';
import { createViewer, decode, ComparisonError } from './viewer.js';
import { matchedScenes } from './luminance.js';

const el = id => document.getElementById(id);
const viewer = createViewer(el('viewer'), el('scale'));
const pressed = (element, value) => element.setAttribute('aria-pressed', String(value));
const add = (node, tag, text) => {
  const child = document.createElement(tag);
  child.textContent = text;
  node.append(child);
  return child;
};
const button = (parent, label, action) => {
  const result = add(el(parent), 'button', label);
  result.onclick = action;
  return result;
};
let demo = [], software = [], matched = [], scenes = [], frame = 0, chosen = 0, generation = 0;
let single = false, manualMode = false;
let revealed = false, loading = false, unavailable = false;
for (const reason of reasons) add(el('reason'), 'option', reason);
const framingOption = add(el('reason'), 'option', groups.framing);

function announce(text = '') {
  el('message').textContent = text;
  el('message').hidden = !text;
}

function switchView(mode, index = chosen) {
  single = mode;
  chosen = index;
  viewer.select(single, chosen);
  pressed(el('side'), !single);
  pressed(el('solo'), single);
  el('switch').hidden = !single || loading || unavailable;
  Array.from(el('switch').children).forEach((btn, i) => pressed(btn, i === chosen));
}
function sync() {
  const scene = scenes[frame];
  const count = scenes.filter(s => s.vote !== null).length;
  const complete = count === scenes.length;
  const vote = scene?.vote;
  el('counter').textContent = scene ? (frame + 1) + ' / ' + scenes.length : '0 / 0';
  el('prev').disabled = frame === 0;
  el('next').disabled = frame >= scenes.length - 1;
  el('origin').textContent = scene ? groups[scene.type] : '本地照片';
  const framing = scene?.type === 'framing';
  framingOption.hidden = !framing;
  el('reason').disabled = revealed || !scene || loading || framing;
  el('actual').hidden = el('scale').parentElement.hidden = framing;
  el('reason').value = scene?.reason || reasons[0];
  el('annotate').disabled = revealed || !scene || loading;
  el('annotate').classList.toggle('marked', Boolean(scene?.note));
  Array.from(el('votes').children).forEach(btn => {
    btn.disabled = revealed || loading || unavailable && btn.dataset.vote !== 'skip';
    pressed(btn, String(vote) === btn.dataset.vote);
  });
  el('submit').disabled = !scene || loading || vote === null;
  el('submit').textContent = revealed ? '查看结果' : complete ? '揭晓来源' : '下一组';
  el('progress').textContent = !scene ? '照片只在本机处理' : revealed ? '已揭晓，可逐张复看'
    : count ? '已评分 ' + count + ' / ' + scenes.length : '选出你更喜欢的版本';
  el('hints').textContent = framing ? '查看画面边缘与主体位置' :
    scene?.type === 'synthetic' ? '左侧看灰阶，右侧看主体颜色' : '滚轮缩放，拖动同步查看细节';
  if (revealed && scene) viewer.reveal(scene.entries);
  switchView(single);
}
function voteFor(value) {
  if (loading || revealed || !scenes[frame] || unavailable && value !== 'skip') return;
  scenes[frame].vote = value;
  sync();
}
async function show(index) {
  if (index < 0 || index >= scenes.length) return;
  const current = ++generation;
  frame = index;
  chosen = 0;
  const scene = scenes[index];
  viewer.clear();
  loading = true;
  unavailable = false;
  const votes = el('votes');
  votes.replaceChildren();
  el('switch').replaceChildren();
  const options = [...scene.entries.map((_, i) => i), 'tie', 'skip'];
  for (const option of options) {
    const slot = Number.isInteger(option);
    const label = slot ? letters[option] : option === 'tie' ? '相当' : '跳过';
    const btn = button('votes', label, () => voteFor(option));
    btn.dataset.vote = option;
    btn.className = slot ? 'letter' : option;
    if (slot) {
      btn.setAttribute('aria-label', '选择 ' + label);
      button('switch', '看 ' + label, () => switchView(true, option));
    }
  }
  sync();
  announce('正在读取照片…');
  const loaded = [];
  try {
    for (const entry of scene.entries) {
      const bitmap = await decode(entry);
      if (current !== generation) { bitmap.close(); return; }
      loaded.push(bitmap);
    }
    scene.identical ??= await identicalOutputs(scene.entries);
    if (current !== generation) return;
    const first = loaded[0];
    const framing = scene.type === 'framing';
    if (!framing && loaded.some(b => Math.abs(b.width * first.height / (b.height * first.width) - 1) > .005)) {
      throw new ComparisonError('照片长宽比不一致，请用相同裁切重新导入，或跳过这组。');
    }
    announce(scene.type === 'matched' ? '预览已按亮度中位数对齐，原始文件保持不变。' :
      framing ? '自动裁切范围不同。这组只评取景，单独计分。' :
      loaded.every(b => b.width === first.width && b.height === first.height) ? '' :
      '各版本分辨率不同，已对齐画面。判断细节时建议用相同尺寸。');
    if (!manualMode) {
      const compact = matchMedia('(max-width: 730px)').matches;
      single = compact && (loaded.length > 2 || first.width < first.height || innerHeight < innerWidth * 1.65);
    }
    viewer.install(loaded.splice(0), single, { framing });
  } catch (error) {
    if (current !== generation) return;
    unavailable = true;
    if (!revealed) scene.vote = null;
    announce(error instanceof ComparisonError ? error.message : '无法解码这组照片，请核对格式或跳过这组。');
  } finally {
    loaded.forEach(b => b.close());
    if (current === generation) {
      loading = false;
      sync();
    }
  }
}

function start(inputs) {
  const pending = startSession(inputs);
  if (scenes.some(s => s.vote !== null) && !confirm('这会清除当前评分。确定开始新一轮吗？')) return;
  scenes = pending;
  revealed = false;
  el('table').replaceChildren();
  for (const modal of document.querySelectorAll('dialog[open]')) modal.close();
  void show(0);
}
function loadLocal(files, folder) {
  if (!files.length) return;
  try { start(fromFiles(Array.from(files), folder)); }
  catch (error) {
    el('importError').textContent = error.message;
    if (!el('picker').open) el('picker').showModal();
  }
}
function results() {
  const { summary, frames } = report(scenes);
  revealed = true;
  sync();
  const table = el('table');
  table.replaceChildren();
  for (const [type, label] of Object.entries(groups)) {
    const rows = summary.filter(row => row.type === type);
    if (!rows.length) continue;
    add(table, 'h3', label);
    const grid = add(table, 'table', '');
    const head = grid.createTHead().insertRow();
    for (const name of ['来源', '偏好', '相当', '未选', '跳过']) add(head, 'th', name);
    const body = grid.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      for (const value of [row.name, row.win, row.tie, row.loss, row.skip]) add(tr, 'td', value);
    }
  }
  const controls = frames.filter(frame => frame.identical).map(frame => frame.frame);
  if (controls.length) add(table, 'p', '第 ' + controls.join('、') + ' 组的文件完全相同。保留选择记录，未计入偏好。');
  add(table, 'p', '结果仅代表本轮选择。复看时，照片上方显示来源，选中的字母保留在下方。');
  el('results').showModal();
}
function download(ext) {
  const data = report(scenes);
  const json = ext === 'json';
  const url = URL.createObjectURL(new Blob([json ? JSON.stringify(data, null, 2) : exportCsv(data)], {
    type: json ? 'application/json' : 'text/csv;charset=utf-8'
  }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'NegativeConverter-blind-' + new Date().toISOString().replaceAll(':', '-') + '.' + ext;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}
el('submit').onclick = () => {
  const missing = scenes.findIndex((s, i) => s.vote === null && i > frame);
  if (missing >= 0) return show(missing);
  const first = scenes.findIndex(s => s.vote === null);
  return first >= 0 ? show(first) : results();
};
el('open').onclick = () => { el('importError').textContent = ''; el('picker').showModal(); };
el('help').onclick = () => el('info').showModal();
for (const [id, input] of [['pick', 'files'], ['pickRoll', 'folder']]) {
  el(id).onclick = () => el(input).click();
  el(input).onchange = e => { loadLocal(e.target.files, input === 'folder'); e.target.value = ''; };
}
el('demo').onclick = () => start(demo);
el('software').onclick = () => start(software);
el('matched').onclick = () => start(matched);
el('reset').onclick = () => start(scenes);
el('review').onclick = () => { el('results').close(); void show(0); };
el('json').onclick = () => download('json');
el('csv').onclick = () => download('csv');
el('prev').onclick = () => show(frame - 1);
el('next').onclick = () => show(frame + 1);
el('side').onclick = () => { manualMode = true; switchView(false); };
el('solo').onclick = () => { manualMode = true; switchView(true); };
el('plus').onclick = () => viewer.magnify(1.5);
el('minus').onclick = () => viewer.magnify(1 / 1.5);
el('scale').onclick = () => viewer.magnify(0);
el('actual').onclick = viewer.actual;
el('reason').onchange = () => { scenes[frame].reason = el('reason').value; };
el('annotate').onclick = () => { el('note').value = scenes[frame].note; el('noteDialog').showModal(); el('note').focus(); };
el('save').onsubmit = e => {
  e.preventDefault();
  scenes[frame].note = el('note').value.trim();
  el('noteDialog').close();
  sync();
};
document.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey || e.repeat ||
      e.target.matches('input, textarea, select') || !scenes[frame]) return;
  const slot = letters.indexOf(e.key.toUpperCase());
  if (slot >= 0 && slot < scenes[frame].entries.length) voteFor(slot);
  else if (e.key === 'ArrowLeft') el('prev').click();
  else if (e.key === 'ArrowRight') el('next').click();
  else if (e.code === 'Space' && !e.target.matches('button')) {
    e.preventDefault();
    switchView(true, single ? (chosen + 1) % scenes[frame].entries.length : 0);
  }
});
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); loadLocal(e.dataTransfer.files, false); });
sync();
try {
  const pair = new URLSearchParams(location.search).get('pair');
  const manifest = ['nlp', 'filmlab'].includes(pair) ? pair : 'set';
  const response = await fetch('./generated/' + manifest + '.json', { cache: 'no-store' });
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw new Error();
  demo = await response.json();
  if (!demo.length) throw new Error();
  software = demo.filter(scene => scene.type === 'software');
  matched = matchedScenes(software);
  const set = new URLSearchParams(location.search).get('set');
  const initial = set === 'software' ? software : set === 'matched' ? matched : demo;
  el('comparisons').hidden = !software.length;
  el('matched').hidden = !matched.length;
  el('demo').hidden = false;
  const credits = el('credits').querySelector('div');
  const sources = new Set();
  for (const { credit, id } of demo) if (credit && !sources.has(credit.source)) {
    sources.add(credit.source);
    add(credits, 'p', id + ' · ' + credit.author + ' · ' + credit.source);
  }
  if (credits.children.length) add(credits, 'p', '原作与转换图按 CC BY-SA 4.0 许可。示例经 RAW 解码、自动转换和导出，部分样张缩小后用同一输入比较反相效果。https://creativecommons.org/licenses/by-sa/4.0/');
  el('credits').hidden = !credits.children.length;
  if (!scenes.length) {
    if (initial.length) start(initial);
    else {
      el('importError').textContent = '当前没有这组样片。请选择其他示例或导入照片。';
      el('picker').showModal();
    }
  }
} catch {
  el('credits').hidden = true;
  if (!scenes.length) el('picker').showModal();
}
