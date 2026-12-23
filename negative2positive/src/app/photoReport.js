// What can be said about a photo in words and numbers, for an agent that cannot see it and is
// given no picture: settings by the names a person reads, the framing in shares of the scan.
import { filmTypeChoiceOf } from './filmTypeOverride.js';
import { picturesOf } from '../analysis/pictureCuts.js';
import { CommandError } from './commands.js';
import { FILMS, nameOf, stylesOf } from './editWords.js';

const round = (value, digits = 3) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : null);

/** Each photo's number: its place in the list as it is shown, from 1. */
export function photoNumbers(order, queue) {
  return new Map(order.map((index, at) => [queue[index], at + 1]));
}

/** The photos a list of numbers and names means, or one of the words for them. */
export function resolvePhotos(photos, { state, order, current, taken }) {
  const shown = order.map(index => state.fileQueue[index]);
  if (photos === undefined || photos === 'selected') return taken.filter(Boolean);
  if (photos === 'open') return [current].filter(Boolean);
  if (photos === 'all') return shown.filter(item => !item.leftOut);
  const plain = name => String(name).trim().toLowerCase();
  const stem = name => plain(name).replace(/\.[^.]+$/, '');
  return [...new Set(photos.map(entry => {
    if (typeof entry === 'number') {
      if (!shown[entry - 1]) throw new CommandError('input', `There is no photo ${entry}; they are numbered 1 to ${shown.length}`);
      return shown[entry - 1];
    }
    const exact = shown.filter(item => plain(item.file.name) === plain(entry));
    const found = exact.length ? exact : shown.filter(item => stem(item.file.name) === stem(entry));
    if (found.length === 1) return found[0];
    throw new CommandError('input', found.length ? `${found.length} photos are called ${entry}; use their numbers` : `No photo is called ${entry}`);
  }))];
}

/** One photo as an agent reads it. settingsOf(item): its recipe, or null before it was measured. */
export function describePhoto(item, { state, order, current, review, settingsOf }) {
  const settings = settingsOf(item), size = settings?.size || null;
  const crop = settings?.cropRegion, frame = size && crop ? size : null, pictures = picturesOf(settings?.autoFrameMeta);
  return {
    number: photoNumbers(order, state.fileQueue).get(item), name: item.file.name,
    ...(item === current ? { open: true } : {}),
    ...(state.picking && item.selected ? { selected: true } : {}),
    ...(item.leftOut ? { left_out_of_exports: true } : {}),
    ...(item.unreadable || item.status === 'error' ? { failed: item.unreadable || item.error || 'It could not be read.' } : {}),
    ...(item.scanCell ? { cut_from: item.scanCell.parent.name } : pictures ? { photos_on_scan: pictures.length } : {}),
    ...(settings ? {
      film: nameOf(FILMS, filmTypeChoiceOf(settings)),
      ...stylesOf(settings),
      framing: {
        turned: round(Number(settings.rotationAngle) || 0, 2), mirrored: Boolean(settings.mirrored),
        crop: !crop ? 'none' : frame ? { left: round(crop.left / frame.width), top: round(crop.top / frame.height), width: round(crop.width / frame.width), height: round(crop.height / frame.height) } : 'set',
      },
      dust_removed: Boolean(settings.dustRemoval?.enabled), ...(settings.dustSpots ? { dust_spots: settings.dustSpots } : {}), fading_corrected: Boolean(settings.expiredEnabled),
    } : item.unreadable || item.status === 'error' ? {} : { waiting: 'It has not been measured yet.' }),
    to_check: review(item).map(reason => TO_CHECK[reason] || reason),
  };
}

const TO_CHECK = {
  reviewLoadError: 'the file could not be read', reviewHighlights: 'much of it is pure white', reviewShadows: 'much of it is pure black',
  reviewBlue: 'the blue layer has no picture in it', reviewRepair: 'dust removal repaired a large area', reviewDeviation: 'its light or color is unlike the rest of the roll',
  reviewFrame: 'the edges of the picture are uncertain', reviewFilmType: 'the kind of film is uncertain', reviewWhiteBalance: 'the color balance is uncertain',
  reviewDx: 'the film edge says it is another kind of film',
};

/** The numbers of a finished print (conversionReview.js measureTile), in shares and in words. */
export function describePrint(measured) {
  if (!measured) return null;
  const share = value => round(value / 255);
  const { light, darkest, brightest, castRg, castBg } = measured;
  const tint = [castRg > 6 ? 'red' : castRg < -6 ? 'cyan' : null, castBg > 6 ? 'blue' : castBg < -6 ? 'yellow' : null].filter(Boolean);
  return {
    average_light: share(light), darkest: share(darkest), brightest: share(brightest),
    // What the shadows and the lights share is a cast; a coloured subject is not.
    cast: tint.length ? tint.join(' and ') : 'none', cast_red_over_green: share(castRg), cast_blue_over_green: share(castBg),
    remarks: [light < 62 && brightest < 190 && 'dark all over', light > 190 && darkest > 60 && 'pale all over', darkest > 50 && 'no real black', brightest < 190 && 'no real white',
      ...measured.reasons.map(reason => TO_CHECK[reason] || reason)].filter(Boolean),
  };
}
