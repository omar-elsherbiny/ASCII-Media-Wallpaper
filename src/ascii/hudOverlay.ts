import { CaptionStyle, FONT_STACK, IdleMode } from './config';
import { formatCaptionSuffix, formatTextProgressBar, sliceTypewriter } from './math';
import type { CoverRect, Rgb01 } from './math';

const BAR_SLOTS = 12;

export interface HudState {
  hasImage: boolean;
  playing: boolean;
  paused: boolean;
  title: string;
  artist: string;
  albumTitle: string;
  progressPct: string;
  clockText: string;
  progressRatio: number;
  swatches: Rgb01[];
  accent: Rgb01;
}

export interface HudPaintOptions {
  captionStyle: CaptionStyle;
  showCaptionSwatches: boolean;
  showCaptionEq: boolean;
  saturation: number;
  captionReveal: number;
  hudDimAlpha: number;
  idleMode: IdleMode;
  idleAlpha: number;
  idleColor: Rgb01;
  promptCursorOn: boolean;
  clock24: string;
  showAlbumTitle: boolean;
  miniEq: readonly [number, number, number, number];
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
    opts: HudPaintOptions
  ): boolean;
}

export function createHudOverlay(): HudOverlay {
  const canvas = document.createElement('canvas');
  const ctxOrNull = canvas.getContext('2d');
  if (!ctxOrNull) throw new Error('2D canvas is unavailable for HUD overlay');
  const ctx: CanvasRenderingContext2D = ctxOrNull;

  let lastKey = '';

  function paintIdlePrompt(
    width: number,
    height: number,
    dpr: number,
    opts: HudPaintOptions
  ): void {
    const alpha = Math.min(1, Math.max(0, opts.idleAlpha));
    if (alpha <= 0.01) return;

    const fontPx = Math.round(13 * dpr);
    ctx.font = `${fontPx}px ${FONT_STACK}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    const userHost = 'admin@localhost';
    const tilde = ' ~';
    const clockSep = ' · ';
    const clockStr = opts.clock24;
    const promptGlyph = '❯ ';

    const charW = ctx.measureText('M').width;
    const prefixW = Math.round(charW * 2.6);
    const fullLine1W = prefixW + ctx.measureText(`${userHost}${tilde}${clockSep}${clockStr}`).width;
    const startX = Math.round((width - fullLine1W) / 2);
    const lineH = Math.round(fontPx * 1.7);
    const y1 = Math.round(height / 2 - lineH * 0.5);
    const y2 = y1 + lineH;

    const idleBase = applySaturation(opts.idleColor, opts.saturation);
    const treeColor = toCssRgb([idleBase[0] * 0.72, idleBase[1] * 0.72, idleBase[2] * 0.72], 0.82 * alpha);
    const hostColor = `rgba(226, 234, 248, ${0.88 * alpha})`;
    const mutedColor = `rgba(176, 190, 214, ${0.56 * alpha})`;
    const accentColor = toCssRgb(
      [
        Math.min(1, idleBase[0] * 0.85 + 0.15),
        Math.min(1, idleBase[1] * 0.85 + 0.15),
        Math.min(1, idleBase[2] * 0.85 + 0.15),
      ],
      0.95 * alpha
    );

    // Crisp vector box-drawing bracket (╭─ / ╰─) immune to fallback font width quirks
    const stemX = Math.round(startX + charW * 0.45) + 0.5;
    const dashEndX = Math.round(startX + charW * 1.75);
    const radius = Math.max(3, Math.round(charW * 0.55));
    ctx.save();
    ctx.strokeStyle = treeColor;
    ctx.lineWidth = Math.max(1.2, 1.35 * dpr);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(dashEndX, y1);
    ctx.arcTo(stemX, y1, stemX, y2, radius);
    ctx.arcTo(stemX, y2, dashEndX, y2, radius);
    ctx.lineTo(dashEndX, y2);
    ctx.stroke();
    ctx.restore();

    // Line 1: ╭─ admin@localhost ~ · HH:MM:SS
    let x = startX + prefixW;
    ctx.fillStyle = hostColor;
    ctx.fillText(userHost, x, y1);
    x += ctx.measureText(userHost).width;

    ctx.fillStyle = accentColor;
    ctx.fillText(tilde, x, y1);
    x += ctx.measureText(tilde).width;

    ctx.fillStyle = mutedColor;
    ctx.fillText(`${clockSep}${clockStr}`, x, y1);

    // Line 2: ╰─ ❯ █
    let x2 = startX + prefixW;
    ctx.fillStyle = accentColor;
    ctx.fillText(promptGlyph, x2, y2);
    x2 += ctx.measureText(promptGlyph).width;

    if (opts.promptCursorOn) {
      const curW = Math.max(5, Math.round(charW));
      const curH = Math.max(9, Math.round(fontPx * 1.05));
      ctx.fillStyle = accentColor;
      ctx.fillRect(Math.round(x2), Math.round(y2 - curH / 2), curW, curH);
    }
  }

  function paintStaticBadge(
    width: number,
    height: number,
    dpr: number,
    opts: HudPaintOptions
  ): void {
    const alpha = Math.min(1, Math.max(0, opts.idleAlpha));
    if (alpha <= 0.01) return;

    const mainPx = Math.round(13 * dpr);
    const subPx = Math.round(10 * dpr);
    const label = 'NO SIGNAL';
    const subLabel = opts.clock24;

    ctx.font = `${mainPx}px ${FONT_STACK}`;
    const mainW = ctx.measureText(label).width;
    const dotSize = Math.round(5 * dpr);
    const dotGap = Math.round(10 * dpr);
    const padX = Math.round(24 * dpr);
    const padY = Math.round(14 * dpr);
    const boxW = Math.round(mainW + dotSize + dotGap + padX * 2);
    const boxH = Math.round(mainPx + subPx + Math.round(10 * dpr) + padY * 2);

    const boxX = Math.round((width - boxW) / 2);
    const boxY = Math.round((height - boxH) / 2);

    const idleBase = applySaturation(opts.idleColor, opts.saturation);

    // Subtle dark-glass terminal panel behind badge so snow never muddies text
    ctx.fillStyle = `rgba(6, 8, 13, ${0.78 * alpha})`;
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeStyle = toCssRgb(idleBase, 0.42 * alpha);
    ctx.lineWidth = Math.max(1, Math.round(1 * dpr));
    ctx.strokeRect(boxX + 0.5, boxY + 0.5, boxW - 1, boxH - 1);

    const rowY = boxY + padY + Math.round(mainPx * 0.52);
    const rowStartX = boxX + padX;
    ctx.fillStyle = toCssRgb(idleBase, (opts.promptCursorOn ? 0.95 : 0.25) * alpha);
    ctx.beginPath();
    ctx.arc(rowStartX + dotSize / 2, rowY, dotSize / 2, 0, Math.PI * 2);
    ctx.fill();

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = `rgba(232, 240, 252, ${0.92 * alpha})`;
    ctx.fillText(label, rowStartX + dotSize + dotGap, rowY);

    ctx.font = `${subPx}px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = `rgba(170, 186, 212, ${0.62 * alpha})`;
    ctx.fillText(subLabel, boxX + boxW / 2, boxY + boxH - padY - Math.round(subPx * 0.42));
  }

  function paint(
    width: number,
    height: number,
    dpr: number,
    rect: CoverRect | null,
    hud: HudState,
    opts: HudPaintOptions
  ): boolean {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      lastKey = '';
    }

    const showTrackHud = hud.hasImage && opts.captionStyle !== 'off' && rect !== null;
    const isBarMode = showTrackHud && opts.captionStyle === 'bar';
    const showMiniEq = showTrackHud && opts.showCaptionEq;
    const showSwatches = showTrackHud && opts.showCaptionSwatches && hud.swatches.length > 0;
    const showPromptIdle =
      !hud.hasImage && opts.idleMode === 'prompt' && opts.idleAlpha > 0.01;
    const showStaticIdle =
      !hud.hasImage && opts.idleMode === 'static' && opts.idleAlpha > 0.01;

    const eqKey = showMiniEq
      ? opts.miniEq.map((v) => Math.round(v * 20)).join(',')
      : '';

    const swatchKey = showSwatches
      ? hud.swatches
          .slice(0, 5)
          .map((c) => c.map((v) => Math.round(v * 255)).join(','))
          .join(';')
      : '';

    const textBar = isBarMode ? formatTextProgressBar(hud.progressRatio, BAR_SLOTS) : null;
    const suffix = showTrackHud
      ? formatCaptionSuffix(hud.title, hud.artist, hud.albumTitle, opts.showAlbumTitle)
      : '';
    const typed = showTrackHud
      ? sliceTypewriter(hud.title, hud.artist, opts.captionReveal, suffix)
      : null;

    let nextKey: string;
    if (showTrackHud && rect && typed) {
      nextKey = [
        'hud',
        width,
        height,
        dpr,
        `${rect.x},${rect.y},${rect.width},${rect.height}`,
        hud.playing ? '1' : '0',
        opts.hudDimAlpha.toFixed(2),
        `${typed.titleShown}|${typed.artistShown}|${typed.showCursor ? 1 : 0}`,
        textBar ? `${textBar.filled.length}|${hud.clockText}` : `${hud.progressPct}|${hud.clockText}`,
        opts.captionStyle,
        opts.showCaptionSwatches ? '1' : '0',
        opts.showCaptionEq ? '1' : '0',
        opts.saturation.toFixed(2),
        swatchKey,
        eqKey,
      ].join('|');
    } else if (showPromptIdle || showStaticIdle) {
      nextKey = [
        showPromptIdle ? 'prompt' : 'static',
        width,
        height,
        dpr,
        opts.clock24,
        opts.promptCursorOn ? '1' : '0',
        opts.saturation.toFixed(2),
        opts.idleAlpha.toFixed(2),
        opts.idleColor.map((v) => Math.round(v * 255)).join(','),
      ].join('|');
    } else {
      nextKey = `${width}|${height}|empty`;
    }

    if (nextKey === lastKey) return false;
    lastKey = nextKey;

    ctx.clearRect(0, 0, width, height);

    if (showPromptIdle) {
      paintIdlePrompt(width, height, dpr, opts);
      return true;
    }
    if (showStaticIdle) {
      paintStaticBadge(width, height, dpr, opts);
      return true;
    }

    if (!showTrackHud || !rect || !typed) return true;

    const dimAlpha = Math.min(1, Math.max(0.2, opts.hudDimAlpha));
    const accent = applySaturation(hud.accent, opts.saturation);
    const dotFade = Math.min(1, Math.max(0, (dimAlpha - 0.52) / (1.0 - 0.52)));
    const fontPx = Math.round(11 * dpr);
    ctx.font = `${fontPx}px ${FONT_STACK}`;
    ctx.textBaseline = 'middle';

    const y = rect.y + rect.height + Math.round(16 * dpr);
    const leftX = rect.x;
    const rightX = rect.x + rect.width;

    let rightEdgeX = rightX;

    if (textBar) {
      const bracketOpen = '[';
      const bracketClose = ']';
      const clockSuffix = ` ${hud.clockText}`;
      const fullText = `${bracketOpen}${textBar.filled}${textBar.empty}${bracketClose}${clockSuffix}`;
      const totalW = ctx.measureText(fullText).width;

      const barStartX = rightX - totalW;
      let cursorX = barStartX;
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

      rightEdgeX = barStartX;
    } else {
      const timeStr = `${hud.progressPct} · ${hud.clockText}`;
      const timeW = ctx.measureText(timeStr).width;
      ctx.fillStyle = `rgba(182, 190, 210, ${0.68 * dimAlpha})`;
      ctx.textAlign = 'right';
      ctx.fillText(timeStr, rightX, y);
      rightEdgeX = rightX - timeW;
    }

    if (showMiniEq) {
      const barW = Math.max(2, Math.round(2.5 * dpr));
      const barGap = Math.max(1.5, Math.round(2 * dpr));
      const eqTotalW = 4 * barW + 3 * barGap;
      const eqX = Math.round(rightEdgeX - Math.round(10 * dpr) - eqTotalW);
      if (eqX > leftX + 80 * dpr) {
        const metrics = ctx.measureText('[#]');
        const ascent = metrics.actualBoundingBoxAscent || fontPx * 0.55;
        const descent = metrics.actualBoundingBoxDescent || fontPx * 0.45;
        const maxH = Math.max(Math.round(fontPx * 1.0), Math.round(ascent + descent));
        const minH = Math.max(2, Math.round(2 * dpr));
        const baseY = Math.round(y + descent);
        for (let i = 0; i < 4; i++) {
          const raw = Math.min(1, Math.max(0, opts.miniEq[i]));
          const boosted = raw > 0 ? Math.min(1, Math.pow(raw, 0.65) * 1.15) : 0;
          const h = Math.max(minH, Math.round(minH + boosted * (maxH - minH)));
          ctx.fillStyle = toCssRgb(accent, (0.42 + 0.54 * boosted) * dimAlpha);
          ctx.fillRect(Math.round(eqX + i * (barW + barGap)), baseY - h, barW, h);
        }
        rightEdgeX = eqX;
      }
    }

    if (showSwatches) {
      const count = Math.min(5, hud.swatches.length);
      const swW = Math.round(10 * dpr);
      const swH = Math.round(6 * dpr);
      const swGap = Math.round(3 * dpr);
      const totalSwW = count * swW + (count - 1) * swGap;
      const swX = Math.round(rightEdgeX - Math.round(12 * dpr) - totalSwW);
      if (swX > leftX + 80 * dpr) {
        for (let i = 0; i < count; i++) {
          const c = applySaturation(hud.swatches[i], opts.saturation);
          ctx.fillStyle = toCssRgb(c, 0.9 * dimAlpha);
          ctx.fillRect(swX + i * (swW + swGap), y - swH / 2, swW, swH);
        }
        rightEdgeX = swX;
      }
    }

    const rightReserve = rightX - rightEdgeX + Math.round(14 * dpr);

    // Left side: status dot + typewriter title · artist (+ cursor while typing)
    const dotR = 2.6 * dpr;
    const dotX = leftX + dotR;
    ctx.fillStyle = toCssRgb(accent, (0.4 + 0.55 * dotFade) * dimAlpha);
    ctx.beginPath();
    ctx.arc(dotX, y, dotR, 0, Math.PI * 2);
    ctx.fill();

    const textX = leftX + dotR * 2 + Math.round(8 * dpr);
    const curReserve = typed.showCursor ? Math.round(8 * dpr) : 0;
    const maxTrackW = Math.max(0, rightX - rightReserve - textX - curReserve);

    ctx.textAlign = 'left';
    const titleShown = truncateText(ctx, typed.titleShown, maxTrackW);
    ctx.fillStyle = `rgba(236, 240, 248, ${0.92 * dimAlpha})`;
    ctx.fillText(titleShown, textX, y);

    let cursorX = textX + ctx.measureText(titleShown).width;
    if (typed.artistShown && titleShown === typed.titleShown) {
      const titleW = ctx.measureText(titleShown).width;
      const artistShown = truncateText(ctx, typed.artistShown, maxTrackW - titleW);
      if (artistShown) {
        ctx.fillStyle = `rgba(176, 184, 206, ${0.56 * dimAlpha})`;
        ctx.fillText(artistShown, textX + titleW, y);
        cursorX += ctx.measureText(artistShown).width;
      }
    }

    if (typed.showCursor && maxTrackW > 0) {
      const curW = Math.max(3, Math.round(5.5 * dpr));
      const curH = Math.max(6, Math.round(fontPx * 0.95));
      ctx.fillStyle = toCssRgb(accent, 0.9 * dimAlpha);
      ctx.fillRect(Math.round(cursorX + 2 * dpr), Math.round(y - curH / 2), curW, curH);
    }

    return true;
  }

  return { canvas, paint };
}
