// Pure helpers with no DOM or WebGL access, so they run in the Node unit tests.

export type Rgb01 = [number, number, number];

export interface Glyph {
  ch: string;
  /** Fraction of the cell covered by ink (0 = empty, 1 = solid). */
  ink: number;
}

export interface Grid {
  cols: number;
  rows: number;
}

export interface CoverRect {
  cols: number;
  rows: number;
  width: number;
  height: number;
  /** Top-down physical pixel X inside the full-screen canvas. */
  x: number;
  /** Top-down physical pixel Y inside the full-screen canvas. */
  y: number;
}

export interface Exposure {
  /** Brightness that maps to "empty". */
  low: number;
  /** Brightness that maps to the densest glyph. */
  high: number;
}

/** Keep `levels` glyphs whose ink values are evenly spaced from the lowest to the highest. */
export function pickEvenRamp(glyphs: Glyph[], levels: number): Glyph[] {
  const sorted = [...glyphs].sort((a, b) => a.ink - b.ink);
  if (sorted.length <= levels) return sorted;

  const lo = sorted[0].ink;
  const hi = sorted[sorted.length - 1].ink;
  const steps = Math.max(1, levels - 1);
  const used = new Set<number>();
  const picked: Glyph[] = [];

  for (let i = 0; i < levels; i++) {
    const target = lo + ((hi - lo) * i) / steps;
    let best = -1;
    let bestDist = Infinity;
    sorted.forEach((glyph, idx) => {
      if (used.has(idx)) return;
      const dist = Math.abs(glyph.ink - target);
      if (dist < bestDist) {
        bestDist = dist;
        best = idx;
      }
    });
    used.add(best);
    picked.push(sorted[best]);
  }

  return picked.sort((a, b) => a.ink - b.ink);
}

/**
 * Pick the largest `cols x rows` grid that fits the box and keeps the image aspect ratio.
 * All sizes are physical pixels, so every cell stays pixel-aligned.
 */
export function computeGrid(
  imageW: number,
  imageH: number,
  cellW: number,
  cellH: number,
  maxW: number,
  maxH: number
): Grid {
  const aspect = imageW > 0 && imageH > 0 ? imageW / imageH : 1;
  const maxCols = Math.max(1, Math.floor(maxW / cellW));
  const maxRows = Math.max(1, Math.floor(maxH / cellH));

  const cols = Math.max(
    1,
    Math.min(maxCols, Math.floor((maxRows * cellH * aspect) / cellW))
  );
  const rows = Math.min(
    maxRows,
    Math.max(1, Math.round((cols * cellW) / (aspect * cellH)))
  );
  return { cols, rows };
}

/**
 * Compute the centered pixel-snapped cover rect inside the full-screen CRT canvas.
 * When `rightReservePx > 0` (debug dock open), centers in the unobstructed left space.
 */
export function computeCoverRect(
  viewportW: number,
  viewportH: number,
  imageW: number,
  imageH: number,
  cellW: number,
  cellH: number,
  maxFill: number,
  rightReservePx: number,
  captionReservePx: number
): CoverRect {
  const usableW = Math.max(cellW, viewportW - rightReservePx);
  const maxW = Math.max(cellW, usableW * maxFill);
  const maxH = Math.max(cellH, viewportH * maxFill - captionReservePx);
  const { cols, rows } = computeGrid(imageW, imageH, cellW, cellH, maxW, maxH);
  const width = cols * cellW;
  const height = rows * cellH;
  const x = Math.max(0, Math.round((usableW - width) / 2));
  const y = Math.max(0, Math.round((viewportH - captionReservePx - height) / 2));
  return { cols, rows, width, height, x, y };
}

/** Brightness that also counts saturated colors. Must match `brightness()` in the shader. */
export function chromaBrightness(r: number, g: number, b: number, chromaWeight: number): number {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luma + (Math.max(r, g, b) - luma) * chromaWeight;
}

const MIN_EXPOSURE_SPAN = 0.28;

