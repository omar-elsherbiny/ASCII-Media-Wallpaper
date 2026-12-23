import type {
  AsciiRampStyle,
  AsciiSettings,
  CaptionStyle,
  ClockFormat,
  IdleMode,
  TransitionStyle,
} from './ascii/config';
import { parseWeColor } from './ascii/math';
import type { AsciiRenderer } from './ascii/renderer';

const RAMP_STYLES: readonly AsciiRampStyle[] = [
  'code',
  'classic',
  'detailed',
  'minimal',
  'blocks',
  'katakana',
  'binary',
];
const TRANSITION_STYLES: readonly TransitionStyle[] = [
  'none',
  'scanline',
  'beam',
  'signal',
];
const IDLE_MODES: readonly IdleMode[] = ['off', 'prompt', 'torus', 'scope', 'static'];
const CLOCK_FORMATS: readonly ClockFormat[] = ['12h', '24h'];
const CAPTION_STYLES: readonly CaptionStyle[] = ['off', 'percent', 'bar'];

const PCT_SLIDERS = [
  ['ambientWash', 150],
  ['saturation', 200],
  ['bloom', 150],
  ['fisheye', 100],
  ['vhs', 100],
  ['audioReactivity', 200],
] as const;

const BOOL_TOGGLES = [
  'alwaysShowIdle',
  'showCaptionSwatches',
  'showCaptionEq',
  'showAlbumTitle',
  'audioTransients',
  'mouseSpotlight',
] as const;

/**
 * Wallpaper Engine sidebar properties (project.json) -> renderer settings.
 * Never add <select> or <input> elements to index.html: they crash Wallpaper Engine's browser.
 */
export function bindAsciiControls(renderer: AsciiRenderer): void {
  window.wallpaperPropertyListener = {
    applyUserProperties(props) {
      const patch: Partial<AsciiSettings> = {};

      const cell = Number(props.cellSize?.value);
      if (Number.isFinite(cell) && cell >= 5 && cell <= 20) {
        patch.cellSize = Math.round(cell);
      }

      for (const [key, maxPct] of PCT_SLIDERS) {
        const raw = Number(props[key]?.value);
        if (Number.isFinite(raw)) {
          patch[key] = Math.min(maxPct, Math.max(0, raw)) / 100;
        }
      }

      for (const key of BOOL_TOGGLES) {
        const val = props[key]?.value;
        if (typeof val === 'boolean') {
          patch[key] = val;
        }
      }

      const ramp = props.rampStyle?.value;
      if (typeof ramp === 'string' && (RAMP_STYLES as readonly string[]).includes(ramp)) {
        patch.rampStyle = ramp as AsciiRampStyle;
      }

      const transition = props.transitionStyle?.value;
      if (
        typeof transition === 'string' &&
        (TRANSITION_STYLES as readonly string[]).includes(transition)
      ) {
        patch.transitionStyle = transition as TransitionStyle;
      }

      const idle = props.idleMode?.value;
      if (typeof idle === 'string' && (IDLE_MODES as readonly string[]).includes(idle)) {
        patch.idleMode = idle as IdleMode;
      }

      const clkFmt = props.clockFormat?.value;
      if (typeof clkFmt === 'string' && (CLOCK_FORMATS as readonly string[]).includes(clkFmt)) {
        patch.clockFormat = clkFmt as ClockFormat;
      }

      const caption = props.captionStyle?.value;
      if (
        typeof caption === 'string' &&
        (CAPTION_STYLES as readonly string[]).includes(caption)
      ) {
        patch.captionStyle = caption as CaptionStyle;
      }

      const parsedIdleColor = parseWeColor(props.idleColor?.value);
      if (parsedIdleColor) {
        patch.idleColor = parsedIdleColor;
      }

      if (Object.keys(patch).length > 0) {
        renderer.updateSettings(patch);
      }
    },
  };
}
