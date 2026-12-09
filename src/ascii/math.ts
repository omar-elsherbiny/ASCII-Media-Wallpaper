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

/** Dominant color first, then the palette. Skips duplicates and invalid colors. */
export function buildPalette(
  dominant: string | null,
  palette: string[],
  max: number
): Rgb01[] {
  const seen = new Set<string>();
  const out: Rgb01[] = [];
  const all = dominant ? [dominant, ...palette] : palette;

  for (const hex of all) {
    const key = hex.trim().toLowerCase();
    if (seen.has(key)) continue;
    const rgb = hexToRgb01(key);
    if (!rgb) continue;
    seen.add(key);
    out.push(rgb);
    if (out.length === max) break;
  }
  return out;
}

const luma = ([r, g, b]: Rgb01): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const brightest = ([r, g, b]: Rgb01): number => Math.max(r, g, b);
const distance = (a: Rgb01, b: Rgb01): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Choose the two most different bright-enough colors. The darker one is `dark`. */
export function pickDuotone(colors: Rgb01[]): { dark: Rgb01; light: Rgb01 } {
  if (colors.length === 0) {
    return { dark: [0.2, 0.25, 0.4], light: [1, 1, 1] };
  }
  if (colors.length === 1) {
    const [r, g, b] = colors[0];
    return { dark: [r * 0.35, g * 0.35, b * 0.35], light: colors[0] };
  }

  // Near-black colors vanish on the black background, so prefer visible ones.
  const visible = colors.filter((c) => brightest(c) >= 0.25);
  const pool = visible.length >= 2 ? visible : colors;

  let best: [Rgb01, Rgb01] = [pool[0], pool[1]];
  let bestDist = -1;
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      const d = distance(pool[i], pool[j]);
      if (d > bestDist) {
        bestDist = d;
        best = [pool[i], pool[j]];
      }
    }
  }

  const [a, b] = best;
  return luma(a) <= luma(b) ? { dark: a, light: b } : { dark: b, light: a };
}
