import type { AsciiRampStyle, AsciiSettings } from './ascii/config';
import type { AsciiRenderer } from './ascii/renderer';
import { requireEl } from './dom';

const RAMP_STYLES: readonly AsciiRampStyle[] = ['code', 'classic', 'minimal'];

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
    rampStyle: requireEl<HTMLElement>('#ctl-rampStyle-val'),
    cellSize: requireEl<HTMLElement>('#ctl-cellSize-val'),
    saturation: requireEl<HTMLElement>('#ctl-saturation-val'),
  };

  function syncReadouts(): void {
    readouts.rampStyle.textContent = current.rampStyle;
    readouts.cellSize.textContent = String(current.cellSize);
    readouts.saturation.textContent = current.saturation.toFixed(2);
  }

  stage.dataset.debug = 'false';
  stage.dataset.caption = 'true';
  syncReadouts();

  window.wallpaperPropertyListener = {
    applyUserProperties(props) {
      const patch: Partial<AsciiSettings> = {};

      const cell = Number(props.cellSize?.value);
      if (Number.isFinite(cell) && cell >= 5 && cell <= 20) {
        patch.cellSize = Math.round(cell);
      }

      const saturation = Number(props.saturation?.value);
      if (Number.isFinite(saturation)) {
        patch.saturation = Math.min(2, Math.max(0, saturation / 100));
      }

      const ramp = props.rampStyle?.value;
      if (typeof ramp === 'string' && (RAMP_STYLES as readonly string[]).includes(ramp)) {
        patch.rampStyle = ramp as AsciiRampStyle;
      }

      // The debug dock and caption change how much room the ASCII art gets.
      let layoutChanged = false;
      const debug = props.showDebug?.value;
      if (typeof debug === 'boolean') {
        stage.dataset.debug = String(debug);
        layoutChanged = true;
      }
      const caption = props.showCaption?.value;
      if (typeof caption === 'boolean') {
        stage.dataset.caption = String(caption);
        layoutChanged = true;
      }

      if (Object.keys(patch).length > 0) {
        Object.assign(current, patch);
        renderer.updateSettings(patch);
        syncReadouts();
      }
      if (layoutChanged) renderer.resize();
    },
  };
}
