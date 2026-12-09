// Tunable ASCII settings and constants. Edit the defaults here to change the look.

export type AsciiColorMode = 'rgb' | 'palette' | 'duotone';

export interface AsciiSettings {
  /** Cell height in CSS pixels. Width follows the font advance. */
  cellSize: number;
  /** S-curve strength. 1 = off, above 1 = more contrast. */
  contrast: number;
  /** Luminance below this value becomes empty space (0 to 1). */
  blackFloor: number;
  /** Color saturation in 'rgb' mode. 1 = original, 0 = gray. */
  saturation: number;
  /** Unsharp-mask strength applied before the glyph lookup. */
  sharpen: number;
  colorMode: AsciiColorMode;
}

export const DEFAULT_ASCII_SETTINGS: AsciiSettings = {
  cellSize: 10,
  contrast: 1.25,
  blackFloor: 0.07,
  saturation: 1.35,
  sharpen: 0.45,
  colorMode: 'rgb',
};

// Must match the integer constants in the fragment shader.
export const COLOR_MODE_INDEX: Record<AsciiColorMode, number> = {
  rgb: 0,
  palette: 1,
  duotone: 2,
};

// Same color as the `.ascii-mount` CSS background (#040406).
export const BACKGROUND_RGB: readonly [number, number, number] = [4 / 255, 4 / 255, 6 / 255];

// Shader palette uniform size. Must match `u_palette[8]` in the fragment shader.
export const MAX_PALETTE = 8;

// Number of distinct glyphs kept in the atlas after ink-density sorting.
export const RAMP_LEVELS = 20;

// Candidate glyphs. The atlas measures real ink coverage and keeps an evenly spaced subset.
export const GLYPH_CANDIDATES =
  " .'`^\",:;Il!i><~+_-?][}{1)(|/\\tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";

export const FONT_STACK = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';
