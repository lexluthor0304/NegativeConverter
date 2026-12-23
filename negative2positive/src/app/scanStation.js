import { i18n } from './i18n.js';
import { label } from './stationLabels.js';
import { interpolateText } from './textUtils.js';
import { measureScan, assessScans, readProfile } from './scanWorkflow.js';
import { catalogue, calibrateLight, learnProfile, exportCube } from './stationProfiles.js';
import { serializeRollProject } from './rollProject.js';

const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const json = (value) => JSON.stringify(value, (_, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v), 2);
const baseName = (name) => name.replace(/[^\p{L}\p{N} _-]/gu, '_').slice(0, 80) || 'profile';
const text = (key, values) => {
  const lang = document.documentElement.lang;
  return interpolateText((key.startsWith('review') && i18n[lang]?.[key]) || label(lang, key), values);
};

// What a thing is about, and what there is to say about it.
const saying = (about, what) => about + (document.documentElement.lang.startsWith('en') ? ': ' : '：') + what;

export function mountScanStation(api) {
  const { state } = api;
  const selected = () => state.fileQueue.filter((item) => item.selected);
  // Opened from the menu. While scans are checked as they arrive, a line above the controls
  // says how the roll stands and opens it too.
  const trigger = el('button');
  trigger.type = 'button';
  trigger.id = 'stationOpen';
  $('studioScanGroup').append(trigger);
  const rail = trigger.cloneNode();
  rail.id = 'stationRail';
  $('studioPane-edit').prepend(rail);
  const dialog = el('dialog');
  dialog.id = 'scanStation';
  dialog.setAttribute('aria-labelledby', 'stationTitle');
  document.body.append(dialog);
  const head = el('header'),
    title = el('h2'),
    watch = el('label', null, 'station-watch'),
    watching = el('input'),
    nav = el('nav'),
    body = el('section'),
    status = el('footer');
  title.id = 'stationTitle';
  watching.id = 'stationWatch';
  watching.type = 'checkbox';
  status.setAttribute('role', 'status');
  function button(key, action, cls) {
    const node = el('button', text(key), cls);
    node.type = 'button';
    node.dataset.station = key;
    node.onclick = () => void task(action);
    return node;
  }
  let working = false,
    tab = 'roll',
    only = false,
    saved = [],
    reports = new WeakMap(),
    undo = null,
    cancel = false;
  const liveSamples = new Map();
  // Checks each scan as it arrives, and keeps the line above the controls up to date.
  let watchful = false;
  try {
    watchful = localStorage.getItem('nc-mode') === 'live';
  } catch {}
  function watchScans(on) {
    watchful = on;
    document.body.dataset.stationMode = on ? 'live' : '';
    rail.hidden = !on;
    if (!on) liveSamples.clear();
    watching.checked = on;
  }
  watching.onchange = () => {
    watchScans(watching.checked);
    try {
      localStorage.setItem('nc-mode', watchful ? 'live' : '');
    } catch {}
  };
  const close = el('button');
  close.onclick = () => {
    if (working) cancel = true;
    else dialog.close();
  };
  dialog.oncancel = (event) => {
    if (working) {
      event.preventDefault();
      cancel = true;
    }
  };
  watch.append(watching, el('span'));
  head.append(title, watch, close);
  dialog.append(head, nav, body, status);
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  for (const key of ['roll', 'rig', 'lab', 'archive'])
    nav.append(
      button(key, () => {
        tab = key;
        return reload();
      })
    );
  const translate = () => {
    for (const node of [trigger, rail, title]) node.textContent = text('title');
    close.textContent = text('close');
    watch.lastChild.textContent = text('watch');
    nav.querySelectorAll('button').forEach((btn) => (btn.textContent = text(btn.dataset.station)));
  };
  translate();
  watchScans(watchful);
  new MutationObserver(translate).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['lang']
  });
  const notify = (value) => {
    status.textContent = value;
  };
  const progress = (i, n) => {
    if (cancel) throw new DOMException('', 'AbortError');
    notify(i + 1 + ' / ' + n);
  };
  const ensure = () => {
    if (!selected().length) throw Error('noFiles');
    if (api.busy()) throw Error('busy');
  };
  async function task(action) {
    if (working) return;
    working = true;
    cancel = false;
    body.inert = true;
    nav.inert = true;
    watching.disabled = true;
    close.textContent = text('cancel');
    notify('');
    try {
      await action();
    } catch (e) {
      notify(e.name === 'AbortError' ? '' : saying(text('failed'), text(e.message)));
    } finally {
      working = false;
      body.inert = false;
      nav.inert = false;
      watching.disabled = false;
      close.textContent = text('close');
    }
  }
  async function reload() {
    saved =
      tab === 'roll' ? [] : (await catalogue('list', { type: tab })).sort((a, b) => b.date.localeCompare(a.date));
    draw();
  }
  dialog.onclose = () => {
    saved = [];
    body.replaceChildren();
  };
  for (const btn of [trigger, rail])
    btn.onclick = () => {
      $('studioMenu').open = false;
      if (btn === rail) tab = 'roll';
      if (!dialog.open) dialog.showModal();
      draw();
      void task(reload);
    };
  function draw() {
    for (const btn of nav.children) btn.setAttribute('aria-pressed', String(btn.dataset.station === tab));
    body.replaceChildren();
    if (tab === 'roll') drawRoll();
    else drawLibrary();
  }
  const entries = () => state.fileQueue.filter((item) => reports.has(item));
  function rollSummary() {
    const items = entries();
    const flagged = items.filter((item) => reports.get(item).warnings.length);
    return text('photos', { count: items.length }) + (flagged.length ? '   /   ' + text('issues', { count: flagged.length }) : '');
  }
  async function inspect(items, live = false) {
    const samples = [],
      errors = [];
    if (!live) ensure();
    for (const [i, item] of items.entries()) {
      if (!live) progress(i, items.length);
      if (!state.fileQueue.includes(item)) continue;
      try {
        samples.push(await measureScan(api, item, api.settings(item)));
      } catch (e) {
        errors.push([item, { warnings: ['unmeasured'], scene: 'unknown', error: e.message }]);
      }
    }
    if (cancel && !live) return;
    if (live && !watchful) return;
    if (live) {
      for (const sample of samples) liveSamples.set(sample.item, sample);
      for (const key of liveSamples.keys()) if (!state.fileQueue.includes(key)) liveSamples.delete(key);
    }
    const next = assessScans(live ? [...liveSamples.values()] : samples);
    if (!live) reports = new WeakMap();
    for (const [item, report] of [...next, ...errors]) reports.set(item, report);
    const last = reports.get(items.at(-1));
    if (live && last)
      api.toast(saying(items.at(-1).file.name, last.warnings.map(text).join(' / ') || text('ok')));
    rail.textContent = text('title') + '   /   ' + rollSummary();
    if (dialog.open && tab === 'roll') {
      draw();
      notify(rollSummary());
    }
  }
  async function apply(patches) {
    ensure();
    const changes = [];
    for (const [item, patch] of patches) {
      if (cancel) return;
      if (!item.selected || !state.fileQueue.includes(item) || !Object.keys(patch).length) continue;
      let settings = api.settings(item);
      if (!settings && !item.pendingFrameEdit && !item.provisional) {
        const ownedPlanes = [];
        try {
          const result = await api.processFileWithSettings(item.file, null, {
            stage: 'settings',
            silent: true,
            ownedPlanes,
            updateItemSettings: false
          });
          settings = result.settings;
        } finally {
          api.releaseOwnedPlanes(...ownedPlanes);
        }
      }
      if (!settings || item.pendingFrameEdit || item.provisional) throw Error('busy');
      const before = Object.fromEntries(Object.keys(patch).map((k) => [k, structuredClone(settings[k] ?? null)]));
      changes.push({ item, before, patch, settings });
    }
    if (!changes.length) throw Error('noChange');
    if (cancel) return;
    ensure();
    api.apply(changes);
    undo = changes.map(({ item, before, patch }) => ({ item, before, patch }));
    draw();
    notify(text('applied', { count: changes.length }));
  }
  function revert() {
    if (api.busy()) throw Error('busy');
    if (
      undo.some(
        ({ item, patch }) =>
          !state.fileQueue.includes(item) ||
          Object.keys(patch).some((key) => json(api.settings(item)?.[key]) !== json(patch[key]))
      )
    )
      throw Error('changed');
    api.apply(undo.map(({ item, before }) => ({ item, patch: before })));
    undo = null;
    draw();
    notify(text('undo'));
  }
  function drawRoll() {
    const items = entries();
    const actions = el('div', null, 'station-actions');
    actions.append(button('inspect', () => inspect(selected()), 'primary'));
    if (items.length) {
      actions.append(
        button('scenes', () => {
          const patches = items.map((item) => {
            const patch = reports.get(item).patch || {};
            const settings = api.settings(item);
            if (
              item.selected &&
              Object.keys(patch).some(
                (key) =>
                  settings?.[key] ||
                  (key !== 'coreExposure' && (settings?.grayPointSampled || settings?.wbUserOverride))
              )
            )
              throw Error('changed');
            return [item, patch];
          });
          return apply(patches);
        }),
        button('report', () =>
          api.saveBlob(
            new Blob([json(items.map((item) => ({ name: item.file.name, ...reports.get(item) })))], {
              type: 'application/json'
            }),
            'scan-check.json',
            'application/json'
          )
        )
      );
    }
    body.append(el('p', text('hint')), actions);
    if (undo) actions.append(button('undo', revert));
    if (!items.length) return;
    const summary = el('div', null, 'station-actions');
    const filter = button('filter', () => {
      only = !only;
      draw();
    });
    filter.setAttribute('aria-pressed', String(only));
    summary.append(el('strong', rollSummary()));
    if (only || items.some((item) => reports.get(item).warnings.length)) summary.append(filter);
    body.append(summary);
    for (const item of items) {
      const report = reports.get(item);
      if (only && !report.warnings.length) continue;
      const detail = el('div', null, 'station-detail');
      detail.hidden = true;
      const row = button(
        'measurements',
        () => {
          detail.hidden = !detail.hidden;
          row.setAttribute('aria-expanded', String(!detail.hidden));
          if (!detail.hidden) detail.scrollIntoView({ block: 'nearest' });
        },
        'station-frame'
      );
      row.setAttribute('aria-expanded', 'false');
      row.title = text('measurements');
      const open = button('editor', async () => {
        const i = state.fileQueue.indexOf(item);
        if (i < 0) throw Error('changed');
        dialog.close();
        await api.switchToFile(i);
      });
      row.replaceChildren();
      const img = el('img');
      img.alt = '';
      if (report.thumb || item.thumbnail) img.src = report.thumb || item.thumbnail;
      const name = el('div', item.file.name);
      name.append(el('small', text(report.scene) + '   /   ' + text('focus') + ' ' + (report.focus ?? '–')));
      const zones = el('div', null, 'station-zones');
      for (const [index, zone] of (report.zones || []).entries()) {
        const node = el('i');
        node.style.opacity = zone == null ? 0.12 : Math.max(0.3, Math.min(1, zone));
        if (report.weak?.includes(index)) node.className = 'weak';
        zones.append(node);
      }
      const flags = el(
        'div',
        report.warnings.map(text).join(' / ') || text('ok'),
        report.warnings.length ? 'warn' : ''
      );
      if (report.duplicateOf) flags.append(el('small', report.duplicateOf));
      if (report.gap) flags.append(el('small', report.gap.join(' → ')));
      const more = el('div');
      if (report.zones) {
        const grid = el('div', null, 'station-grid');
        for (const [index, zone] of report.zones.entries()) {
          grid.append(el('span', zone == null ? '–' : zone.toFixed(2), report.weak.includes(index) ? 'warn' : ''));
        }
        const maximum = (rates) => (Math.max(...rates) * 100).toFixed(1) + '%';
        const values = ['coreExposure', 'coreTemperature', 'coreTint'].map((k) => report.patch[k] || 0);
        const info = el('div');
        info.append(
          el('strong', `${report.width} × ${report.height}, ${report.depth} bit`),
          el('small', text('clipping') + '   ' + maximum(report.highlights) + ' / ' + maximum(report.shadows)),
          el('small', text('suggested') + '   ' + values.join(' / '))
        );
        const panel = el('div');
        panel.append(grid, el('small', text('sensorGrid')));
        detail.append(panel);
        more.append(info);
      } else if (report.error) more.append(el('small', report.error));
      more.append(open);
      detail.append(more);
      row.append(img, name, zones, flags);
      body.append(row, detail);
    }
    if (only && !items.some((item) => reports.get(item).warnings.length)) {
      body.append(el('p', text('emptyFilter')));
    }
  }
  function drawLibrary() {
    const area = tab,
      form = el('div', null, 'station-form'),
      name = el('input'),
      extra = el('input'),
      files = el('input');
    name.setAttribute('aria-label', text('name'));
    extra.setAttribute('aria-label', text(area === 'rig' ? 'equipment' : 'location'));
    name.placeholder = text('name');
    name.maxLength = 80;
    name.id = 'stationName';
    extra.placeholder = text(area === 'rig' ? 'equipment' : 'location');
    extra.maxLength = 200;
    files.type = 'file';
    files.id = 'stationFiles';
    files.multiple = area === 'lab';
    files.accept = area === 'lab' ? 'image/jpeg,image/png' : $('fileInput').accept;
    form.append(name);
    if (area !== 'lab') form.append(extra);
    if (area !== 'archive') {
      // The picker's own button speaks the browser's language, not the page's.
      const picking = el('div', null, 'station-files'),
        choose = el('button', text(area === 'rig' ? 'light' : 'references')),
        chosen = el('span');
      choose.type = 'button';
      choose.onclick = () => files.click();
      files.hidden = true;
      files.onchange = () => {
        const names = [...files.files].map((file) => file.name);
        chosen.textContent = names.length > 3 ? text('photos', { count: names.length }) : names.join(', ');
      };
      picking.append(choose, chosen, files);
      const row = el('div', null, 'station-actions');
      row.append(picking);
      form.append(row);
    }
    (form.querySelector('.station-actions') ?? form).append(
      button(
        'save',
        async () => {
          const title = name.value.trim();
          if (!title) throw Error('missingName');
          const record = {
            name: title,
            date: new Date().toISOString(),
            id: crypto.randomUUID(),
            type: area,
            note: extra.value
          };
          if (area === 'archive') {
            ensure();
            record.project = await api.project();
            record.metadata = state.rollMetadata;
          } else {
            let payload;
            if (area === 'rig') {
              if (!files.files.length) throw Error('blank');
              const file = files.files[0];
              const image = await api.loadFileToImageData(file);
              try {
                payload = calibrateLight(image, file.name);
              } finally {
                api.releaseOwnedPlanes(image);
              }
            } else {
              ensure();
              payload = await learnProfile(api, selected(), [...files.files], title, progress);
            }
            record.profile = { kind: 'nc-station-1', name: title, equipment: extra.value, ...payload };
          }
          if (cancel) return;
          await catalogue('save', record);
          await reload();
          notify(text('saved'));
        },
        'primary'
      )
    );
    body.append(el('p', text(area + 'Hint')), form);
    if (undo) form.append(button('undo', revert));
    const search = el('input');
    search.type = 'search';
    search.setAttribute('aria-label', text('search'));
    search.placeholder = text('search');
    search.className = 'station-search';
    if (saved.length) body.append(search);
    const list = el('div');
    body.append(list);
    function filter() {
      list.replaceChildren();
      for (const record of saved.filter(
        (r) =>
          r.type === area &&
          JSON.stringify([r.date, r.name, r.note, r.metadata, r.rating])
            .toLowerCase()
            .includes(search.value.trim().toLowerCase())
      )) {
        const row = el('div', null, 'station-entry'),
          info = el('div', record.name);
        const profile = record.profile;
        const details = [record.date.slice(0, 10), record.note];
        if (record.project) details.push(text('photos', { count: record.project.files.length }));
        if (profile?.validation)
          details.push(
            text('distance', { before: profile.validation.deltaBefore.toFixed(1), after: profile.validation.deltaAfter.toFixed(1) })
          );
        if (profile?.reference)
          details.push(
            profile.reference.width + ' × ' + profile.reference.height,
            text('level') + ' ' + Math.round(profile.reference.mean * 100) + '%',
            text('falloff') + ' ' + Math.round(profile.reference.falloff * 100) + '%'
          );
        info.append(el('small', details.filter(Boolean).join('  /  ')));
        row.append(info);
        if (record.project) {
          const rate = el('select');
          rate.setAttribute('aria-label', text('rate'));
          for (let n = 0; n <= 5; n++) rate.append(new Option(n ? text('rate') + ' ' + n : '–', n));
          rate.value = record.rating || 0;
          rate.onchange = () =>
            void task(async () => {
              record.rating = +rate.value;
              await catalogue('save', record);
            });
          row.append(
            rate,
            button('open', async () => {
              if (api.busy()) throw Error('busy');
              dialog.close();
              await api.openProjectFile(new File([serializeRollProject(record.project)], 'archive.ncroll.json'));
            })
          );
        } else {
          const use = button('apply', () => {
            ensure();
            const { look, map } = readProfile(profile);
            if (map) api.registerFlatField(map);
            return apply(
              selected()
                .filter((item) => !map || (!item.scanCell && item.file.name !== map.source))
                .map((item) => [item, map ? { flatFieldId: map.id } : { look }])
            );
          });
          use.textContent = text('apply', { count: selected().length });
          if (selected().length) row.append(use);
          if (profile.look)
            row.append(
              button('.cube', () =>
                api.saveBlob(new Blob([exportCube(profile.look)]), baseName(record.name) + '.cube')
              )
            );
        }
        row.append(
          button('export', () =>
            api.saveBlob(
              new Blob([profile ? json(profile) : serializeRollProject(record.project)], {
                type: 'application/json'
              }),
              baseName(record.name) + (profile ? '.station.json' : '.ncroll.json'),
              'application/json'
            )
          )
        );
        row.append(
          button('remove', async () => {
            if (!await api.confirm(text('confirm'))) return;
            await catalogue('delete', record);
            await reload();
          })
        );
        list.append(row);
      }
      if (!list.childElementCount) list.append(el('p', text('none')));
    }
    search.oninput = filter;
    filter();
  }

  let queue = Promise.resolve();
  return {
    arrive(items) {
      if (!watchful) return;
      queue = queue.then(() => inspect(items, true)).catch((e) => api.toast(e.message));
    },
    reset() {
      reports = new WeakMap();
      liveSamples.clear();
      undo = null;
      rail.textContent = text('title');
    }
  };
}
