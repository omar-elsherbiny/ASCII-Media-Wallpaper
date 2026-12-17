import { CaptionStyle, FONT_STACK } from './config';
import { formatTextProgressBar } from './math';
import type { CoverRect, Rgb01 } from './math';

const BAR_SLOTS = 12;

export interface HudState {
  hasImage: boolean;
  playing: boolean;
  paused: boolean;
  title: string;
  artist: string;
  progressPct: string;
  clockText: string;
  progressRatio: number;
  swatches: Rgb01[];
  accent: Rgb01;
}

function applySaturation([r, g, b]: Rgb01, saturation: number): Rgb01 {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return [
    clamp(luma + (r - luma) * saturation),
    clamp(luma + (g - luma) * saturation),
    clamp(luma + (b - luma) * saturation),
  ];
}

function toCssRgb(rgb: Rgb01, alpha = 1): string {
  const r = Math.round(rgb[0] * 255);
  const g = Math.round(rgb[1] * 255);
  const b = Math.round(rgb[2] * 255);
  return alpha < 1 ? `rgba(${r}, ${g}, ${b}, ${alpha})` : `rgb(${r}, ${g}, ${b})`;
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (maxWidth <= 0) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '…';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid) + ellipsis).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? text.slice(0, lo) + ellipsis : '';
}

export interface HudOverlay {
  readonly canvas: HTMLCanvasElement;
  /** Repaints only if state or layout changed; returns true when the texture needs re-upload. */
  paint(
    width: number,
    height: number,
    dpr: number,
    rect: CoverRect | null,
    hud: HudState,
    captionStyle: CaptionStyle,
    saturation: number
  ): boolean;
}

