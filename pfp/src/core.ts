// Pure helpers with no DOM or WebGL dependencies, tested in pfp/test/pfp.test.ts.
import type { AspectMode, CropState, DitherMode, PalettePreset, PfpSettings, Rgb01 } from './types';

export interface LogicalSize {
  width: number;
  height: number;
}

export interface CropUvRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface Exposure {
  low: number;
  high: number;
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

const VALID_DITHER_MODES = new Set<DitherMode>([
  'bayer4',
  'bayer2',
  'bayer8',
  'atkinson',
  'halftone',
  'flat',
]);

/** Apply only the palette colors from a preset so sliders, algorithm, and cutout state stay intact. */
export function applyPalettePreset(current: PfpSettings, preset: PalettePreset): PfpSettings {
  return {
    ...current,
    inkHex: preset.inkHex,
    paperHex: preset.paperHex,
    accentHex: preset.accentHex,
    bgHex: preset.bgHex ?? current.bgHex,
  };
}

/** Merge unknown JSON data into a valid PfpSettings object, keeping defaults for invalid fields. */
export function sanitizeSettings(raw: unknown, fallback: PfpSettings): PfpSettings {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const obj = raw as Record<string, unknown>;
  const hex = (v: unknown, def: string): string =>
    typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim() : def;
  const num = (v: unknown, def: number, min: number, max: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? clamp(v, min, max) : def;
  const bool = (v: unknown, def: boolean): boolean => (typeof v === 'boolean' ? v : def);

  const ditherMode =
    typeof obj.ditherMode === 'string' && VALID_DITHER_MODES.has(obj.ditherMode as DitherMode)
      ? (obj.ditherMode as DitherMode)
      : fallback.ditherMode;
  const aspectMode: AspectMode =
    obj.aspectMode === 'square' || obj.aspectMode === 'original'
      ? obj.aspectMode
      : fallback.aspectMode;

  const shadowClip = num(obj.shadowClip, fallback.shadowClip, 0, 0.45);
  const highlightClip = Math.max(
    shadowClip + 0.05,
    num(obj.highlightClip, fallback.highlightClip, 0.55, 1)
  );

  return {
    ditherMode,
    aspectMode,
    pixelWidth: Math.round(num(obj.pixelWidth, fallback.pixelWidth, 48, 320)),
    exportSize: [512, 1024, 2048].includes(Number(obj.exportSize))
      ? Number(obj.exportSize)
      : fallback.exportSize,
    inkHex: hex(obj.inkHex, fallback.inkHex),
    paperHex: hex(obj.paperHex, fallback.paperHex),
    useCustomBg: bool(obj.useCustomBg, fallback.useCustomBg),
    bgHex: hex(obj.bgHex, fallback.bgHex),
    accentEnabled: bool(obj.accentEnabled, fallback.accentEnabled),
    accentHex: hex(obj.accentHex, fallback.accentHex),
    accentHueDeg: Math.round(num(obj.accentHueDeg, fallback.accentHueDeg, 0, 359)),
    accentThreshold: num(obj.accentThreshold, fallback.accentThreshold, 0.15, 0.85),
    autoExpose: bool(obj.autoExpose, fallback.autoExpose),
    exposure: num(obj.exposure, fallback.exposure, -0.4, 0.4),
    shadowClip,
    highlightClip,
    contrast: num(obj.contrast, fallback.contrast, 0.6, 2.4),
    sharpen: num(obj.sharpen, fallback.sharpen, 0, 1.5),
    lineartBoost: num(obj.lineartBoost, fallback.lineartBoost, 0, 1),
    chromaWeight: num(obj.chromaWeight, fallback.chromaWeight, 0, 1),
    cutoutEnabled: bool(obj.cutoutEnabled, fallback.cutoutEnabled),
    cutoutThreshold: num(obj.cutoutThreshold, fallback.cutoutThreshold, 0.1, 0.9),
    cutoutSoftness: num(obj.cutoutSoftness, fallback.cutoutSoftness, 0, 0.4),
    paperGrain: num(obj.paperGrain, fallback.paperGrain, 0, 1),
    circlePreview: bool(obj.circlePreview, fallback.circlePreview),
  };
}

export function hexToRgb01(hex: string): Rgb01 {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return [0, 0, 0];
  let digits = match[1];
  if (digits.length === 3) {
    digits = digits
      .split('')
      .map((d) => d + d)
      .join('');
  }
  const n = parseInt(digits, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Brightness that keeps saturated colors visible (matches ascii_media math & shader). */
export function chromaBrightness(r: number, g: number, b: number, chromaWeight: number): number {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luma + (Math.max(r, g, b) - luma) * chromaWeight;
}

const MIN_EXPOSURE_SPAN = 0.28;

/** Percentile brightness range so dark and bright shots use the full tonal ramp. */
export function computeExposure(brightness: ArrayLike<number>): Exposure {
  const n = brightness.length;
  if (n === 0) return { low: 0, high: 1 };

  const sorted = Array.from(brightness).sort((a, b) => a - b);
  const at = (q: number): number =>
    sorted[Math.min(n - 1, Math.max(0, Math.round(q * (n - 1))))];

  const low = Math.min(0.16, Math.max(0, at(0.04)));
  const high = Math.max(low + MIN_EXPOSURE_SPAN, Math.min(0.97, Math.max(0.32, at(0.97))));
  return { low, high };
}

/** Logical pixel grid size before integer upscaling. */
export function computeLogicalSize(
  srcW: number,
  srcH: number,
  pixelWidth: number,
  aspectMode: AspectMode
): LogicalSize {
  const w = Math.max(16, Math.min(512, Math.round(pixelWidth)));
  if (aspectMode === 'square' || srcW <= 0 || srcH <= 0) {
    return { width: w, height: w };
  }
  const h = Math.max(16, Math.min(512, Math.round((w * srcH) / srcW)));
  return { width: w, height: h };
}

/**
 * Exact integer upscale factor so exported PNG pixels stay sharp without fractional wobble.
 * Picks the integer multiple closest to `targetPx` on the longest edge (minimum 1).
 */
export function computeExportScale(logicalW: number, logicalH: number, targetPx: number): number {
  const maxDim = Math.max(1, logicalW, logicalH);
  const safeTarget = Math.max(maxDim, Math.round(targetPx));
  return Math.max(1, Math.round(safeTarget / maxDim));
}

/**
 * Compute bottom-up WebGL UV crop rectangle matching the target aspect ratio, zoom, and pan.
 * `panY = -1` frames the top of the image; `panY = +1` frames the bottom.
 */
export function computeCropUvRect(
  srcW: number,
  srcH: number,
  logicalW: number,
  logicalH: number,
  crop: CropState
): CropUvRect {
  const safeSrcW = Math.max(1, srcW);
  const safeSrcH = Math.max(1, srcH);
  const srcAspect = safeSrcW / safeSrcH;
  const dstAspect = Math.max(1, logicalW) / Math.max(1, logicalH);

  let baseSpanU = 1;
  let baseSpanV = 1;
  if (srcAspect > dstAspect) {
    baseSpanU = dstAspect / srcAspect;
  } else if (srcAspect < dstAspect) {
    baseSpanV = srcAspect / dstAspect;
  }

  const zoom = clamp(crop.zoom, 1, 4);
  const spanU = baseSpanU / zoom;
  const spanV = baseSpanV / zoom;

  const slackU = Math.max(0, 1 - spanU);
  const slackV = Math.max(0, 1 - spanV);

  const panX = clamp(crop.panX, -1, 1);
  const panY = clamp(crop.panY, -1, 1);

  const u0 = clamp((0.5 + 0.5 * panX) * slackU, 0, slackU);
  const v0 = clamp((0.5 - 0.5 * panY) * slackV, 0, slackV);

  return {
    u0,
    v0,
    u1: u0 + spanU,
    v1: v0 + spanV,
  };
}

/**
 * Classic Bill Atkinson 1-bit error diffusion (spreads 6/8 of quantization error to 6 neighbors).
 * Input `pass1TopDown` has R = tone (0..255), G = accentMask (0..255), B = bgMask (0..255).
 * Cutout background pixels (bgMask > 127) snap cleanly to solid `bgRgb` with zero error leakage.
 */
export function runAtkinsonDither(
  pass1TopDown: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  inkRgb: Rgb01,
  paperRgb: Rgb01,
  accentRgb: Rgb01,
  bgRgb: Rgb01,
  accentEnabled: boolean
): Uint8Array {
  const n = width * height;
  const tone = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    tone[i] = pass1TopDown[i * 4] / 255;
  }

  const out = new Uint8Array(n * 4);
  const inkR = Math.round(inkRgb[0] * 255);
  const inkG = Math.round(inkRgb[1] * 255);
  const inkB = Math.round(inkRgb[2] * 255);
  const papR = Math.round(paperRgb[0] * 255);
  const papG = Math.round(paperRgb[1] * 255);
  const papB = Math.round(paperRgb[2] * 255);
  const accR = Math.round(accentRgb[0] * 255);
  const accG = Math.round(accentRgb[1] * 255);
  const accB = Math.round(accentRgb[2] * 255);
  const bgR = Math.round(bgRgb[0] * 255);
  const bgG = Math.round(bgRgb[1] * 255);
  const bgB = Math.round(bgRgb[2] * 255);

  const spread = (x: number, y: number, err8: number): void => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const idx = y * width + x;
    if (pass1TopDown[idx * 4 + 2] > 127) return;
    tone[idx] += err8;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const o = idx * 4;

      if (pass1TopDown[o + 2] > 127) {
        out[o] = bgR;
        out[o + 1] = bgG;
        out[o + 2] = bgB;
        out[o + 3] = 255;
        continue;
      }

      const oldVal = clamp(tone[idx], 0, 1);
      const isAccent = accentEnabled && pass1TopDown[o + 1] > 105;

      let quant: number;
      let r: number;
      let g: number;
      let b: number;

      if (isAccent) {
        if (oldVal < 0.25) {
          quant = 0.0;
          r = inkR;
          g = inkG;
          b = inkB;
        } else if (oldVal < 0.75) {
          quant = 0.5;
          r = accR;
          g = accG;
          b = accB;
        } else {
          quant = 1.0;
          r = papR;
          g = papG;
          b = papB;
        }
      } else {
        if (oldVal < 0.5) {
          quant = 0.0;
          r = inkR;
          g = inkG;
          b = inkB;
        } else {
          quant = 1.0;
          r = papR;
          g = papG;
          b = papB;
        }
      }

      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = 255;

      const err8 = (oldVal - quant) / 8;
      spread(x + 1, y, err8);
      spread(x + 2, y, err8);
      spread(x - 1, y + 1, err8);
      spread(x, y + 1, err8);
      spread(x + 1, y + 1, err8);
      spread(x, y + 2, err8);
    }
  }

  return out;
}
