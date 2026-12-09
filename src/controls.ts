import type { AsciiColorMode, AsciiSettings } from './ascii/config';
import type { AsciiRenderer } from './ascii/renderer';
import { requireEl } from './dom';

const PCT_KEYS = ['contrast', 'blackFloor', 'saturation', 'sharpen'] as const;

export function bindAsciiControls(renderer: AsciiRenderer, initial: AsciiSettings): void {
  const current: AsciiSettings = { ...initial };
  const readouts = {
    colorMode: requireEl<HTMLElement>('#ctl-colorMode-val'),
    cellSize: requireEl<HTMLElement>('#ctl-cellSize-val'),
    contrast: requireEl<HTMLElement>('#ctl-contrast-val'),
    blackFloor: requireEl<HTMLElement>('#ctl-blackFloor-val'),
    saturation: requireEl<HTMLElement>('#ctl-saturation-val'),
    sharpen: requireEl<HTMLElement>('#ctl-sharpen-val'),
  };

  function syncReadouts(): void {
    readouts.colorMode.textContent = current.colorMode;
    readouts.cellSize.textContent = String(current.cellSize);
    readouts.contrast.textContent = current.contrast.toFixed(2);
    readouts.blackFloor.textContent = current.blackFloor.toFixed(2);
    readouts.saturation.textContent = current.saturation.toFixed(2);
    readouts.sharpen.textContent = current.sharpen.toFixed(2);
  }

  syncReadouts();

  window.wallpaperPropertyListener = {
    applyUserProperties(props) {
      const patch: Partial<AsciiSettings> = {};

      const mode = props.colorMode?.value;
      if (mode === 'rgb' || mode === 'palette' || mode === 'duotone') {
        patch.colorMode = mode as AsciiColorMode;
      }

      const cell = Number(props.cellSize?.value);
      if (Number.isFinite(cell) && cell >= 5 && cell <= 20) {
        patch.cellSize = Math.round(cell);
      }

      for (const key of PCT_KEYS) {
        const raw = Number(props[key]?.value);
        if (Number.isFinite(raw)) patch[key] = raw / 100;
      }

      if (Object.keys(patch).length > 0) {
        Object.assign(current, patch);
        syncReadouts();
        renderer.updateSettings(patch);
      }
    },
  };
}
