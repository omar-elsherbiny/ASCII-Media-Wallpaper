import type {
  AsciiRampStyle,
  AsciiSettings,
  CaptionStyle,
  IdleMode,
  TransitionStyle,
} from './ascii/config';
import { parseWeColor } from './ascii/math';
import type { AsciiRenderer } from './ascii/renderer';
import { requireEl } from './dom';

const RAMP_STYLES: readonly AsciiRampStyle[] = [
  'code',
  'classic',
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
const CAPTION_STYLES: readonly CaptionStyle[] = ['off', 'text', 'swatches', 'bar', 'eqbar'];

const PCT_SLIDERS = [
  ['ambientWash', 150],
  ['saturation', 200],
  ['bloom', 150],
  ['fisheye', 100],
  ['vhs', 100],
  ['audioReactivity', 150],
] as const;

/**
 * Wallpaper Engine sidebar properties (project.json) -> renderer and page layout.
 * Never add <select> or <input> elements to index.html: they crash Wallpaper Engine's browser.
 */
export function bindAsciiControls(
  renderer: AsciiRenderer,
  stage: HTMLElement,
  initial: AsciiSettings
): void {
  const current: AsciiSettings = { ...initial };
  const readouts = {
    captionStyle: requireEl<HTMLElement>('#ctl-captionStyle-val'),
    ambientWash: requireEl<HTMLElement>('#ctl-ambientWash-val'),
    rampStyle: requireEl<HTMLElement>('#ctl-rampStyle-val'),
    transitionStyle: requireEl<HTMLElement>('#ctl-transitionStyle-val'),
    idleMode: requireEl<HTMLElement>('#ctl-idleMode-val'),
    cellSize: requireEl<HTMLElement>('#ctl-cellSize-val'),
    saturation: requireEl<HTMLElement>('#ctl-saturation-val'),
    bloom: requireEl<HTMLElement>('#ctl-bloom-val'),
    fisheye: requireEl<HTMLElement>('#ctl-fisheye-val'),
    vhs: requireEl<HTMLElement>('#ctl-vhs-val'),
    audioReactivity: requireEl<HTMLElement>('#ctl-audioReactivity-val'),
    mouseSpotlight: requireEl<HTMLElement>('#ctl-mouseSpotlight-val'),
    showAlbumTitle: requireEl<HTMLElement>('#ctl-showAlbumTitle-val'),
    idleColor: requireEl<HTMLElement>('#ctl-idleColor-val'),
  };

  function syncReadouts(): void {
    readouts.captionStyle.textContent = current.captionStyle;
    readouts.ambientWash.textContent = current.ambientWash.toFixed(2);
    readouts.rampStyle.textContent = current.rampStyle;
    readouts.transitionStyle.textContent = current.transitionStyle;
    readouts.idleMode.textContent = current.idleMode;
    readouts.cellSize.textContent = String(current.cellSize);
    readouts.saturation.textContent = current.saturation.toFixed(2);
    readouts.bloom.textContent = current.bloom.toFixed(2);
    readouts.fisheye.textContent = current.fisheye.toFixed(2);
    readouts.vhs.textContent = current.vhs.toFixed(2);
    readouts.audioReactivity.textContent = current.audioReactivity.toFixed(2);
    readouts.mouseSpotlight.textContent = String(current.mouseSpotlight);
    readouts.showAlbumTitle.textContent = String(current.showAlbumTitle);
    readouts.idleColor.textContent = current.idleColor.map((v) => v.toFixed(2)).join(' ');
  }

  stage.dataset.debug = 'false';
  syncReadouts();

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

      const caption = props.captionStyle?.value;
      if (
        typeof caption === 'string' &&
        (CAPTION_STYLES as readonly string[]).includes(caption)
      ) {
        patch.captionStyle = caption as CaptionStyle;
      }

      const spotlight = props.mouseSpotlight?.value;
      if (typeof spotlight === 'boolean') {
        patch.mouseSpotlight = spotlight;
      }

      const albumToggle = props.showAlbumTitle?.value;
      if (typeof albumToggle === 'boolean') {
        patch.showAlbumTitle = albumToggle;
      }

      const parsedIdleColor = parseWeColor(props.idleColor?.value);
      if (parsedIdleColor) {
        patch.idleColor = parsedIdleColor;
      }

      const debug = props.showDebug?.value;
      if (typeof debug === 'boolean') {
        stage.dataset.debug = String(debug);
        renderer.setDebugOpen(debug);
      }

      if (Object.keys(patch).length > 0) {
        Object.assign(current, patch);
        renderer.updateSettings(patch);
        syncReadouts();
      }
    },
  };
}
