// Loaded only in a local build made by scripts/agent.mjs. The driver supplies
// browser Files, never paths or network URLs. Keep at most one export Blob.
import { measureTile, largeRepair, refreshQuality } from './conversionReview.js';
import { frameNeedsReview } from './reviewQueue.js';
import { filmTypeChoiceOf, filmTypeFieldsOfChoice } from './filmTypeOverride.js';
import { rollGroup } from './rollMembership.js';
import { aggregateExpiredRoll } from '../pipeline/expiredRescue.js';
import { serializeRollProject } from './rollProject.js';

export function installAgent({ state, processFileWithSettings, releaseOwnedPlanes, expiredInterpretation,
  imageDataToBlob, exportMetadataFor, queueItemHash, buildCurrentProject }) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.hidden = true;
  input.id = 'ncAgentInput';
  document.body.append(input);
  let config, output;
  const groups = new Map();
  window.ncAgent = {
    start({ options, folders }) {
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
        file, id: crypto.randomUUID(), importId: folders[index], touchedKeys: new Set(),
        selected: true, settings: null, status: 'pending',
        filmTypeOverride: state.importFilmTypeAuto ? null : { ...filmTypeFieldsOfChoice(choice), positiveMode: 'correct' }
      }));
    },
    async measure(index) {
      const item = state.fileQueue[index];
      const ownedPlanes = [];
      try {
        let settings;
        await processFileWithSettings(item.file, null, {
          tileMaxDimension: 512, silent: true, ownedPlanes, updateItemSettings: false,
          onPreparedSettings: value => { settings = value; }
        });
        if (!settings?.expiredAnalysis) return;
        const interpretation = expiredInterpretation(settings);
        const key = JSON.stringify([rollGroup({ importId: item.importId, settings }), interpretation]);
        if (!groups.has(key)) groups.set(key, { interpretation, members: [] });
        groups.get(key).members.push({ item, analysis: settings.expiredAnalysis });
      } finally {
        releaseOwnedPlanes(...ownedPlanes);
      }
    },
    match() {
      for (const { interpretation, members } of groups.values()) {
        const roll = aggregateExpiredRoll(members.map(member => member.analysis));
        if (!roll) continue;
        const match = { id: crypto.randomUUID(), interpretation, roll: { ...roll, strength: config.strength } };
        for (const { item } of members) item.expiredMatch = match;
      }
      groups.clear();
    },
    async render(index) {
      output = null;
      const item = state.fileQueue[index];
      const ownedPlanes = [];
      let repair = false;
      try {
        await queueItemHash(item);
        const image = await processFileWithSettings(item.file, null, {
          bitDepth: config.depth, silent: true, ownedPlanes, releaseEarly: true, enableDust: config.dust,
          onMask: mask => { repair = largeRepair(mask); }
        });
        const { width, height } = image;
        const { settings } = item;
        const scale = Math.min(1, 256 / Math.max(width, height));
        const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
        const ctx = canvas.getContext('2d');
        const bitmap = await createImageBitmap(image);
        try { ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height); } finally { bitmap.close(); }
        item.quality = measureTile(ctx.getImageData(0, 0, canvas.width, canvas.height), repair);
        item.thumbnailKind = 'processed';
        output = await imageDataToBlob(image, config.format, config.quality, config.depth, null, exportMetadataFor(settings, index + 1));
        if (!output?.size) throw new Error('Encoder produced no data');
        return { width, height, bytes: output.size, film: filmTypeChoiceOf(settings),
          crop: settings.cropRegion, matched: Boolean(settings.expiredAnalysis?.roll) };
      } finally {
        releaseOwnedPlanes(...ownedPlanes);
      }
    },
    async chunk(offset) {
      const reader = new FileReader();
      const result = new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(reader.error);
      });
      reader.readAsDataURL(output.slice(offset, offset + 1024 * 1024));
      return result;
    },
    finish(indices) {
      output = null;
      state.fileQueue = indices.map(index => state.fileQueue[index]);
      refreshQuality(state.fileQueue);
      return { project: serializeRollProject(buildCurrentProject()),
        reviews: state.fileQueue.map(item => frameNeedsReview(item).reasons) };
    }
  };
}