/**
 * Find the brightness range a cover uses, so dark covers use the whole ramp
 * while black backgrounds stay black.
 */
export function computeExposure(brightness: ArrayLike<number>): Exposure {
  const n = brightness.length;
  if (n === 0) return { low: 0, high: 1 };

  const sorted = Array.from(brightness).sort((a, b) => a - b);
  const at = (q: number): number => sorted[Math.min(n - 1, Math.max(0, Math.round(q * (n - 1))))];

  const low = Math.min(0.14, Math.max(0, at(0.05)));
  const high = Math.max(low + MIN_EXPOSURE_SPAN, Math.min(0.96, Math.max(0.3, at(0.98))));
  return { low, high };
}

export function hexToRgb01(hex: string): Rgb01 | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  let digits = match[1];
  if (digits.length === 3) {
    digits = digits.split('').map((d) => d + d).join('');
  }
  const n = parseInt(digits, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const DEFAULT_AMBIENT: [Rgb01, Rgb01, Rgb01] = [
  [0.14, 0.19, 0.34],
  [0.09, 0.13, 0.24],
  [0.07, 0.09, 0.16],
];

function colorDistance(a: Rgb01, b: Rgb01): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function colorSaturation([r, g, b]: Rgb01): number {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  return mx > 0.001 ? (mx - mn) / mx : 0;
}

/**
 * Pick 3 maximally distinct, visible colors for the full-screen CRT ambient phosphor wash.
 * Prefers ColorThief vibrant colors, then any ColorThief colors, then WE fallbacks, then slate.
 */
export function pickAmbientColors(
  dominant: string | null,
  palette: string[],
  fallbacks: string[] = []
): [Rgb01, Rgb01, Rgb01] {
  const seen = new Set<string>();
  const parsed: Rgb01[] = [];

  const candidates = [
    ...(dominant ? [dominant] : []),
    ...palette,
    ...fallbacks,
  ];
  for (const hex of candidates) {
    const key = hex.trim().toLowerCase();
    if (seen.has(key)) continue;
    const rgb = hexToRgb01(key);
    if (!rgb) continue;
    seen.add(key);
    parsed.push(rgb);
  }

  if (parsed.length === 0) {
    return [[...DEFAULT_AMBIENT[0]], [...DEFAULT_AMBIENT[1]], [...DEFAULT_AMBIENT[2]]];
  }

  const vibrant = parsed.filter(
    (c) => Math.max(...c) >= 0.18 && colorSaturation(c) >= 0.15
  );
  const pool = vibrant.length >= 2 ? vibrant : parsed.filter((c) => Math.max(...c) >= 0.12);
  const source = pool.length > 0 ? pool : parsed;

  const picked: Rgb01[] = [source[0]];
  const remaining = source.slice(1);

  while (picked.length < 3 && remaining.length > 0) {
    let bestIdx = 0;
    let bestMinDist = -1;
    for (let i = 0; i < remaining.length; i++) {
      let minDist = Infinity;
      for (const chosen of picked) {
        minDist = Math.min(minDist, colorDistance(remaining[i], chosen));
      }
      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        bestIdx = i;
      }
    }
    picked.push(remaining.splice(bestIdx, 1)[0]);
  }

  // If the cover is monochromatic (fewer than 3 distinct colors), derive darker harmonic shades.
  while (picked.length < 3) {
    const base = picked[0];
    const scale = picked.length === 1 ? 0.65 : 0.42;
    picked.push([base[0] * scale, base[1] * scale, base[2] * scale]);
  }

  return [picked[0], picked[1], picked[2]];
}

export interface TextProgressBar {
  filled: string;
  empty: string;
}

/** Split a 0..1 ratio into `#` and space runs for a monospace `[######      ]` bar. */
export function formatTextProgressBar(ratio: number, slots = 12): TextProgressBar {
  const safeSlots = Math.max(1, Math.round(slots));
  const clamped = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  const filledCount = Math.round(clamped * safeSlots);
  return {
    filled: '#'.repeat(filledCount),
    empty: ' '.repeat(safeSlots - filledCount),
  };
}

