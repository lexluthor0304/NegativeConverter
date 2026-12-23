// Where the roll stands and how wide the card is, so that the open photo gets as much of the
// window as there is. Pure: the size in, the arrangement out (studioFrame.js puts it on the
// page). A person who drags a divider has the last word; `saved` is what they left.

const PHOTO = 3 / 2;     // most frames lie on their long side
const AROUND = 36;       // the margin of the print and the dark beside it, both sides together
const NARROW = 860;      // under this the print, the roll and the card stack
const LOW = { height: 500, least: 560, most: 1000, roll: 640 }; // a phone on its side, and from where it has room for the roll
const TOOLS = 1180;      // from here the tools fit in the bar on top

export const CARD = Object.freeze({ width: 328, columns: 656, least: 300, most: 760 });
export const ROLL = Object.freeze({
  below: { size: 124, least: 96, most: .5 },   // one row of frames under the print
  beside: { size: 158, phone: 112, least: 124, most: .5 }, // one column of them on its left
});
const FRAME_COLUMN = 148;

// Around a frame on the sheet: the perforations and the name under it, and the gap to the next.
export const SHEET = Object.freeze({ gap: 10, name: 21, rows: 33, inset: 14, least: 110, most: 420, usual: 180 });
const EDGE = 18;         // the perforated edge of the film, one side
const ROW_AROUND = 60;   // both edges and the name of a frame in the row under the print

/** How wide a 3:2 print comes out in the room that is left. */
export function printWidth(width, height) {
  return Math.max(0, Math.min(width - AROUND, (height - AROUND) * PHOTO));
}

const between = (value, least, most) => Math.round(Math.min(Math.max(value, least), Math.max(least, most)));

/**
 * width, height: the room under the bar on top. photos: how many there are. bare: only the print
 * is wanted. place: where the roll stands now; it moves only for a print 4 % wider, so a window
 * being resized does not make it jump back and forth.
 * Returns { place, tools, card, roll } in px. place: 'stacked' for a small window, 'below' or
 * 'beside' the print, 'none' where there is no roll to show. tools: 'bar' or 'print'.
 * low: a phone on its side, whose bar holds the tools without most of their words.
 */
export function arrangeStudio({ width, height, photos = 1, bare = false, place = null, saved = {} }) {
  const tools = width >= TOOLS ? 'bar' : 'print';
  if (height < LOW.height && width >= LOW.least && width <= LOW.most) {
    // Height is what the print lacks there: a column of frames beside it takes none.
    const alone = photos < 2 || bare || width < LOW.roll;
    return { place: alone ? 'none' : 'beside', tools: 'bar', card: bare ? 0 : between(width * .36, 260, 328),
      roll: alone ? 0 : ROLL.beside.phone, low: true };
  }
  if (width <= NARROW) return { place: 'stacked', tools: 'print', card: 0, roll: 0 };
  if (bare) return { place: 'none', tools, card: 0, roll: 0 };
  const card = between(saved.card || CARD.width, CARD.least, Math.min(CARD.most, width * .45));
  // Weighed at the usual sizes: a divider being dragged must not move the roll.
  const spareOf = (cardWidth, roll) => width - cardWidth - roll - printWidth(width - cardWidth - roll, height) - AROUND;
  const wide = cardWidth => !saved.card && cardWidth >= CARD.columns - CARD.width;
  if (photos < 2) return { place: 'none', tools, card: wide(spareOf(card, 0)) ? CARD.columns : card, roll: 0 };
  const rollOf = where => between(saved[where] || ROLL[where].size, ROLL[where].least,
    (where === 'below' ? height : width) * ROLL[where].most);
  const print = {
    below: printWidth(width - CARD.width, height - ROLL.below.size),
    beside: printWidth(width - CARD.width - ROLL.beside.size, height),
  };
  const now = place === 'beside' ? 'beside' : 'below', other = now === 'beside' ? 'below' : 'beside';
  const known = place === 'beside' || place === 'below';
  const where = print[other] > print[now] * (known ? 1.04 : 1) ? other : now;
  const result = { place: where, tools, card, roll: rollOf(where) };
  if (where === 'below') return result;
  // Room that no print can use goes to the card, which then sets its controls in two columns,
  // and to the roll, which shows more of its frames.
  let spare = spareOf(result.card, result.roll);
  if (wide(spare)) {
    spare -= CARD.columns - result.card;
    result.card = CARD.columns;
  }
  if (!saved.beside) {
    const columns = Math.min(Math.floor(spare / FRAME_COLUMN), 3, Math.ceil(photos / Math.max(1, Math.floor(height / 122))) - 1);
    if (columns > 0) result.roll += columns * FRAME_COLUMN;
  }
  return result;
}

/** The frames of the roll beside or under the print: { columns, frame }, frame being their width. */
export function rollFrames({ place, roll }) {
  if (place === 'below') return { columns: 0, frame: Math.round((roll - ROW_AROUND) * PHOTO) };
  const columns = Math.max(1, Math.floor((roll + 24) / FRAME_COLUMN));
  return { columns, frame: Math.floor(roll / columns) - 2 * EDGE };
}

/**
 * The whole roll as one sheet in width x height: the largest frames that show every photo
 * without scrolling, or `wanted` px where a person set their size. { columns, frame }.
 */
export function sheetFrames({ width, height, photos, wanted = null }) {
  const room = width - 2 * SHEET.inset;
  const widthOf = columns => (room - (columns - 1) * SHEET.gap) / columns;
  const most = Math.min(SHEET.most, room), least = Math.min(SHEET.least, most);
  let best = { columns: 1, frame: 0 };
  if (!wanted) {
    for (let columns = 1; columns <= photos && widthOf(columns) >= least; columns++) {
      const row = (height - 2 * SHEET.inset) / Math.ceil(photos / columns);
      const frame = Math.min(widthOf(columns), (row - SHEET.name - SHEET.rows) * PHOTO, most);
      if (frame > best.frame) best = { columns, frame };
    }
    if (best.frame >= least) return { columns: best.columns, frame: Math.floor(best.frame) };
  }
  // A size someone chose, or more photos than fit: whole rows, two to a row at the least.
  const frame = wanted ? between(wanted, least, most) : Math.min(SHEET.usual, Math.max(least, widthOf(2)), most);
  const fitting = (room + SHEET.gap) / (frame + SHEET.gap);
  const columns = Math.max(1, wanted ? Math.floor(fitting) : Math.round(fitting));
  // A row that is not full keeps its frames at that size.
  return { columns, frame: Math.floor(photos < columns ? frame : Math.min(widthOf(columns), SHEET.most)) };
}
