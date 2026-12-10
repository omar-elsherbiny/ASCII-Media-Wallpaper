// ASCII look. User-facing settings come from Wallpaper Engine (project.json).
// Everything in TUNING is a fixed, hand-tuned value that works across very different covers.

export type AsciiRampStyle = 'code' | 'classic' | 'minimal';

export interface AsciiSettings {
  /** Cell height in CSS pixels. Width follows the font advance. */
  cellSize: number;
  /** Color saturation. 1 = original, 0 = black and white. */
  saturation: number;
  /** Glyph set used for the brightness ramp (temporary, for comparing styles). */
  rampStyle: AsciiRampStyle;
}

export const DEFAULT_ASCII_SETTINGS: AsciiSettings = {
  cellSize: 10,
  saturation: 1.25,
  rampStyle: 'code',
};

export const TUNING = {
  /** S-curve strength after exposure. 1 = off. */
  contrast: 1.22,
  /** Normalized brightness below this becomes empty space. */
  blackFloor: 0.04,
  /** Unsharp-mask strength against the 4 neighbor cells. */
  sharpen: 0.4,
  /** Share of max(r, g, b) mixed into brightness, so saturated reds and blues are not dim. */
  chromaWeight: 0.35,
} as const;

// Same color as the `.ascii-mount` CSS background (#040406).
export const BACKGROUND_RGB: readonly [number, number, number] = [4 / 255, 4 / 255, 6 / 255];

// Candidate glyphs per style. The atlas measures real ink coverage and keeps evenly spaced ones.
// Slashes and brackets are left out of 'code' because they form diagonal stripes on smooth areas.
export const RAMP_CANDIDATES: Record<AsciiRampStyle, string> = {
  code: " .'`^,:;i!~+_-?1tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
  classic: ' .,:;i1tfLCG08@',
  minimal: ' .:-=+*#%@',
};

export const RAMP_LEVELS: Record<AsciiRampStyle, number> = {
  code: 20,
  classic: 15,
  minimal: 10,
};

export const FONT_STACK = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';

/** Side length of the scratch canvas used to measure a cover's brightness range. */
export const EXPOSURE_SAMPLE_SIZE = 96;
