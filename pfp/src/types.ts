export type Rgb01 = [number, number, number];

export type DitherMode = 'bayer4' | 'bayer2' | 'bayer8' | 'atkinson' | 'halftone' | 'flat';

export type AspectMode = 'square' | 'original';

export type CanvasTool = 'pan' | 'erase-bg' | 'keep-fg';

export interface CropState {
  /** Normalized horizontal pan in [-1, 1], 0 = centered. */
  panX: number;
  /** Normalized vertical pan in [-1, 1], -1 = top, 0 = centered, 1 = bottom. */
  panY: number;
  /** Zoom multiplier >= 1. */
  zoom: number;
}

export interface PfpSettings {
  ditherMode: DitherMode;
  aspectMode: AspectMode;
  /** Logical horizontal pixel resolution before integer upscaling (48..320). */
  pixelWidth: number;
  /** Target PNG export dimension along the longest edge (512, 1024, 2048). */
  exportSize: number;
  /** Dark ink hex color. */
  inkHex: string;
  /** Light paper hex color. */
  paperHex: string;
  /** Use a custom solid background color when cutout is active (instead of paperHex). */
  useCustomBg: boolean;
  bgHex: string;
  /** Optional 3rd accent color mode (e.g. vivid red horns or gold eyes). */
  accentEnabled: boolean;
  accentHex: string;
  /** Target hue in degrees (0 = red, 44 = gold, 125 = green, 200 = cyan, 325 = pink). */
  accentHueDeg: number;
  /** Saturation gate for accent capture (0.15..0.85). */
  accentThreshold: number;
  /** Percentile auto-exposure computed over foreground pixels. */
  autoExpose: boolean;
  /** Manual brightness bias (-0.4..0.4). */
  exposure: number;
  /** Black floor clip (0..0.45): pushes shadows cleanly to solid ink. */
  shadowClip: number;
  /** White ceiling clip (0.55..1.0): pushes lit skin cleanly to pure spotless paper. */
  highlightClip: number;
  /** S-curve contrast strength (0.6..2.4). */
  contrast: number;
  /** 4-neighbor unsharp mask strength (0..1.5). */
  sharpen: number;
  /** Anime dark-lineart preservation boost (0..1). */
  lineartBoost: number;
  /** Share of max(r,g,b) blended into luma (from ascii_media). */
  chromaWeight: number;
  /** AI anime subject cutout active. */
  cutoutEnabled: boolean;
  /** Alpha cutoff threshold for subject mask (0.1..0.9). */
  cutoutThreshold: number;
  /** Edge softness (0 = crisp solid pixel cutout, 0.35 = soft dithered fade). */
  cutoutSoftness: number;
  /** Subtle tactile paper/print grain overlay (0..1). */
  paperGrain: number;
  /** Preview-only circular avatar guide overlay. */
  circlePreview: boolean;
}

export interface PalettePreset {
  id: string;
  name: string;
  inkHex: string;
  paperHex: string;
  accentHex: string;
  bgHex?: string;
}

export interface SavedPreset {
  id: string;
  name: string;
  settings: PfpSettings;
}

export const PALETTE_PRESETS: readonly PalettePreset[] = [
  { id: 'ref-navy', name: 'Reference Navy', inkHex: '#000733', paperHex: '#e8eaff', accentHex: '#e6192e' },
  { id: 'ink-paper', name: 'Ink & Paper', inkHex: '#0d0e14', paperHex: '#f4f2ec', accentHex: '#dc2626' },
  { id: 'midnight', name: 'Midnight Invert', inkHex: '#e8eaff', paperHex: '#05081a', accentHex: '#ff385c' },
  { id: 'crimson', name: 'Crimson Manga', inkHex: '#1d0710', paperHex: '#fff0f4', accentHex: '#e11d48' },
  { id: 'pocket', name: 'Pocket LCD', inkHex: '#0f380f', paperHex: '#9bbc0f', accentHex: '#306230' },
  { id: 'tangerine', name: 'Tangerine', inkHex: '#26180c', paperHex: '#e6e0d2', accentHex: '#ff4d00', bgHex: '#ff4d00' },
  { id: 'halftone-red', name: 'Halftone Crimson', inkHex: '#0a080c', paperHex: '#ff1648', accentHex: '#f5a623' },
  { id: 'cobalt-print', name: 'Cobalt Print', inkHex: '#0057c8', paperHex: '#f3efe4', accentHex: '#d90429' },
];

export const DEFAULT_CROP: CropState = {
  panX: 0,
  panY: 0,
  zoom: 1,
};

export const DEFAULT_PFP_SETTINGS: PfpSettings = {
  ditherMode: 'bayer4',
  aspectMode: 'square',
  pixelWidth: 192,
  exportSize: 1024,
  inkHex: '#000733',
  paperHex: '#e8eaff',
  useCustomBg: false,
  bgHex: '#ff4d00',
  accentEnabled: false,
  accentHex: '#e6192e',
  accentHueDeg: 0,
  accentThreshold: 0.56,
  autoExpose: true,
  exposure: 0,
  shadowClip: 0.08,
  highlightClip: 0.9,
  contrast: 1.25,
  sharpen: 0.45,
  lineartBoost: 0.42,
  chromaWeight: 0.35,
  cutoutEnabled: false,
  cutoutThreshold: 0.5,
  cutoutSoftness: 0.04,
  paperGrain: 0,
  circlePreview: false,
};
