import type { AsciiColorMode, AsciiSettings } from './ascii/config';
import type { AsciiRenderer } from './ascii/renderer';
import { requireEl } from './dom';

// Each slider id is `ctl-<key>` with a readout `ctl-<key>-val`. Ranges live in index.html.
const SLIDERS = ['cellSize', 'contrast', 'blackFloor', 'saturation', 'sharpen'] as const;

const DECIMALS: Record<(typeof SLIDERS)[number], number> = {
  cellSize: 0,
  contrast: 2,
  blackFloor: 2,
  saturation: 2,
  sharpen: 2,
};

export function bindAsciiControls(renderer: AsciiRenderer, initial: AsciiSettings): void {
  for (const key of SLIDERS) {
    const input = requireEl<HTMLInputElement>(`#ctl-${key}`);
    const output = requireEl<HTMLElement>(`#ctl-${key}-val`);

    input.value = String(initial[key]);
    output.textContent = initial[key].toFixed(DECIMALS[key]);

    input.addEventListener('input', () => {
      const value = Number(input.value);
      output.textContent = value.toFixed(DECIMALS[key]);
      const patch: Partial<AsciiSettings> = {};
      patch[key] = value;
      renderer.updateSettings(patch);
    });
  }

  const mode = requireEl<HTMLSelectElement>('#ctl-colorMode');
  mode.value = initial.colorMode;
  mode.addEventListener('change', () => {
    renderer.updateSettings({ colorMode: mode.value as AsciiColorMode });
  });
}
