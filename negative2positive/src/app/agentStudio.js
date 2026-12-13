// Loaded only in a local build made by scripts/agent.mjs. The driver supplies
// browser Files, never paths or network URLs. Keep at most one export Blob.
import { measureScan, assessScans, proofImage, fixedMask, readProfile } from './scanWorkflow.js';
import { measureTile, largeRepair, refreshQuality } from './conversionReview.js';
import { frameNeedsReview } from './reviewQueue.js';
import { filmTypeChoiceOf, filmTypeFieldsOfChoice } from './filmTypeOverride.js';
import { rollGroup } from './rollMembership.js';
import { aggregateExpiredRoll } from '../pipeline/expiredRescue.js';
import { serializeRollProject } from './rollProject.js';

export function installAgent(api) {
  const {
    state,
    processFileWithSettings,
    releaseOwnedPlanes,
    expiredInterpretation,
    imageDataToBlob,
    exportMetadataFor,
    queueItemHash,
    buildCurrentProject
  } = api;
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.hidden = true;
  input.id = 'ncAgentInput';
  document.body.append(input);
  let config,
    output,
    profile,
    checks = new Map();
  const samples = [],
    extras = new Map();
  let sheetCanvas;
  function recipe(item, settings) {
    if (profile.look) settings.look = profile.look;
    if (profile.map && !item.scanCell) settings.flatFieldId = profile.map.id;
    if (config.scenes) Object.assign(settings, checks.get(item)?.patch);
    Object.assign(settings, item.adjustments);
    if (config.dustMode === 'restore') Object.assign(settings.dustRemoval, { strength: 7, maxParticleSize: 60 });
  }
  const groups = new Map();
  window.ncAgent = {
    async start({ options, folders, station }) {
      profile = readProfile(station);
      if (profile.map) state.flatFields[profile.map.id] = profile.map;
      config = options;
      state.headlessBatch = true;
      state.currentFileIndex = -1;
      state.autoFrame.enabled = state.autoFrame.onImport = config.crop === 'auto';
      state.importFilmTypeAuto = config.film === 'auto';
      state.colorCorrectRoll = config.colorCorrect || config.matchRoll;
      state.dustRemoval.ai = false;
      const choice = config.film === 'bw-positive' ? 'bwPositive' : config.film;
      if (input.files.length !== folders.length) throw new Error('Incomplete file selection');
      state.fileQueue = Array.from(input.files, (file, index) => ({
        file,
        sourceIndex: index,
        id: crypto.randomUUID(),
        importId: folders[index],
        touchedKeys: new Set(),
        selected: true,
        settings: null,
        status: 'pending',
        filmTypeOverride: state.importFilmTypeAuto
          ? null
          : { ...filmTypeFieldsOfChoice(choice), positiveMode: 'correct' }
      }));
      if (config.split) {
        const expanded = [];
        for (const id of new Set(folders)) {
          const parents = state.fileQueue.filter((item) => item.importId === id);
          await Promise.all(parents.map(queueItemHash));
          const cells = await api.agentSplit(parents);
          for (const parent of parents) {
            const found = cells.filter(
              ({ hint }) => hint.parent.name === parent.file.name && hint.parent.hash === parent.hash
            );
            if (!found.length) expanded.push(parent);
            for (const { file, hint } of found) {
              const item = { ...parent, file, hash: undefined, id: crypto.randomUUID(), touchedKeys: new Set() };
              api.adoptScanCell(item, hint);
              expanded.push(item);
            }
          }
        }
        state.fileQueue = expanded;
      }
      return state.fileQueue.map((item) => ({ sourceIndex: item.sourceIndex, cell: item.scanCell?.index }));
    },
    async measure(index) {
      const item = state.fileQueue[index];
      const sample = await measureScan(api, item, null, { configureRecipe: (s) => recipe(item, s) });
      samples.push(sample);
      const settings = sample.prepared;
      if (config.matchRoll && settings.expiredAnalysis) {
        const interpretation = expiredInterpretation(settings);
        const key = JSON.stringify([rollGroup({ importId: item.importId, settings }), interpretation]);
        if (!groups.has(key)) groups.set(key, { interpretation, members: [] });
        groups.get(key).members.push({ item, analysis: settings.expiredAnalysis });
      }
    },
    match() {
      checks = assessScans(samples);
      samples.length = 0;
      for (const { interpretation, members } of groups.values()) {
        const roll = aggregateExpiredRoll(members.map((member) => member.analysis));
        if (!roll) continue;
        const match = { id: crypto.randomUUID(), interpretation, roll: { ...roll, strength: config.strength } };
        for (const { item } of members) item.expiredMatch = match;
      }
      groups.clear();
    },
    async render({ index, adjustments }) {
      output = null;
      extras.clear();
      const item = state.fileQueue[index];
      const ownedPlanes = [];
      const check = checks.get(item);
      item.adjustments = adjustments;
      let repair = false,
        maskCanvas;
      try {
        await queueItemHash(item);
        const image = await processFileWithSettings(item.file, null, {
          bitDepth: config.depth,
          silent: true,
          ownedPlanes,
          releaseEarly: true,
          enableDust: config.dust,
          configureRecipe: (s) => recipe(item, s),
          filterMask:
            config.dustMode === 'fixed'
              ? (mask, frame, s) =>
                  fixedMask(
                    mask,
                    frame,
                    check,
                    check && !s.lensCorrection?.enabled && !item.scanCell
                      ? api.localExposureGeometryFor(s, check)
                      : null
                  )
              : null,
          onMask: (mask, frame) => {
            repair = largeRepair(mask);
            if (!config.masks) return;
            maskCanvas = new OffscreenCanvas(frame.width, frame.height);
            const ctx = maskCanvas.getContext('2d');
            for (let y = 0; y < frame.height; y += 128) {
              const strip = ctx.createImageData(frame.width, Math.min(128, frame.height - y));
              for (let j = 0; j < strip.data.length; j += 4) {
                strip.data[j] = strip.data[j + 1] = strip.data[j + 2] = mask[y * frame.width + j / 4] ? 255 : 0;
                strip.data[j + 3] = 255;
              }
              ctx.putImageData(strip, 0, y);
            }
          }
        });
        const { width, height } = image;
        const { settings } = item;
        // Studio cannot replay a batch's cross-frame intersection on its own.
        // Never substitute unrestricted dust removal on project reopen.
        if (config.dustMode === 'fixed') settings.dustRemoval.enabled = false;
        const canvas = await proofImage(image);
        const ctx = canvas.getContext('2d');
        if (config.proofs) {
          const large = await proofImage(image, 2048);
          extras.set('proof', await large.convertToBlob({ type: 'image/jpeg', quality: 0.92 }));
        }
        if (maskCanvas) extras.set('mask', await maskCanvas.convertToBlob());
        if (config.contact) {
          if (!sheetCanvas) sheetCanvas = new OffscreenCanvas(1680, 1320);
          const sheet = sheetCanvas.getContext('2d');
          const x = (index % 6) * 280,
            y = Math.floor((index % 36) / 6) * 220;
          const scale = Math.min(256 / canvas.width, 176 / canvas.height);
          sheet.fillStyle = '#171719';
          sheet.fillRect(x, y, 280, 220);
          sheet.drawImage(
            canvas,
            x + 140 - (canvas.width * scale) / 2,
            y + 98 - (canvas.height * scale) / 2,
            canvas.width * scale,
            canvas.height * scale
          );
          sheet.fillStyle = '#ffffff';
          sheet.font = '15px monospace';
          sheet.fillText(index + 1 + '  ' + item.file.name, x + 10, y + 207, 258);
        }
        item.quality = measureTile(ctx.getImageData(0, 0, canvas.width, canvas.height), repair);
        item.thumbnailKind = 'processed';
        output = await imageDataToBlob(
          image,
          config.format,
          config.quality,
          config.depth,
          null,
          exportMetadataFor(settings, index + 1)
        );
        if (!output?.size) throw new Error('Encoder produced no data');
        return {
          width,
          height,
          bytes: output.size,
          check,
          stock: settings.filmEdge?.filmName,
          rendered16: Boolean(image.__image16),
          review: frameNeedsReview({ ...item, qualityWarnings: item.quality?.reasons }).reasons,
          extras: Object.fromEntries([...extras].map(([k, v]) => [k, v.size])),
          adjustments: Object.fromEntries(
            ['coreExposure', 'coreTemperature', 'coreTint', 'coreContrast', 'coreSaturation'].map((k) => [
              k,
              settings[k]
            ])
          ),
          film: filmTypeChoiceOf(settings),
          crop: settings.cropRegion,
          matched: Boolean(settings.expiredAnalysis?.roll)
        };
      } finally {
        releaseOwnedPlanes(...ownedPlanes);
      }
    },
    async sheet() {
      if (!sheetCanvas) return 0;
      output = await sheetCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.93 });
      sheetCanvas = null;
      return output.size;
    },
    async chunk({ offset, extra }) {
      const reader = new FileReader();
      const result = new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(reader.error);
      });
      reader.readAsDataURL((extra ? extras.get(extra) : output).slice(offset, offset + 1024 * 1024));
      return result;
    },
    finish(indices) {
      output = null;
      const queue = state.fileQueue;
      state.fileQueue = indices.map((index) => queue[index]);
      refreshQuality(state.fileQueue);
      return {
        project: serializeRollProject(buildCurrentProject()),
        reviews: state.fileQueue.map((item) => frameNeedsReview(item).reasons)
      };
    }
  };
}
