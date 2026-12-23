/**
 * Whether the frame of a photo is one to look at: `meta` is what finding it left
 * (autoFrameMeta). A photo that was not cropped is, when something lies around its
 * picture (scanSurround.js); a scan that is all picture had nothing to crop. A frame
 * that a person set is theirs.
 */
export function frameAsks(meta) {
  if (!meta || meta.appliedMode === 'manual') return false;
  return Boolean(meta.analysisNeedsReview || meta.frameIncomplete || (meta.appliedMode === 'crop' ? meta.lowConfidenceApplied : meta.surround));
}

/**
 * The open photo's frame, for the bar on top: `status`, what is being done about it or what
 * was, and `key`, that of the words for it. No words for a frame that was found, that had
 * nothing around it, or that a person cut or looked at. `pictures`: those of a scan that
 * shows several, to be split.
 */
export function frameNotice(meta, { preparing = false, detecting = false, pictures = null, reviewed = false } = {}) {
  if (preparing) return { key: 'preparingOriginal', status: 'preparing' };
  if (detecting) return { key: 'detectingFrame', status: 'detecting' };
  if (pictures) return { key: 'splitPictures', status: 'pictures' };
  const status = meta?.appliedMode || '';
  if (reviewed || !frameAsks(meta)) return { key: null, status };
  return { key: meta.analysisNeedsReview ? 'analysisReview' : status === 'crop' ? 'frameApplied' : meta.frameIncomplete ? 'frameIncomplete' : 'frameReview', status };
}

// Reasons are translation keys. Merely opening a frame never acknowledges it.
// `areaPending`: Apply Crop's crop-area detection is still deciding the live
// photo's image area (#245). Its frame is not flagged until it ends: the miss
// outcome the photo was converted with meanwhile may yet be a hit (R1-148).
export function frameNeedsReview(item, liveState = null, { areaPending = false } = {}) {
  const s = liveState || item?.settings || {};
  const reasons = [];
  if (item?.status === 'error' || item?.error || item?.unreadable) reasons.push('reviewLoadError');
  if (!s.reviewed) {
    // Someone who edited the photo had its tones and colours before their eyes.
    const seen = Boolean(item?.userEdited);
    if (!seen && item?.qualityWarnings?.length) reasons.push(...item.qualityWarnings);
    const meta = liveState?.autoFrame?.lastDiagnostics || s.autoFrameMeta;
    if (!areaPending && frameAsks(meta)) reasons.push('reviewFrame');
    if (s.filmTypeSource !== 'manual' && s.filmTypeConfidence === 'low') reasons.push('reviewFilmType');
    if (!seen && !s.grayPointSampled && !s.wbUserOverride && s.wbAutoConfidence === 'low') reasons.push('reviewWhiteBalance');
    // Clear marks on B&W film typed a B&W positive are its reversal edge print.
    if (s.filmTypeSource !== 'manual' && s.filmEdge?.found && s.filmEdge.polarity === 'light' && s.filmEdge.filmKind && s.filmEdge.filmKind !== 'positive'
      && !(s.filmEdge.filmKind === 'bw' && s.filmType === 'positive' && s.positiveMonochrome === true)) reasons.push('reviewDx');
  }
  return { needs: reasons.length > 0, reasons };
}