export function easeInOutCubic(t: number): number {
  const x = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 1;
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export interface TypewriterSlice {
  titleShown: string;
  artistShown: string;
  showCursor: boolean;
}

/** Format muted caption suffix (` · Artist`, optional ` [Album]` when distinct from title). */
export function formatCaptionSuffix(
  title: string,
  artist: string,
  albumTitle: string,
  showAlbum: boolean
): string {
  const parts: string[] = [];
  const a = artist.trim();
  if (a) parts.push(` · ${a}`);
  if (showAlbum) {
    const alb = albumTitle.trim();
    if (alb && alb.toLowerCase() !== title.trim().toLowerCase()) {
      parts.push(` [${alb}]`);
    }
  }
  return parts.join('');
}

/** Reveal `title` then secondary suffix (` · artist` / ` [album]`) over `progress` (0..1). */
export function sliceTypewriter(
  title: string,
  artist: string,
  progress: number,
  suffixOverride?: string
): TypewriterSlice {
  const safeTitle = title || '—';
  const safeArtist = suffixOverride ?? (artist ? ` · ${artist}` : '');
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 1;
  if (p >= 1) {
    return { titleShown: safeTitle, artistShown: safeArtist, showCursor: false };
  }
  const totalChars = safeTitle.length + safeArtist.length;
  const shownChars = Math.max(1, Math.floor(p * totalChars));
  const titleShown = safeTitle.slice(0, shownChars);
  const artistChars = Math.max(0, shownChars - safeTitle.length);
  const artistShown = safeArtist.slice(0, artistChars);
  return { titleShown, artistShown, showCursor: true };
}

export function formatClock24(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function formatClock(date: Date, format: '12h' | '24h'): string {
  if (format === '24h') return formatClock24(date);
  const pad = (n: number) => String(n).padStart(2, '0');
  const h24 = date.getHours();
  const h12 = h24 % 12 || 12;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  return `${pad(h12)}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ${suffix}`;
}

export interface ClockDigits {
  d0: number;
  d1: number;
  d2: number;
  d3: number;
  /** -1 = hide AM/PM (24h mode), 0 = AM, 1 = PM */
  meridiem: -1 | 0 | 1;
  colonOn: boolean;
}

/** Extract zero-padded HHMM clock digits in 12h or 24h format for CRT static mode. */
export function getClockDigits(date: Date, format: '12h' | '24h'): ClockDigits {
  const h24 = date.getHours();
  const is24 = format === '24h';
  const hours = is24 ? h24 : h24 % 12 || 12;
  const mins = date.getMinutes();
  return {
    d0: Math.floor(hours / 10),
    d1: hours % 10,
    d2: Math.floor(mins / 10),
    d3: mins % 10,
    meridiem: is24 ? -1 : h24 >= 12 ? 1 : 0,
    colonOn: date.getSeconds() % 2 === 0,
  };
}

/** Keep HUD opacity lockstepped with WebGL cover glow across pause/unpause fades. */
export function computeHudDimAlpha(coverAlpha: number): number {
  const t = Number.isFinite(coverAlpha)
    ? Math.min(1, Math.max(0, (coverAlpha - 0.45) / (1.0 - 0.45)))
    : 1;
  return 0.52 + (1.0 - 0.52) * t;
}

/** Parse a Wallpaper Engine space-separated RGB string ("r g b", 0..1) into Rgb01. */
export function parseWeColor(value: unknown): Rgb01 | null {
  if (typeof value !== 'string') return null;
  const parts = value.trim().split(/\s+/);
  if (parts.length !== 3) return null;
  const nums = parts.map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return null;
  return [
    Math.min(1, Math.max(0, nums[0])),
    Math.min(1, Math.max(0, nums[1])),
    Math.min(1, Math.max(0, nums[2])),
  ];
}
