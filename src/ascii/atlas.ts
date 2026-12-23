import { FONT_STACK, RAMP_CANDIDATES, RAMP_LEVELS } from './config';
import type { AsciiRampStyle } from './config';
import { Glyph, pickEvenRamp } from './math';

export interface GlyphAtlas {
  /** One row of glyphs, emptiest (index 0, a space) to densest. White ink in the alpha channel. */
  canvas: HTMLCanvasElement;
  glyphCount: number;
  cellW: number;
  cellH: number;
  rampStyle: AsciiRampStyle;
  ramp: string;
  /** Atlas indices for Sobel edge glyphs [-, |, /, \], or [-1, -1, -1, -1] when disabled. */
  edgeIndices: readonly [number, number, number, number];
}

/**
 * Draw the candidate glyphs at the exact physical cell size, measure how much ink each one
 * covers, and keep an evenly spaced subset. The cell width comes from the font advance.
 */
export function buildAtlas(cellH: number, rampStyle: AsciiRampStyle): GlyphAtlas {
  const fontPx = Math.max(4, Math.round(cellH * 0.9));
  const font = `${fontPx}px ${FONT_STACK}`;

  const scratch = document.createElement('canvas');
  const sctx = scratch.getContext('2d', { willReadFrequently: true });
  if (!sctx) throw new Error('2D canvas is unavailable');

  sctx.font = font;
  const cellW = Math.max(2, Math.round(sctx.measureText('M').width));
  scratch.width = cellW; // resizing resets the context state, so style is set per paint
  scratch.height = cellH;

  const paint = (ch: string): void => {
    sctx.clearRect(0, 0, cellW, cellH);
    sctx.font = font;
    sctx.fillStyle = '#ffffff';
    sctx.textAlign = 'center';
    sctx.textBaseline = 'middle';
    sctx.fillText(ch, cellW / 2, cellH / 2);
  };

  const measured: Glyph[] = Array.from(new Set(RAMP_CANDIDATES[rampStyle])).map((ch) => {
    paint(ch);
    const data = sctx.getImageData(0, 0, cellW, cellH).data;
    let sum = 0;
    for (let i = 3; i < data.length; i += 4) sum += data[i];
    return { ch, ink: sum / (255 * cellW * cellH) };
  });

  const ramp = pickEvenRamp(measured, RAMP_LEVELS[rampStyle]);

  const canvas = document.createElement('canvas');
  canvas.width = ramp.length * cellW;
  canvas.height = cellH;
  const actx = canvas.getContext('2d');
  if (!actx) throw new Error('2D canvas is unavailable');
  ramp.forEach((glyph, i) => {
    paint(glyph.ch);
    actx.drawImage(scratch, i * cellW, 0);
  });

  const rampStr = ramp.map((g) => g.ch).join('');
  const edgeIndices: readonly [number, number, number, number] =
    rampStyle === 'detailed'
      ? [
          rampStr.indexOf('-'),
          rampStr.indexOf('|'),
          rampStr.indexOf('/'),
          rampStr.indexOf('\\'),
        ]
      : [-1, -1, -1, -1];

  return {
    canvas,
    glyphCount: ramp.length,
    cellW,
    cellH,
    rampStyle,
    ramp: rampStr,
    edgeIndices,
  };
}
