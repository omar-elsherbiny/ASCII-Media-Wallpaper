import type { AsciiRampStyle, AsciiSettings, CaptionStyle } from './ascii/config';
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
const CAPTION_STYLES: readonly CaptionStyle[] = ['off', 'text', 'swatches', 'bar'];

const PCT_SLIDERS = [
  ['ambientWash', 150],
  ['saturation', 200],
  ['bloom', 150],
  ['fisheye', 100],
  ['vhs', 100],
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
    cellSize: requireEl<HTMLElement>('#ctl-cellSize-val'),
    saturation: requireEl<HTMLElement>('#ctl-saturation-val'),
    bloom: requireEl<HTMLElement>('#ctl-bloom-val'),
    fisheye: requireEl<HTMLElement>('#ctl-fisheye-val'),
    vhs: requireEl<HTMLElement>('#ctl-vhs-val'),
  };

  function syncReadouts(): void {
    readouts.captionStyle.textContent = current.captionStyle;
    readouts.ambientWash.textContent = current.ambientWash.toFixed(2);
    readouts.rampStyle.textContent = current.rampStyle;
    readouts.cellSize.textContent = String(current.cellSize);
    readouts.saturation.textContent = current.saturation.toFixed(2);
    readouts.bloom.textContent = current.bloom.toFixed(2);
    readouts.fisheye.textContent = current.fisheye.toFixed(2);
    readouts.vhs.textContent = current.vhs.toFixed(2);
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

      const caption = props.captionStyle?.value;
      if (
        typeof caption === 'string' &&
        (CAPTION_STYLES as readonly string[]).includes(caption)
      ) {
        patch.captionStyle = caption as CaptionStyle;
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
