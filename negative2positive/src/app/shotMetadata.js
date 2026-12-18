import { clampBetween } from './recipeValues.js';

export function createShotMetadata() {
  // A photo's shot data for lens correction (#278): the focal length and
  // aperture its file's metadata gives (a RAW file's, extractRawLensMetadata),
  // by file, recorded by every decode that reads it. Zero or missing values
  // (a manual lens reports none) are unknown.
  const shotMetadataByFile = new WeakMap();
  function rememberShotMetadata(file, metadata) {
    if (!file || typeof file !== 'object' || !metadata || typeof metadata !== 'object') return;
    const known = value => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null);
    const shot = { focal: known(metadata.focal), aperture: known(metadata.aperture) };
    if (shot.focal !== null || shot.aperture !== null) shotMetadataByFile.set(file, shot);
  }
  function shotMetadataFor(file) {
    return (file && typeof file === 'object' && shotMetadataByFile.get(file)) || null;
  }

  // A lens block's focal length and aperture are the photo's: what its file's
  // metadata gives (`shot`, source 'metadata'), unless the user typed the
  // value for the photo (source 'user'). `replaceUser`: for a new photo's
  // block taken over from another photo, whose typed values were typed for
  // that one. Mutates `params`; returns whether anything changed.
  function applyShotMetadata(params, shot, { replaceUser = false } = {}) {
    if (!params || !shot) return false;
    let changed = false;
    for (const [key, min, max] of [['focal', 1, 10_000], ['aperture', 0.5, 512]]) {
      const sourceKey = `${key}Source`;
      if (!Number.isFinite(shot[key]) || shot[key] <= 0 || (params[sourceKey] === 'user' && !replaceUser)) continue;
      const value = clampBetween(shot[key], min, max);
      if (params[key] !== value || params[sourceKey] !== 'metadata') changed = true;
      params[key] = value;
      params[sourceKey] = 'metadata';
    }
    return changed;
  }

  // A photo's lens block after a copy from another (apply to selected, the
  // roll reference): its own focal length and aperture stay, from its
  // file's metadata or as it had them, unless the copied ones were typed.
  function withReceivingShot(copied, previous, shot) {
    if (!copied?.params) return copied;
    const params = { ...copied.params };
    for (const key of ['focal', 'aperture']) {
      const sourceKey = `${key}Source`;
      if (params[sourceKey] === 'user') continue;
      const own = previous?.params && (previous.params[sourceKey] === 'metadata' || previous.params[sourceKey] === 'user');
      if (own && Number.isFinite(Number(previous.params[key]))) {
        params[key] = Number(previous.params[key]);
        params[sourceKey] = previous.params[sourceKey];
      }
    }
    applyShotMetadata(params, shot);
    return { ...copied, params };
  }

  return {
    applyShotMetadata, shotMetadataFor, rememberShotMetadata, withReceivingShot
  };
}