export function createHudOverlay(): HudOverlay {
  const canvas = document.createElement('canvas');
  const ctxOrNull = canvas.getContext('2d');
  if (!ctxOrNull) throw new Error('2D canvas is unavailable for HUD overlay');
  const ctx: CanvasRenderingContext2D = ctxOrNull;

  let lastKey = '';

  function paint(
    width: number,
    height: number,
    dpr: number,
    rect: CoverRect | null,
    hud: HudState,
    captionStyle: CaptionStyle,
    saturation: number
  ): boolean {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      lastKey = '';
    }

    const active = hud.hasImage && captionStyle !== 'off' && rect !== null;
    const swatchKey =
      captionStyle === 'swatches'
        ? hud.swatches
            .slice(0, 5)
            .map((c) => c.map((v) => Math.round(v * 255)).join(','))
            .join(';')
        : '';

    const textBar =
      captionStyle === 'bar' ? formatTextProgressBar(hud.progressRatio, BAR_SLOTS) : null;
    const nextKey = active
      ? [
          width,
          height,
          dpr,
          `${rect.x},${rect.y},${rect.width},${rect.height}`,
          hud.playing ? '1' : '0',
          hud.paused ? '1' : '0',
          hud.title,
          hud.artist,
          textBar ? `${textBar.filled.length}|${hud.clockText}` : `${hud.progressPct}|${hud.clockText}`,
          captionStyle,
          saturation.toFixed(2),
          swatchKey,
        ].join('|')
      : `${width}|${height}|empty`;

    if (nextKey === lastKey) return false;
    lastKey = nextKey;

    ctx.clearRect(0, 0, width, height);
    if (!active || !rect) return true;

    const dimAlpha = hud.paused ? 0.52 : 1;
    const fontPx = Math.round(11 * dpr);
    ctx.font = `${fontPx}px ${FONT_STACK}`;
    ctx.textBaseline = 'middle';

    const y = rect.y + rect.height + Math.round(16 * dpr);
    const leftX = rect.x;
    const rightX = rect.x + rect.width;
    const accent = applySaturation(hud.accent, saturation);

    let rightReserve = 0;

    if (textBar) {
      // Right side: [######      ] mm:ss / mm:ss
      const bracketOpen = '[';
      const bracketClose = ']';
      const clockSuffix = ` ${hud.clockText}`;
      const fullText = `${bracketOpen}${textBar.filled}${textBar.empty}${bracketClose}${clockSuffix}`;
      const totalW = ctx.measureText(fullText).width;

      let cursorX = rightX - totalW;
      ctx.textAlign = 'left';

      ctx.fillStyle = `rgba(182, 190, 210, ${0.52 * dimAlpha})`;
      ctx.fillText(bracketOpen, cursorX, y);
      cursorX += ctx.measureText(bracketOpen).width;

      if (textBar.filled.length > 0) {
        ctx.fillStyle = toCssRgb(accent, 0.92 * dimAlpha);
        ctx.fillText(textBar.filled, cursorX, y);
        cursorX += ctx.measureText(textBar.filled).width;
      }

      if (textBar.empty.length > 0) {
        cursorX += ctx.measureText(textBar.empty).width;
      }

      ctx.fillStyle = `rgba(182, 190, 210, ${0.52 * dimAlpha})`;
      ctx.fillText(bracketClose, cursorX, y);
      cursorX += ctx.measureText(bracketClose).width;

      ctx.fillStyle = `rgba(182, 190, 210, ${0.68 * dimAlpha})`;
      ctx.fillText(clockSuffix, cursorX, y);

      rightReserve = totalW + Math.round(14 * dpr);
    } else {
      // Right side: t XX.XX% · mm:ss / mm:ss
      const timeStr = `${hud.progressPct} · ${hud.clockText}`;
      const timeW = ctx.measureText(timeStr).width;
      ctx.fillStyle = `rgba(182, 190, 210, ${0.68 * dimAlpha})`;
      ctx.textAlign = 'right';
      ctx.fillText(timeStr, rightX, y);
      rightReserve = timeW + Math.round(14 * dpr);

      if (captionStyle === 'swatches' && hud.swatches.length > 0) {
        const count = Math.min(5, hud.swatches.length);
        const swW = Math.round(10 * dpr);
        const swH = Math.round(6 * dpr);
        const swGap = Math.round(3 * dpr);
        const totalSwW = count * swW + (count - 1) * swGap;
        const startX = rightX - timeW - Math.round(12 * dpr) - totalSwW;
        if (startX > leftX + 80 * dpr) {
          for (let i = 0; i < count; i++) {
            const c = applySaturation(hud.swatches[i], saturation);
            ctx.fillStyle = toCssRgb(c, 0.9 * dimAlpha);
            ctx.fillRect(startX + i * (swW + swGap), y - swH / 2, swW, swH);
          }
          rightReserve += totalSwW + Math.round(14 * dpr);
        }
      }
    }

    // Left side: status dot + title · artist
    const dotR = 2.6 * dpr;
    const dotX = leftX + dotR;
    ctx.fillStyle = toCssRgb(accent, (hud.paused ? 0.4 : 0.95) * dimAlpha);
    ctx.beginPath();
    ctx.arc(dotX, y, dotR, 0, Math.PI * 2);
    ctx.fill();

    const textX = leftX + dotR * 2 + Math.round(8 * dpr);
    const maxTrackW = Math.max(0, rightX - rightReserve - textX);
    const titleText = hud.title || '—';
    const artistText = hud.artist ? ` · ${hud.artist}` : '';

    ctx.textAlign = 'left';
    const titleShown = truncateText(ctx, titleText, maxTrackW);
    ctx.fillStyle = `rgba(236, 240, 248, ${0.92 * dimAlpha})`;
    ctx.fillText(titleShown, textX, y);

    if (artistText && titleShown === titleText) {
      const titleW = ctx.measureText(titleShown).width;
      const artistShown = truncateText(ctx, artistText, maxTrackW - titleW);
      if (artistShown) {
        ctx.fillStyle = `rgba(176, 184, 206, ${0.56 * dimAlpha})`;
        ctx.fillText(artistShown, textX + titleW, y);
      }
    }

    return true;
  }

  return { canvas, paint };
}
