import {
  applyPalettePreset,
  chromaBrightness,
  computeCropUvRect,
  computeExportScale,
  computeExposure,
  computeLogicalSize,
  hexToRgb01,
  runAtkinsonDither,
  sanitizeSettings,
} from '../src/core';
import { DEFAULT_PFP_SETTINGS, PALETTE_PRESETS } from '../src/types';

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

// computeLogicalSize
{
  const sq = computeLogicalSize(1200, 900, 192, 'square');
  check(sq.width === 192 && sq.height === 192, 'square mode returns equal logical dimensions');

  const orig = computeLogicalSize(1200, 900, 200, 'original');
  check(orig.width === 200 && orig.height === 150, 'original mode preserves aspect ratio');
}

// computeExportScale
{
  check(computeExportScale(192, 192, 1024) === 5, '192 -> 1024 chooses integer 5x (960px)');
  check(computeExportScale(128, 128, 1024) === 8, '128 -> 1024 chooses exact 8x (1024px)');
  check(computeExportScale(256, 256, 512) === 2, '256 -> 512 chooses exact 2x');
  check(computeExportScale(320, 320, 100) === 1, 'scale never drops below 1');
}

// computeCropUvRect
{
  const wideSq = computeCropUvRect(1600, 800, 192, 192, { panX: 0, panY: 0, zoom: 1 });
  check(Math.abs(wideSq.u1 - wideSq.u0 - 0.5) < 1e-6, '2:1 image in 1:1 crop spans 0.5 horizontally');
  check(Math.abs(wideSq.u0 - 0.25) < 1e-6, 'centered wide crop starts at u=0.25');

  const topPan = computeCropUvRect(800, 1600, 192, 192, { panX: 0, panY: -1, zoom: 1 });
  check(Math.abs(topPan.v1 - 1.0) < 1e-6, 'panY=-1 aligns top edge to v=1');

  const zoomed = computeCropUvRect(1000, 1000, 192, 192, { panX: 1, panY: 1, zoom: 2 });
  check(Math.abs(zoomed.u1 - 1.0) < 1e-6 && zoomed.u0 >= 0, 'zoomed pan stays within [0, 1]');
  check(Math.abs(zoomed.v0) < 1e-6 && zoomed.v1 <= 1, 'zoomed bottom pan stays within [0, 1]');
}

// chromaBrightness & computeExposure & hexToRgb01
{
  const navy = hexToRgb01('#000733');
  check(navy[0] === 0 && Math.abs(navy[2] - 51 / 255) < 1e-6, 'parses reference navy hex');
  check(chromaBrightness(1, 0, 0, 0.35) > 0.2126, 'chromaBrightness lifts saturated red');

  const darkVals = Array.from({ length: 200 }, (_, i) => (i / 199) * 0.2);
  const exp = computeExposure(darkVals);
  check(exp.low <= 0.02 && exp.high >= 0.32, 'auto-exposure lifts dark scene safely');
}

// runAtkinsonDither: 2-color + 3rd accent + solid cutout BG isolation
{
  const w = 16;
  const h = 16;
  const pre = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const isBg = y < 4;
      pre[i * 4] = x < 8 ? 128 : 130; // midtone
      pre[i * 4 + 1] = !isBg && x >= 8 ? 240 : 0; // right half has accent mask
      pre[i * 4 + 2] = isBg ? 255 : 0; // top 4 rows are cutout BG
      pre[i * 4 + 3] = 255;
    }
  }
  const ink: [number, number, number] = [0, 7 / 255, 51 / 255];
  const paper: [number, number, number] = [232 / 255, 234 / 255, 1];
  const accent: [number, number, number] = [230 / 255, 25 / 255, 46 / 255];
  const bg: [number, number, number] = [1, 77 / 255, 0];

  const out = runAtkinsonDither(pre, w, h, ink, paper, accent, bg, true);
  let sawInk = false;
  let sawPaper = false;
  let sawAccent = false;
  let bgClean = true;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = out[i];
      const g = out[i + 1];
      const b = out[i + 2];
      if (y < 4) {
        if (r !== 255 || g !== 77 || b !== 0) bgClean = false;
      } else if (r === 0 && g === 7 && b === 51) {
        sawInk = true;
      } else if (r === 232 && g === 234 && b === 255) {
        sawPaper = true;
      } else if (r === 230 && g === 25 && b === 46) {
        sawAccent = true;
      } else {
        throw new Error(`FAIL: unexpected palette color rgb(${r},${g},${b})`);
      }
    }
  }
  check(bgClean, 'cutout BG rows stay 100% solid custom BG color');
  check(sawInk && sawPaper && sawAccent, 'Atkinson emits exact ink, paper, and accent colors');
}

// applyPalettePreset: changes colors only without resetting sliders/algorithm/cutout
{
  const custom = {
    ...DEFAULT_PFP_SETTINGS,
    ditherMode: 'atkinson' as const,
    pixelWidth: 128,
    contrast: 1.8,
    cutoutEnabled: true,
    accentEnabled: true,
    paperGrain: 0.5,
  };
  const pocket = PALETTE_PRESETS.find((p) => p.id === 'pocket')!;
  const after = applyPalettePreset(custom, pocket);
  check(after.inkHex === '#0f380f' && after.paperHex === '#9bbc0f', 'palette preset applies ink/paper');
  check(
    after.ditherMode === 'atkinson' &&
      after.pixelWidth === 128 &&
      after.contrast === 1.8 &&
      after.cutoutEnabled &&
      after.accentEnabled &&
      after.paperGrain === 0.5,
    'palette preset preserves all non-color settings'
  );
  check(PALETTE_PRESETS.length === 8, 'all 8 past + current palette presets are present');
}

// sanitizeSettings: restores valid saved JSON and falls back cleanly on corrupt fields
{
  const parsed = sanitizeSettings(
    {
      ditherMode: 'halftone',
      pixelWidth: 144,
      inkHex: '#112233',
      shadowClip: 0.2,
      highlightClip: 0.85,
      cutoutEnabled: true,
      badField: 'ignored',
      contrast: 999,
    },
    DEFAULT_PFP_SETTINGS
  );
  check(parsed.ditherMode === 'halftone' && parsed.pixelWidth === 144, 'restores valid fields');
  check(parsed.inkHex === '#112233' && parsed.cutoutEnabled, 'restores hex and booleans');
  check(parsed.contrast === 2.4, 'clamps out-of-range numeric fields safely');
}

console.log('All pfp tests passed!');
