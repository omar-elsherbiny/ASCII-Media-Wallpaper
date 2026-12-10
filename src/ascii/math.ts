// Pure helpers with no DOM or WebGL access, so they run in the Node unit tests.

export interface Glyph {
  ch: string;
  /** Fraction of the cell covered by ink (0 = empty, 1 = solid). */
  ink: number;
}

export interface Grid {
  cols: number;
  rows: number;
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

/** Brightness that also counts saturated colors. Must match `brightness()` in the shader. */
export function chromaBrightness(r: number, g: number, b: number, chromaWeight: number): number {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luma + (Math.max(r, g, b) - luma) * chromaWeight;
}

const MIN_EXPOSURE_SPAN = 0.28;

/**
 * Find the brightness range a cover really uses, so dark covers use the whole ramp
 * while black backgrounds stay black.
 * - `low` follows the 5th percentile but never above 0.14 (bright covers keep their shadows).
 * - `high` follows the 98th percentile, kept between 0.30 and 0.96, and at least
 *   `MIN_EXPOSURE_SPAN` above `low` so flat covers do not amplify noise.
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
