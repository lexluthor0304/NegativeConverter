// The commands of the studio. Those with a `title` are what a person finds by name or by key;
// those with an `about` are what an agent on the page can call (pageTools.js). `studio` is what
// main.js hands over: the functions behind the buttons.
import { CommandError } from './commands.js';
import { describePhoto, photoNumbers, resolvePhotos } from './photoReport.js';
import { FILMS, STYLES, AMOUNTS } from './editWords.js';

const PHOTOS = {
  description: 'Which photos: "open", "selected", "all", or a list of numbers or file names from read_roll. Left out, it is the open photo and those selected with it.',
  anyOf: [{ type: 'string', enum: ['open', 'selected', 'all'] }, { type: 'array', minItems: 1, items: { anyOf: [{ type: 'integer' }, { type: 'string' }] } }],
};
const input = (properties = {}, required = []) => ({ type: 'object', properties, required });
const share = about => ({ type: 'number', minimum: 0, maximum: 1, description: about });

export function studioCommands(studio) {
  const { state, scope } = studio;
  const open = () => studio.current();

  // ---- Why something cannot be done now ----
  const exporting = () => (studio.exporting() ? 'An export is running. It has to finish first.' : null);
  const noPhoto = () => exporting() || (!state.fileQueue.length ? 'No photo is open. The person has to choose or drop the scans: a page cannot take files by itself.'
    : !state.originalImageData ? 'The photo is still being opened.' : null);
  const noPrint = () => noPhoto() || (state.cropping ? 'The crop is being drawn. Apply or cancel it first.' : null);
  const settling = () => noPrint() || (studio.busy() ? 'The photo is still being prepared.' : null);
  const noRoll = () => noPhoto() || (state.fileQueue.length < 2 ? 'There is only one photo.' : null);

  // ---- For whom ----
  const items = photos => resolvePhotos(photos, { state, order: studio.order(), current: open(), taken: scope.active ? [open(), ...scope.others()] : [open()] });
  // Makes an edit to the photos named, through the same scope a person sets, and puts that back.
  async function edit(photos, make, signal) {
    if (photos === undefined) { await make(); await studio.settled(signal); return items(undefined); }
    const wanted = items(photos), kept = scope.active ? [open(), ...scope.others()] : null;
    if (!wanted.includes(open())) await studio.open(wanted[0], signal);
    await studio.settled(signal);
    scope.clear();
    if (wanted.length > 1) scope.extend(wanted);
    try {
      await make();
      await studio.settled(signal);
      studio.settleShared();
    } finally {
      scope.clear();
      if (kept?.includes(open())) scope.extend(kept);
    }
    return wanted;
  }
  const report = list => ({ photos: list.map(item => describePhoto(item, { state, order: studio.order(), current: open(), review: studio.review, settingsOf: studio.settingsOf })) });
  const edited = async (photos, make, signal) => report(await edit(photos, make, signal));

  const person = [
    { id: 'find', keys: ['mod+k', '?'], typing: true, run: () => studio.find() },
    { id: 'add_photos', title: 'add', button: 'studioAdd', keys: ['mod+o'], typing: true, unavailable: exporting, run: () => studio.add() },
    { id: 'open_export', title: 'export', button: 'exportBtn', keys: ['mod+e'], typing: true, unavailable: settling, run: () => studio.openExport() },
    { id: 'previous_photo', title: 'previousPhoto', keys: ['ArrowLeft'], repeat: true, unavailable: noRoll, run: () => studio.step('ArrowLeft') },
    { id: 'next_photo', title: 'nextPhoto', keys: ['ArrowRight'], repeat: true, unavailable: noRoll, run: () => studio.step('ArrowRight') },
    { id: 'whole_roll', title: 'lightTable', keys: ['g'], unavailable: noRoll, run: () => studio.showRoll() },
    { id: 'only_photo', title: 'onlyPhoto', keys: ['f'], unavailable: noPhoto, run: () => studio.showControls() },
    { id: 'select_roll', title: 'selectRoll', keys: ['mod+a'], unavailable: noRoll, run: () => scope.all() },
    { id: 'select_none', title: 'clearSelection', unavailable: () => (scope.active ? null : 'Nothing is selected.'), run: () => scope.clear() },
    { id: 'match_colors', title: 'scopeMatch', unavailable: () => settling() || (scope.active ? null : 'Select other photos first.'), run: () => studio.match('colour') },
    // While a tool is out some keys are the tool's, as in other editors: they come before what the keys do otherwise.
    { id: 'hand', keys: ['Space'], unavailable: () => (studio.wantsHand() ? null : 'The photo can be dragged as it is.'), run: () => studio.takeHand() },
    { id: 'brush_smaller', keys: ['['], repeat: true, unavailable: () => (studio.brushOut() ? null : 'No brush is out.'), run: () => studio.sizeBrush(-1) },
    { id: 'brush_larger', keys: [']'], repeat: true, unavailable: () => (studio.brushOut() ? null : 'No brush is out.'), run: () => studio.sizeBrush(1) },
    { id: 'compare', title: 'compare', button: 'beforeAfterBtn', keys: ['Space'], unavailable: () => (studio.canCompare() ? null : 'There is no print to compare.'), run: () => studio.compare() },
    { id: 'crop', title: 'crop', button: 'cropBtn', keys: ['r'], unavailable: settling, run: () => studio.crop() },
    { id: 'apply_crop', button: 'applyCropBtn', keys: ['Enter'], unavailable: () => (state.cropping ? null : 'No crop is being drawn.'), run: () => studio.applyCrop() },
    { id: 'auto_frame', title: 'findPicture', unavailable: settling, run: () => studio.autoFrame() },
    { id: 'full_frame', title: 'cropWhole', unavailable: settling, run: () => studio.fullFrame() },
    { id: 'rotate_left', title: 'rotateLeft', button: 'rotateLeftBtn', keys: ['['], unavailable: noPhoto, run: () => studio.turn(-90) },
    { id: 'rotate_right', title: 'rotateRight', button: 'rotateRightBtn', keys: [']'], unavailable: noPhoto, run: () => studio.turn(90) },
    { id: 'mirror', title: 'mirror', unavailable: settling, run: () => studio.mirror() },
    { id: 'pick_gray', title: 'balance', button: 'sampleWBBtn', keys: ['w'], unavailable: settling, run: () => studio.pickGray() },
    { id: 'dust', title: 'dust', unavailable: settling, run: () => studio.dust() },
    { id: 'correct_fading_switch', title: 'colorCorrect', unavailable: settling, run: () => studio.correctFading() },
    { id: 'zoom_in', title: 'zoomIn', button: 'zoomInBtn', keys: ['+', '='], repeat: true, unavailable: noPrint, run: () => studio.zoom('in') },
    { id: 'zoom_out', title: 'zoomOut', button: 'zoomOutBtn', keys: ['-'], repeat: true, unavailable: noPrint, run: () => studio.zoom('out') },
    { id: 'zoom_fit', title: 'zoomFit', keys: ['0'], unavailable: noPrint, run: () => studio.zoom('fit') },
    { id: 'zoom_pixels', title: 'zoomPixels', button: 'zoomResetBtn', keys: ['1'], unavailable: noPrint, run: () => studio.zoom('pixels') },
    { id: 'save_project', title: 'saveProject', keys: ['mod+s'], typing: true, unavailable: noPhoto, run: () => studio.saveProject() },
    { id: 'open_project', title: 'openProject', unavailable: exporting, run: () => studio.openProject() },
    { id: 'scan_phone', title: 'loupe', unavailable: () => exporting() || (studio.hasCamera() ? null : 'This device has no camera.'), run: () => studio.scanPhone() },
    { id: 'expired_roll', title: 'expiredModeOn', unavailable: () => noPhoto() || (state.expiredSession ? 'It is on already.' : null), run: () => studio.expiredRoll() },
    { id: 'close_photos', title: 'newSession', unavailable: noPhoto, run: () => studio.closePhotos() },
  ];

  const agent = [
    {
      id: 'read_roll', readOnly: true, input: input(),
      about: 'Lists the photos that are open, in the order on screen: number, file name, kind of film, print settings, framing, repairs, and what to check on each. Start here. An empty list means the person still has to choose or drop the scans.',
      run: () => ({
        ...report(studio.order().map(index => state.fileQueue[index])),
        edits_reach: scope.active ? items(undefined).map(item => photoNumbers(studio.order(), state.fileQueue).get(item)) : 'the open photo',
        amounts: Object.fromEntries(Object.entries(AMOUNTS).map(([name, { about, least, most, usual }]) => [name, `${about}: ${least} to ${most}, ${usual} is as it was measured`])),
      }),
    },
    {
      id: 'measure_photos', readOnly: true, input: input({ photos: PHOTOS }), unavailable: noPrint,
      about: 'Measures finished prints in numbers, since no picture leaves this page: how light, how deep the blacks and how bright the whites are, the color cast shared by the dark and the light end, and how a photo differs from its roll. Use it before and after adjust_print.',
      run: async ({ photos }, { signal }) => { await studio.settled(signal); return { photos: await studio.measure(items(photos)) }; },
    },
    {
      id: 'adjust_print', unavailable: settling,
      input: input({ photos: PHOTOS, relative: { type: 'boolean', description: 'true adds the amounts to what is set now. Otherwise they are set as given.' },
        ...Object.fromEntries(Object.entries(AMOUNTS).map(([name, { about, least, most }]) => [name, { type: 'number', minimum: least, maximum: most, description: about }])) }),
      about: 'Changes how photos print: brightness, contrast, warmth, green against magenta, red against cyan, saturation. The mask and the color balance are already taken care of, so small amounts do: 5 shows, 15 is a lot. One step of Undo.',
      run: async ({ photos, relative = false, ...amounts }, { signal }) => {
        const given = Object.entries(amounts).filter(([, value]) => value !== undefined);
        if (!given.length) throw new CommandError('input', `Name at least one amount: ${Object.keys(AMOUNTS).join(', ')}`);
        return edited(photos, () => studio.adjust(Object.fromEntries(given.map(([name, value]) => {
          const { key, least, most } = AMOUNTS[name];
          return [key, relative ? Math.min(Math.max(Number(state[key]) + value, least), most) : value];
        }))), signal);
      },
    },
    {
      id: 'set_style', unavailable: settling, input: input({ photos: PHOTOS, style: { type: 'string', enum: Object.keys(STYLES), description: 'natural prints as measured, warm like a late sun, vivid with clean strong color, soft with open shadows.' } }, ['style']),
      about: 'Chooses the style of the print. It sits on top of the measured balance and keeps the amounts of adjust_print.',
      run: ({ photos, style }, { signal }) => edited(photos, () => studio.style(STYLES[style]), signal),
    },
    {
      id: 'set_film', unavailable: settling, input: input({ photos: PHOTOS, film: { type: 'string', enum: Object.keys(FILMS) } }, ['film']),
      about: 'Says what is on the film when it was read wrongly: a color negative, a black-and-white negative, a slide or a finished print, or a black-and-white positive. The photos are converted again.',
      run: ({ photos, film }, { signal }) => edited(photos, () => studio.film(FILMS[film]), signal),
    },
    {
      id: 'frame_photo', unavailable: settling,
      input: input({ photos: PHOTOS,
        frame: { type: 'string', enum: ['find_picture', 'whole_scan'], description: 'find_picture finds the edges of the picture and straightens it; whole_scan takes the crop off.' },
        crop: { type: 'object', description: 'A crop in shares of the turned scan, from its top left corner.', properties: { left: share('left edge'), top: share('top edge'), width: share('width'), height: share('height') }, required: ['left', 'top', 'width', 'height'] },
        turn: { type: 'string', enum: ['left', 'right', 'around'] }, mirror: { type: 'boolean', description: 'true turns the film over, false turns it back.' } }),
      about: 'Frames photos: finds the picture on the scan, sets a crop, turns by a quarter, or mirrors film that was scanned from the wrong side. Several at once are done in the order mirror, turn, frame, crop.',
      run: async ({ photos, frame, crop, turn, mirror }, { signal }) => {
        if (frame === undefined && crop === undefined && turn === undefined && mirror === undefined) throw new CommandError('input', 'Name at least one of frame, crop, turn and mirror');
        if (crop && (crop.width <= 0 || crop.height <= 0 || crop.left + crop.width > 1.0001 || crop.top + crop.height > 1.0001)) throw new CommandError('input', 'crop has to lie within the scan: left + width and top + height are at most 1');
        return edited(photos, async () => {
          const step = async act => { await act(); await studio.settled(signal); };
          if (mirror !== undefined && mirror !== Boolean(state.mirrored)) await step(() => studio.mirror());
          if (turn) await step(() => studio.turn({ left: -90, right: 90, around: 180 }[turn]));
          if (frame) await step(() => (frame === 'find_picture' ? studio.autoFrame() : studio.fullFrame()));
          if (crop) await step(() => studio.cropTo(crop));
        }, signal);
      },
    },
    {
      id: 'remove_dust', unavailable: settling, input: input({ photos: PHOTOS, on: { type: 'boolean' } }, ['on']),
      about: 'Finds and repairs dust, hairs and scratches, or takes the repair off again. A photo that is not on screen is repaired when it is opened or exported.',
      run: ({ photos, on }, { signal }) => edited(photos, () => { if (Boolean(state.dustRemoval.enabled) !== on) studio.dust(); else studio.include({ dustRemoval: { ...state.dustRemoval } }); }, signal),
    },
    {
      id: 'correct_fading', unavailable: settling, input: input({ photos: PHOTOS, on: { type: 'boolean' } }, ['on']),
      about: 'Corrects film that aged: fog, faded layers, casts that differ between shadows and lights. For photos that stay flat or tinted after adjust_print; fresh film is better without.',
      run: ({ photos, on }, { signal }) => edited(photos, () => { if (Boolean(state.expiredEnabled) !== on) studio.correctFading(); else studio.include({ corrected: on }); }, signal),
    },
    {
      id: 'open_photo', unavailable: noPhoto, input: input({ photo: { anyOf: [{ type: 'integer' }, { type: 'string' }], description: 'Its number or file name from read_roll.' } }, ['photo']),
      about: 'Puts a photo on screen, for the person to look at.',
      run: async ({ photo }, { signal }) => { const [item] = items([photo]); await studio.open(item, signal); return report([item]); },
    },
    {
      id: 'split_scans', input: input({ photos: PHOTOS }), unavailable: settling,
      about: 'Makes a photo of each picture on a scan that shows several, such as a strip of film: read_roll says photos_on_scan. The scans stay in the list, left out of exports. Without photos it takes every such scan.',
      run: async ({ photos }, { signal }) => {
        const made = await studio.split(photos === undefined ? state.fileQueue.filter(item => studio.picturesTogether(item)) : items(photos));
        if (!made?.length) throw new CommandError('input', 'No scan of these shows several pictures.');
        await studio.settled(signal);
        return report(made);
      },
    },
    {
      id: 'select_photos', unavailable: noRoll, input: input({ photos: PHOTOS }, ['photos']),
      about: 'Selects photos on screen, so that the person’s own edits and the export reach them. "open" ends the selection.',
      run: async ({ photos }, { signal }) => {
        const wanted = items(photos);
        if (!wanted.includes(open())) await studio.open(wanted[0], signal);
        scope.clear();
        if (wanted.length > 1) scope.extend(wanted);
        return { selected: wanted.map(item => item.file.name) };
      },
    },
    {
      id: 'mark_checked', unavailable: noPhoto, input: input({ photos: PHOTOS }, ['photos']),
      about: 'Takes the "to check" marks off photos the person has approved.',
      run: ({ photos }) => { const list = items(photos); for (const item of list) studio.markChecked(item); return report(list); },
    },
    {
      id: 'export_photos', lasting: true, unavailable: settling,
      input: input({ photos: PHOTOS, format: { type: 'string', enum: ['jpeg', 'png', 'tiff', 'dng'] }, bits: { type: 'integer', enum: [8, 16], description: 'PNG and TIFF can keep 16 bits; JPEG has 8, DNG 16.' },
        quality: { type: 'integer', minimum: 1, maximum: 100, description: 'JPEG quality' }, film_border: { type: 'boolean', description: 'true prints the edge of the film around the picture.' } }),
      about: 'Saves finished photos to the person’s device as downloads, at full resolution. What is left out keeps the setting of the export menu. The browser may ask the person to allow several downloads.',
      run: async ({ photos = scope.active ? 'selected' : 'all', ...options }, { signal }) => studio.exportPhotos(items(photos).filter(item => !item.leftOut), options, signal),
    },
  ];

  const both = [
    { id: 'undo', title: 'undo', button: 'undoBtn', keys: ['mod+z'], repeat: true, input: input(), about: 'Takes back the last edit of the open photo, and what it did to the photos selected with it.',
      unavailable: () => noPrint() || (studio.canUndo() ? null : 'There is nothing to undo.'), run: async (_, { signal }) => { studio.undo(); await studio.settled(signal); return report([open()]); } },
    { id: 'redo', title: 'redo', button: 'redoBtn', keys: ['mod+shift+z', 'mod+y'], repeat: true, input: input(), about: 'Makes the edit again that undo took back.',
      unavailable: () => noPrint() || (studio.canRedo() ? null : 'There is nothing to redo.'), run: async (_, { signal }) => { studio.redo(); await studio.settled(signal); return report([open()]); } },
    { id: 'reset_colors', title: 'reset', input: input({ photos: PHOTOS }), about: 'Puts style and amounts back to what was measured. Framing and repairs stay.',
      unavailable: settling, run: ({ photos }, { signal }) => edited(photos, () => studio.reset(), signal) },
  ];
  return [...person, ...both, ...agent];
}
