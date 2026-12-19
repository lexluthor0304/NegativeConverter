import { samplePlane, matchFloatRoll } from '../analysis/floatNegative.js';
import { filmModels, validateFilmModel } from '../silvercore/color/filmDensity.js';
import { ZipStoreWriter } from './zipStoreWriter.js';
import { floatLabText } from './floatLabText.js';
import '../styles/floatLab.css';

function markup(t) {
  const slider = (id, min, max, value, step) =>
    '<div class="fl-control"><div class="fl-row"><label for="fl-' + id + '">' + t[id] +
    '</label><output id="fl-' + id + '-value"></output></div><input type="range" id="fl-' +
    id + '" min="' + min + '" max="' + max + '" value="' + value + '" step="' + step + '"></div>';
  return `<header><strong id="fl-title">${t.title} · Float32</strong><button id="fl-close">${t.close} ×</button></header>
    <div class="fl-main">
      <div class="fl-preview"><canvas width="1" height="1"></canvas></div>
      <fieldset class="fl-controls">
        <small>${t.note}</small>
        <label>${t.frame}<select id="fl-file"></select></label>
        <div class="fl-row"><button id="fl-pick" class="fl-grow">${t.pick}</button><button id="fl-auto">${t.auto}</button></div>
        <label>${t.profile}<select id="fl-model">
          <option value="balanced">${t.balanced}</option><option value="linear">${t.linear}</option>
          <option value="soft">${t.soft}</option><option value="custom" hidden>${t.custom}</option>
        </select></label>
        <div class="fl-row"><button id="fl-load" class="fl-grow">${t.load} · JSON</button>
          <input type="file" accept=".json" id="fl-json" hidden><button id="fl-template">${t.template}</button></div>
        <small>${t.info}</small>
        ${slider('strength',0,100,100,1)}
        ${slider('exposure',-3,3,0,0.05)}
        ${slider('warmth',-1,1,0,0.01)}
        ${slider('tint',-1,1,0,0.01)}
        <label><input type="checkbox" id="fl-warm">${t.warm}</label>
        <label><input type="checkbox" id="fl-roll">${t.roll}</label>
        <small>${t.rollHelp}</small>
        <label>${t.space}<select id="fl-space">
          <option value="display-p3">Display P3 · TIFF 16</option><option value="srgb">sRGB · TIFF 16</option>
        </select></label>
      </fieldset>
    </div>
    <footer><span role="status" aria-live="polite"></span><button id="fl-reset">${t.reset}</button>
      <button id="fl-all">${t.all}</button><button id="fl-save">${t.export}</button></footer>`;
}

