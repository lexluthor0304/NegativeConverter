import { layerCurveLut } from './layerCurves.js';
import { cleanCode, unmixNegative } from '../silvercore/print/filmLayers.js';

const PIXEL_MAX_16 = 65535;
// 一組だけ保持し、写真枚数に比例したメモリー増加を防ぐ（384 KiB）。
let gainLuts = null;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function finiteNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeFilmBase(base) {
  if (!base || typeof base !== 'object') return null;

  const r16 = Number(base.r16);
  const g16 = Number(base.g16);
  const b16 = Number(base.b16);
  if (Number.isFinite(r16) && Number.isFinite(g16) && Number.isFinite(b16)) {
    return {
      r: clamp(Math.round(r16), 1, PIXEL_MAX_16),
      g: clamp(Math.round(g16), 1, PIXEL_MAX_16),
      b: clamp(Math.round(b16), 1, PIXEL_MAX_16),
    };
  }

  const r = Number(base.r);
  const g = Number(base.g);
  const b = Number(base.b);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
  return {
    r: clamp(Math.round(r * 257), 1, PIXEL_MAX_16),
    g: clamp(Math.round(g * 257), 1, PIXEL_MAX_16),
    b: clamp(Math.round(b * 257), 1, PIXEL_MAX_16),
  };
}

function normalizeMethod(method) {
  return method === 'linear' ? 'linear' : 'density';
}

export function computeFilmBaseGains(base, options = {}) {
  const safeBase = sanitizeFilmBase(base);
  if (!safeBase) return null;

  const method = normalizeMethod(options.method);
  const strength = clamp(finiteNumber(options.strength, 1), 0, 1.5);
  let target;

  if (method === 'linear') {
    target = (safeBase.r + safeBase.g + safeBase.b) / 3;
  } else {
    const rT = safeBase.r / PIXEL_MAX_16;
    const gT = safeBase.g / PIXEL_MAX_16;
    const bT = safeBase.b / PIXEL_MAX_16;
    target = Math.exp((Math.log(rT) + Math.log(gT) + Math.log(bT)) / 3) * PIXEL_MAX_16;
  }

  if (!Number.isFinite(target) || target <= 0) return null;

  return {
    r: clamp(Math.pow(target / safeBase.r, strength), 0.25, 4),
    g: clamp(Math.pow(target / safeBase.g, strength), 0.25, 4),
    b: clamp(Math.pow(target / safeBase.b, strength), 0.25, 4),
    method,
    strength
  };
}

/**
 * Where the film base sits on the compensated plane, per channel (16-bit):
 * `[r, g, b]`, or null without a usable base. Nothing on the film is
 * brighter; what is, is bare light.
 */
export function compensatedFilmBaseLevels(base, options = {}) {
  const safeBase = sanitizeFilmBase(base);
  if (options.method === 'print') return safeBase && [cleanCode(0), cleanCode(0), cleanCode(0)];
  const gains = safeBase && computeFilmBaseGains(base, options);
  if (!gains) return null;
  return [safeBase.r * gains.r, safeBase.g * gains.g, safeBase.b * gains.b];
}

// The roll's layer curves (layerCurves.js) follow the gains in the same
// tables: one set is kept, as for the gains.
let curveLuts = null;

function layerCurveLutsFor(gains, curves) {
  if (!curveLuts || curveLuts.id !== curves.id || curveLuts.rGain !== gains.r || curveLuts.gGain !== gains.g || curveLuts.bGain !== gains.b) {
    curveLuts = {
      r: layerCurveLut(gains.r, curves.r), g: layerCurveLut(gains.g, null), b: layerCurveLut(gains.b, curves.b),
      id: curves.id, rGain: gains.r, gGain: gains.g, bGain: gains.b
    };
  }
  return curveLuts;
}

/** The film base in 16-bit codes per channel, or null. */
export function filmBaseCodes(base) {
  const safeBase = sanitizeFilmBase(base);
  return safeBase && [safeBase.r, safeBase.g, safeBase.b];
}

export function applyFilmBaseCompensationToBuffer(data, base, options = {}) {
  // The print model: densities over the base, the dyes taken apart (silvercore/print).
  if (options.method === 'print') {
    const codes = filmBaseCodes(base);
    if (codes) unmixNegative(data, codes, options.primaries);
    return null;
  }
  const gains = computeFilmBaseGains(base, options);
  if (!gains) return null;

  // The layer curves are tables whatever the size: every value of a plane
  // goes through its channel's table (gain, then curve).
  if (options.layerCurves) {
    const { r, g, b } = layerCurveLutsFor(gains, options.layerCurves);
    if (data instanceof Uint16Array) {
      for (let i = 0; i < data.length; i += 4) {
        data[i] = r[data[i]];
        data[i + 1] = g[data[i + 1]];
        data[i + 2] = b[data[i + 2]];
      }
    } else {
      for (let i = 0; i < data.length; i += 4) {
        data[i] = r[clamp(Math.round(data[i]), 0, PIXEL_MAX_16)];
        data[i + 1] = g[clamp(Math.round(data[i + 1]), 0, PIXEL_MAX_16)];
        data[i + 2] = b[clamp(Math.round(data[i + 2]), 0, PIXEL_MAX_16)];
      }
    }
    return gains;
  }

  // 大きな 16-bit 画像は同じ整数値の丸め・乗算を繰り返さず、完全一致の表を参照する。
  // 小さな標本と他の配列型は従来経路のままにして、表の構築コストを避ける。
  if (data instanceof Uint16Array && data.length >= 4 * 262144) {
    if (!gainLuts || gainLuts.rGain !== gains.r || gainLuts.gGain !== gains.g || gainLuts.bGain !== gains.b) {
      const r = new Uint16Array(65536), g = new Uint16Array(65536), b = new Uint16Array(65536);
      for (let v = 0; v <= PIXEL_MAX_16; v++) {
        r[v] = clamp(Math.round(v * gains.r), 0, PIXEL_MAX_16);
        g[v] = clamp(Math.round(v * gains.g), 0, PIXEL_MAX_16);
        b[v] = clamp(Math.round(v * gains.b), 0, PIXEL_MAX_16);
      }
      gainLuts = { r, g, b, rGain: gains.r, gGain: gains.g, bGain: gains.b };
    }
    const { r, g, b } = gainLuts;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = r[data[i]];
      data[i + 1] = g[data[i + 1]];
      data[i + 2] = b[data[i + 2]];
    }
    return gains;
  }

  for (let i = 0; i < data.length; i += 4) {
    data[i] = clamp(Math.round(data[i] * gains.r), 0, PIXEL_MAX_16);
    data[i + 1] = clamp(Math.round(data[i + 1] * gains.g), 0, PIXEL_MAX_16);
    data[i + 2] = clamp(Math.round(data[i + 2] * gains.b), 0, PIXEL_MAX_16);
  }

  return gains;
}
