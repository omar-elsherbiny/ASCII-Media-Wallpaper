import type { Rgb01 } from './math';

// ASCII and CRT/VHS look. User-facing settings come from Wallpaper Engine (project.json).
// Everything in TUNING is a fixed, hand-tuned value that works across very different covers.

export type AsciiRampStyle =
  | 'code'
  | 'classic'
  | 'detailed'
  | 'minimal'
  | 'blocks'
  | 'katakana'
  | 'binary';

export type CaptionStyle = 'off' | 'percent' | 'bar';

export type TransitionStyle = 'none' | 'scanline' | 'beam' | 'signal';

export type IdleMode = 'off' | 'prompt' | 'torus' | 'scope' | 'static';

export type ClockFormat = '12h' | '24h';

export interface AsciiSettings {
  /** Cell height in CSS pixels. Width follows the font advance. */
  cellSize: number;
  /** Color saturation. 1 = original, 0 = black and white. */
  saturation: number;
  /** Glyph set used for the brightness ramp. */
  rampStyle: AsciiRampStyle;
  /** Transition animation on track start, switch, and stop. */
  transitionStyle: TransitionStyle;
  /** Full-screen CRT animation when no media is playing. */
  idleMode: IdleMode;
  /** Keep the selected idle screen active even while media is playing. */
  alwaysShowIdle: boolean;
  /** Clock format used across idle animations (12-hour or 24-hour). */
  clockFormat: ClockFormat;
  /** In-universe track caption mode beneath the ASCII art. */
  captionStyle: CaptionStyle;
  /** Show ColorThief palette swatches in the track caption. */
  showCaptionSwatches: boolean;
  /** Show 4-band inline audio equalizer in the track caption. */
  showCaptionEq: boolean;
  /** Global ColorThief ambient phosphor wash strength (0 = off, 0.75 = default, up to 1.5). */
  ambientWash: number;
  /** Phosphor bloom strength (0 = off, 0.55 = default, up to 1.5). */
  bloom: number;
  /** Subtle CRT barrel fisheye curvature (0 = flat, 0.22 = default, up to 1.0). */
  fisheye: number;
  /** Animated VHS grain, tape wave, and RGB fringe (0 = off, 0.35 = default, up to 1.0). */
  vhs: number;
  /** Audio reactivity strength (0 = off, 0.75 = default, up to 1.5). */
  audioReactivity: number;
  /** Blend sustained level floor with per-bin spectral flux transients. */
  audioTransients: boolean;
  /** Soft Phosphor Spotlight halo under moving desktop cursor. */
  mouseSpotlight: boolean;
  /** Append bracketed [Album] tag in caption when non-empty and distinct from title. */
  showAlbumTitle: boolean;
  /** Phosphor tint color applied across all idle animations (default cool phosphor blue). */
  idleColor: Rgb01;
}

export const DEFAULT_ASCII_SETTINGS: AsciiSettings = {
  cellSize: 10,
  saturation: 1.25,
  rampStyle: 'code',
  transitionStyle: 'scanline',
  idleMode: 'prompt',
  alwaysShowIdle: false,
  clockFormat: '12h',
  captionStyle: 'bar',
  showCaptionSwatches: true,
  showCaptionEq: false,
  ambientWash: 0.75,
  bloom: 0.55,
  fisheye: 0.22,
  vhs: 0.35,
  audioReactivity: 1.0,
  audioTransients: true,
  mouseSpotlight: true,
  showAlbumTitle: false,
  idleColor: [0.42, 0.72, 1.0],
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

// Base obsidian CRT color (#040406).
export const BACKGROUND_RGB: readonly [number, number, number] = [4 / 255, 4 / 255, 6 / 255];

// Candidate glyphs per style. The atlas measures real ink coverage and keeps evenly spaced ones.
// Slashes and brackets are left out of 'code' and 'classic' to avoid diagonal stripes; 'detailed' pairs them with Sobel edges.
export const RAMP_CANDIDATES: Record<AsciiRampStyle, string> = {
  code: " .'`^,:;i!~+_-?1tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
  classic: ' .:-il+rxuvczXYUJCLQ0OZmwqpdbkhao#MW&8%B@',
  detailed: " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
  minimal: ' .:-=+*#%@',
  blocks: ' ░▒▓█',
  katakana: ' .·:ｦｱｳｴｵｶｷｹｺｻｼｽｾｿﾀﾂﾃﾅﾆﾇﾈﾊﾋﾎﾏﾐﾑﾒﾓﾔﾕﾗﾘﾜ',
  binary: ' .01',
};

export const RAMP_LEVELS: Record<AsciiRampStyle, number> = {
  code: 20,
  classic: 41,
  detailed: 70,
  minimal: 10,
  blocks: 5,
  katakana: 16,
  binary: 4,
};

export const FONT_STACK = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';

export const TRANSITION_DURATIONS_MS: Record<
  Exclude<TransitionStyle, 'none'>,
  { switch: number; enter: number; exit: number }
> = {
  scanline: { switch: 1050, enter: 900, exit: 600 },
  beam: { switch: 1350, enter: 950, exit: 700 },
  signal: { switch: 1450, enter: 1100, exit: 700 },
};

export const TYPEWRITER_DURATION_MS = 850;

/** Side length of the scratch canvas used to measure a cover's brightness range. */
export const EXPOSURE_SAMPLE_SIZE = 96;