export function openFloatLab({ current, selected, language, decode, saveBlob, createBrowserZipWritable }) {
  if (!current || document.getElementById('floatLab')) return;
  const t = floatLabText(language);
  const files = selected.includes(current) ? selected : [current];
  const dialog = document.createElement('dialog');
  dialog.id = 'floatLab';
  dialog.setAttribute('aria-labelledby', 'fl-title');
  dialog.innerHTML = markup(t);
  const el = name => dialog.querySelector('#fl-' + name);
  const canvas = dialog.querySelector('canvas'), status = dialog.querySelector('[role=status]');
  const fieldset = dialog.querySelector('fieldset');
  for (const [index, file] of files.entries()) el('file').add(new Option(file.name, index));
  el('file').selectedIndex = files.indexOf(current);
  el('all').hidden = files.length < 2;
  el('roll').disabled = files.length < 3;
  const abort = new AbortController(), { signal } = abort;
  const worker = new Worker(new URL('../workers/floatNegativeWorker.js', import.meta.url), { type: 'module' });
  const neutrals = new Map();
  let picking = false;
  let pending, scheduled, calibration, version = 0, loaded = -1, ready = false;
  let plans = [], readings = new Map(), busy = false;
  function job(op, plane, options, plan) {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      pending = reject;
      worker.onerror = () => reject(new Error(t.bad));
      worker.onmessage = ({ data }) => {
        pending = null;
        if (data.error) reject(new Error(data.error));
        else resolve(data);
      };
      worker.postMessage({ op, plane, options, plan }, plane ? [plane.data.buffer] : []);
    });
  }
  function options() {
    const model = el('model').value;
    return { model, calibration: model === 'custom' ? calibration : null,
      strength: el('strength').valueAsNumber / 100, exposure: el('exposure').valueAsNumber,
      warmth: el('warmth').valueAsNumber, tint: el('tint').valueAsNumber,
      protectWarm: el('warm').checked, space: el('space').value };
  }
  function controls() {
    for (const key of ['exposure','strength','warmth','tint']) {
      const val = el(key).valueAsNumber;
      el(key + '-value').value = key === 'strength' ? val + '%' : val.toFixed(2) + (key === 'exposure' ? ' EV' : '');
    }
    const custom = el('model').value === 'custom';
    el('pick').disabled = custom || !ready || busy;
    el('pick').setAttribute('aria-pressed',String(picking));
    canvas.style.cursor = picking ? 'crosshair' : '';
    const manual = !custom && neutrals.has(el('file').selectedIndex);
    el('pick').textContent = picking ? t.picking : manual ? t.manual : t.pick;
    el('auto').disabled = custom || !manual;
    el('strength').disabled = el('model').value === 'linear';
    el('save').disabled = el('all').disabled = busy || !ready;
    el('reset').disabled = fieldset.disabled;
  }
  async function read(index) {
    const image = await decode(files[index], { signal, sharedPlanes: false });
    signal.throwIfAborted();
    if (!image.__image16) throw new Error(files[index].name + ' · ' + t.depth);
    return image.__image16;
  }
  async function meter(plane, index, opts) {
    return job('meter', samplePlane(plane,384), { ...opts, neutral: neutrals.get(index) });
  }
  async function refresh() {
    if (busy || signal.aborted) return;
    const request = version, index = el('file').selectedIndex;
    const opts = options(), roll = el('roll').checked;
    busy = true;
    controls();
    try {
      if (loaded !== index) {
        status.textContent = t.reading;
        canvas.hidden = true;
        const plane = await read(index);
        const proof = samplePlane(plane, 1200);
        await job('proof', proof);
        loaded = index;
        if (request !== version) return;
        if (!readings.has(index)) {
          const result = await meter(plane,index,opts);
          if (request !== version) return;
          readings.set(index, result.plan);
        }
      }
      for (const i of roll ? files.keys() : [index]) {
        if (request !== version) return;
        if (readings.has(i)) continue;
        status.textContent = t.reading + ' · ' + (i+1) + '/' + files.length;
        const result = await meter(await read(i),i,opts);
        if (request !== version) return;
        readings.set(i, result.plan);
      }
      if (request !== version) return;
      plans = roll ? matchFloatRoll(files.map((_, i) => readings.get(i))) : matchFloatRoll([readings.get(index)]);
      const plan = plans[roll ? index : 0];
      const image = await job('render', null, opts, plan);
      if (request !== version) return;
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d').putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
      canvas.hidden = false;
      status.textContent = 'sRGB · ' + (plan.shared ? t.shared + ' ' + plan.ev.toFixed(2) + ' EV' : t.single);
      ready = true;
    } catch (err) {
      status.textContent = err.message || t.bad;
    } finally {
      busy = false;
      controls();
      if (request !== version && !signal.aborted) schedule(false);
    }
  }
  function schedule(remeter) {
    if (signal.aborted) return;
    picking = false;
    if (remeter) readings = new Map();
    version++;
    ready = false;
    controls();
    clearTimeout(scheduled);
    scheduled = setTimeout(refresh, 60);
  }
  async function save(all) {
    if (busy || !ready) return;
    const opts = options();
    const jobs = all ? [...files.keys()] : [el('file').selectedIndex];
    picking = false;
    busy = fieldset.disabled = true;
    controls();
    const zipName = 'Negative-Converter-Float.zip', parts = [];
    let writer, saved = true, memory = 0;
    try {
      const stream = all ? await createBrowserZipWritable(zipName) : null;
      if (signal.aborted) {
        await stream?.writable.abort().catch(() => {});
        return;
      }
      if (all) writer = new ZipStoreWriter(stream?.writable || { write(chunk) { parts.push(chunk); } });
      for (const [step, i] of jobs.entries()) {
        signal.throwIfAborted();
        status.textContent = t.saving + ' · ' + (step+1) + '/' + jobs.length;
        const source = await read(i);
        if (all && !stream && (memory += source.data.byteLength) > 512 * 1024 * 1024) throw new Error(t.limit);
        const plan = el('roll').checked ? plans[i] : matchFloatRoll([readings.get(i)
          || (await meter(source,i,opts)).plan])[0];
        // The loader has returned a fresh decode. Never transfer the live editor's buffers.
        const data = source.data.buffer instanceof ArrayBuffer ? source.data : source.data.slice();
        const { blob } = await job('export', { data, width: source.width, height: source.height }, opts, plan);
        signal.throwIfAborted();
        const name = files[i].name.replace(/\.[^.]+$/, '').replace(/[\\/]/g,'_') + '-float.tif';
        if (writer) await writer.addBlob(name, blob);
        else saved = (await saveBlob(blob, name, 'image/tiff'))?.saved;
      }
      signal.throwIfAborted();
      if (writer) {
        await writer.close();
        signal.throwIfAborted();
        if (!stream) saved = (await saveBlob(new Blob(parts, { type: 'application/zip' }), zipName, 'application/zip'))?.saved;
      }
      status.textContent = saved ? t.done : t.cancel;
    } catch (error) {
      await writer?.abort().catch(() => {});
      status.textContent = error.name === 'AbortError' ? t.cancel : error.message || t.bad;
    } finally {
      fieldset.disabled = busy = false;
      controls();
    }
  }
  el('pick').onclick = () => { picking = !picking; controls(); };
  el('auto').onclick = () => {
    const index = el('file').selectedIndex;
    neutrals.delete(index);
    readings.delete(index);
    schedule(false);
  };
  canvas.onclick = event => {
    if (!picking || busy || !ready) return;
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(rect.width/canvas.width,rect.height/canvas.height);
    const x = (event.clientX - rect.left - rect.width/2) / (scale*canvas.width) + 0.5;
    const y = (event.clientY - rect.top - rect.height/2) / (scale*canvas.height) + 0.5;
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
    const index = el('file').selectedIndex;
    neutrals.set(index,[x,y]);
    readings.delete(index);
    schedule(false);
  };
  el('save').onclick = () => save(false);
  el('all').onclick = () => save(true);
  el('close').onclick = () => dialog.close();
  el('reset').onclick = () => {
    for (const input of fieldset.querySelectorAll('input[type=range]')) input.value = input.defaultValue;
    neutrals.clear();
    el('model').value = 'balanced';
    el('warm').checked = el('roll').checked = false;
    schedule(true);
  };
  fieldset.oninput = ({ target }) => {
    if (target === el('json') || target === el('space')) return;
    schedule(target === el('model') || target === el('strength'));
  };
  el('load').onclick = () => el('json').click();
  el('template').onclick = () => saveBlob(new Blob([JSON.stringify(filmModels.balanced, null, 2)],
    { type: 'application/json' }), 'film-density-example.json', 'application/json').catch(e => { status.textContent = e.message; });
  el('json').onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = '';
    try {
      if (file.size > 65536) throw new Error();
      const model = validateFilmModel(JSON.parse(await file.text()));
      if (signal.aborted || fieldset.disabled) return;
      calibration = model;
      el('model').querySelector('[value=custom]').hidden = false;
      el('model').value = 'custom';
      schedule(true);
    } catch { status.textContent = t.invalid; }
  };
  dialog.addEventListener('close', () => {
    clearTimeout(scheduled);
    abort.abort();
    pending?.(signal.reason);
    worker.terminate();
    dialog.remove();
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  schedule(true);
}
