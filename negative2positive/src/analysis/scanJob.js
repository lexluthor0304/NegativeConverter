import { scanPlane, findScanCells } from './scanCells.js';
import { cutScanCell, cellIsEmpty, cropPlane, insetCell, pictureWithin, rebateBase } from './scanCellPlanes.js';
import { scanDensities, buildCellCurves, developCell, cellTone, TONE_AREA_INSET, encodedBase, CURVE_PICTURES } from './scanCellDevelop.js';

function cutPicture(source, hint, curves, mode) {
  const cut = cutScanCell(source, hint.rect, hint);
  if (!cut) return null;
  const plane = cropPlane(cut, insetCell(pictureWithin(cut, hint.filmBase), hint.trim));
  if (mode !== 'render' && cellIsEmpty(plane, hint.filmBase)) return null;
  if (mode === 'probe') return { width: plane.width, height: plane.height };
  if (!hint.develop) return plane;
  if (hint.develop.curves && curves?.id !== hint.develop.curves) throw new Error('scan-cell-curves-missing');
  const [dx, dy] = hint.develop.inset || [0, 0];
  const area = { left: dx, top: dy, width: cut.width - 2 * dx, height: cut.height - 2 * dy };
  const tone = hint.develop.inset && area.width >= 16 && area.height >= 16 ? cellTone(cropPlane(cut, area), hint.filmBase, 0) : null;
  return developCell(plane, hint.filmBase, { curves, monochrome: hint.develop.monochrome, tone });
}

// A session owns the small detection planes until analysis and at most one
// full scan thereafter. No full planes cross back for virtual pictures.
export function createScanJob() {
  const planes = [];
  let source = null;
  return function handle({ op, index, image, options, types, hint, curves, mode }) {
    if (op === 'sample') {
      planes[index] = image ? scanPlane(image, options) : null;
      return null;
    }
    if (op === 'analyse') {
      const found = findScanCells(planes);
      const negatives = types.filter(t => t === 'color' || t === 'bw');
      const rollType = negatives.length * 2 >= types.length
        ? (negatives.filter(t => t === 'color').length * 2 >= negatives.length ? 'color' : 'bw') : null;
      const pictures = found?.scans.reduce((sum, scan) => sum + scan.cells.length, 0) || 0;
      if (!pictures || found.rows * Math.max(...found.columns) <= 1) { planes.length = 0; return null; }
      const film = found.scans.map((layout, i) => {
        const plane = planes[i];
        planes[i] = null;
        if (!plane || !layout.cells.length) return null;
        layout.sourceWidth = plane.sourceWidth;
        layout.sourceHeight = plane.sourceHeight;
        return rollType ? scanDensities(plane, layout) : null;
      });
      planes.length = 0;
      const layerCurves = rollType === 'color' && pictures >= CURVE_PICTURES
        ? buildCellCurves(film.filter(Boolean).map(entry => entry.densities)) : null;
      const sound = film.filter(entry => entry?.base && !entry.leaked);
      const rollBase = sound.length ? [0, 1, 2].map(c => sound.map(entry => entry.base[c]).sort((a, b) => a - b)[sound.length >> 1]) : null;
      return { found, pictures, rollType, rollBase, curves: layerCurves,
        film: film.map(entry => entry && { flare: entry.flare, leaked: entry.leaked }) };
    }
    if (op === 'source') {
      source = image;
      if (!options) return null;
      const { layout, film, rollType, rollBase, transfer, curveId } = options;
      const sx = source.width / layout.sourceWidth, sy = source.height / layout.sourceHeight;
      const scaled = r => ({ ...r, left: r.left * sx, top: r.top * sy, width: r.width * sx, height: r.height * sy });
      const light = { transfer, field: layout.field, grid: layout.grid, flare: film?.flare || null };
      const own = film?.leaked ? null : rebateBase(source, layout.rebates.map(scaled), light);
      const filmBase = own || (rollBase ? encodedBase(rollBase) : null);
      const boxes = layout.cells.map(scaled);
      const extent = (from, size) => Math.max(...boxes.map(box => box[from] + box[size])) - Math.min(...boxes.map(box => box[from]));
      const inset = [Math.round(extent('left', 'width') * TONE_AREA_INSET), Math.round(extent('top', 'height') * TONE_AREA_INSET)];
      const develop = rollType && filmBase ? { curves: curveId, monochrome: rollType === 'bw', inset } : null;
      return boxes.map((rect, i) => ({ ...light, rect, filmBase, develop, index: i + 1, count: boxes.length }));
    }
    if (op === 'cut') return cutPicture(source, hint, curves, mode);
    throw new Error('Unknown scan job');
  };
}
