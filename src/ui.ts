import { DEFAULT_ASCII_SETTINGS } from './ascii/config';
import { createAsciiRenderer } from './ascii/renderer';
import { bindAsciiControls } from './controls';
import { requireEl } from './dom';
import {
  FALLBACK_GLOW_COLORS,
  formatTime,
  getLivePosition,
  MediaState,
  rgbToHex,
  safeColor,
} from './state';

// Share of the window the ASCII art may fill (width and height).
const VIEWPORT_FILL = 0.86;
// With the debug dock open, keep this much free on each side so the art stays centered.
const DOCK_RESERVED_PX = 392;
// Height of the one-line caption under the art.
const CAPTION_RESERVED_PX = 28;

function displayValue(value: string | number | boolean | null): string {
  if (value === null || value === '') return '—';
  return String(value);
}

export interface UI {
  render(state: MediaState): void;
}

export function createUI(): UI {
  const root = document.documentElement;
  const stage = requireEl<HTMLElement>('#stage');
  const progressPct = requireEl<HTMLElement>('#progress-pct');
  const coverWrap = requireEl<HTMLElement>('.cover-wrap');
  const cover = requireEl<HTMLImageElement>('#cover');
  const coverRes = requireEl<HTMLElement>('#cover-res');
  const paletteStrip = requireEl<HTMLElement>('#colorthief-palette');
  const title = requireEl<HTMLElement>('#track-title');
  const artist = requireEl<HTMLElement>('#track-artist');
  const clock = requireEl<HTMLElement>('#timeline-clock');

  const debug = {
    enabled: requireEl<HTMLElement>('#dbg-enabled'),
    title: requireEl<HTMLElement>('#dbg-title'),
    artist: requireEl<HTMLElement>('#dbg-artist'),
    subTitle: requireEl<HTMLElement>('#dbg-subtitle'),
    albumTitle: requireEl<HTMLElement>('#dbg-album-title'),
    albumArtist: requireEl<HTMLElement>('#dbg-album-artist'),
    genres: requireEl<HTMLElement>('#dbg-genres'),
    contentType: requireEl<HTMLElement>('#dbg-content-type'),
    playback: requireEl<HTMLElement>('#dbg-playback'),
    thumbInfo: requireEl<HTMLElement>('#dbg-thumb-info'),
    primaryColor: requireEl<HTMLElement>('#dbg-primary'),
    secondaryColor: requireEl<HTMLElement>('#dbg-secondary'),
    tertiaryColor: requireEl<HTMLElement>('#dbg-tertiary'),
    textColor: requireEl<HTMLElement>('#dbg-text'),
    highContrastColor: requireEl<HTMLElement>('#dbg-high-contrast'),
    timeline: requireEl<HTMLElement>('#dbg-timeline'),
    localRes: requireEl<HTMLElement>('#dbg-local-res'),
    localDominant: requireEl<HTMLElement>('#dbg-local-dominant'),
  };

  const gridReadout = requireEl<HTMLElement>('#ctl-grid');
  const exposureReadout = requireEl<HTMLElement>('#ctl-exposure-val');
  const ascii = createAsciiRenderer(requireEl<HTMLElement>('#ascii-mount'), {
    getMaxBox: () => {
      const debugOn = stage.dataset.debug === 'true';
      const captionPx = stage.dataset.caption === 'false' ? 0 : CAPTION_RESERVED_PX;
      const width = debugOn
        ? window.innerWidth - 2 * DOCK_RESERVED_PX
        : window.innerWidth * VIEWPORT_FILL;
      return {
        width: Math.max(320, width),
        height: Math.max(240, window.innerHeight * VIEWPORT_FILL - captionPx),
      };
    },
    onGridChange: (grid) => {
      gridReadout.textContent = grid
        ? `${grid.cols}×${grid.rows} (${(grid.cols * grid.rows).toLocaleString()})`
        : '—';
    },
    onExposureChange: (exposure) => {
      exposureReadout.textContent = exposure
        ? `${exposure.low.toFixed(2)} – ${exposure.high.toFixed(2)}`
        : '—';
    },
  });
  bindAsciiControls(ascii, stage, DEFAULT_ASCII_SETTINGS);
  window.addEventListener('resize', () => ascii.resize());

  const colorThief = typeof ColorThief === 'function' ? new ColorThief() : null;
  let activeState: MediaState | null = null;
  let rafId: number | null = null;
  let lastRenderedSrc = '';

  function setColorRow(el: HTMLElement, hex: string): void {
    const valid = safeColor(hex, '');
    el.textContent = displayValue(hex);
    el.style.setProperty('--swatch', valid || 'transparent');
    el.dataset.hasColor = String(Boolean(valid));
  }

  function renderPaletteStrip(state: MediaState): void {
    const { colorThiefDominant, colorThiefPalette } = state.local;
    paletteStrip.replaceChildren();

    const entries: Array<{ hex: string; tag: string }> = [];
    if (colorThiefDominant) {
      entries.push({ hex: colorThiefDominant, tag: 'dom' });
    }
    colorThiefPalette.forEach((hex, idx) => {
      entries.push({ hex, tag: String(idx + 1) });
    });

    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'palette-empty';
      empty.textContent = 'no palette';
      paletteStrip.appendChild(empty);
      return;
    }

    for (const entry of entries) {
      const item = document.createElement('div');
      item.className = 'swatch-row';

      const chip = document.createElement('span');
      chip.className = 'swatch-chip';
      chip.style.backgroundColor = entry.hex;

      const label = document.createElement('span');
      label.className = 'swatch-label';
      label.textContent = `${entry.tag} ${entry.hex}`;

      item.append(chip, label);
      paletteStrip.appendChild(item);
    }
  }

  // ColorThief only feeds the debug dock now. The ASCII shader reads the cover directly.
  function extractFromLoadedCover(state: MediaState): void {
    if (!cover.complete || cover.naturalWidth === 0) return;

    state.local.naturalWidth = cover.naturalWidth;
    state.local.naturalHeight = cover.naturalHeight;

    if (colorThief) {
      try {
        const dominant = colorThief.getColor(cover);
        const palette = colorThief.getPalette(cover, 8);
        state.local.colorThiefDominant = dominant ? rgbToHex(dominant) : null;
        state.local.colorThiefPalette = Array.isArray(palette)
          ? palette.map(rgbToHex)
          : [];
      } catch {
        state.local.colorThiefDominant = null;
        state.local.colorThiefPalette = [];
      }
    }

    ascii.setImage(cover);
    render(state);
  }

  cover.addEventListener('load', () => {
    if (activeState) extractFromLoadedCover(activeState);
  });

  function renderTimeline(state: MediaState, now: number): void {
    const { position, duration } = state.timeline;
    if (duration <= 0) {
      progressPct.textContent = 't --.--%';
      clock.textContent = '--:-- / --:--';
      debug.timeline.textContent = `pos=${position}s / dur=${duration}s`;
      return;
    }

    const pos = getLivePosition(state, now);
    const pct = (pos / duration) * 100;
    progressPct.textContent = `t ${pct.toFixed(2)}%`;
    clock.textContent = `${formatTime(pos)} / ${formatTime(duration)}`;
    debug.timeline.textContent = `${pos.toFixed(1)}s / ${duration.toFixed(1)}s (raw=${position.toFixed(1)}s)`;
  }

  function stopTimelineLoop(): void {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  // Only run requestAnimationFrame while actively playing with a valid duration.
  function syncTimelineLoop(state: MediaState): void {
    const shouldTick =
      state.status.enabled !== false &&
      state.playback.state === 'playing' &&
      state.timeline.duration > 0;

    if (!shouldTick) {
      stopTimelineLoop();
      renderTimeline(state, performance.now());
      return;
    }

    if (rafId !== null) return;

    const tick = (now: number): void => {
      if (activeState) renderTimeline(activeState, now);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function render(state: MediaState): void {
    activeState = state;

    stage.dataset.enabled = String(state.status.enabled !== false);
    stage.dataset.state = state.playback.state;
    ascii.setPlaying(
      state.status.enabled !== false && state.playback.state === 'playing'
    );

    title.textContent = state.properties.title || '—';
    artist.textContent =
      state.properties.artist || state.properties.albumArtist || '—';

    const glowPrimary = safeColor(
      state.thumbnail.primaryColor,
      FALLBACK_GLOW_COLORS.primary
    );
    const glowSecondary = safeColor(
      state.thumbnail.secondaryColor,
      FALLBACK_GLOW_COLORS.secondary
    );
    root.style.setProperty('--primary-color', glowPrimary);
    root.style.setProperty('--secondary-color', glowSecondary);

    const hasCover = Boolean(state.thumbnail.src);
    coverWrap.dataset.hasCover = String(hasCover);
    if (state.thumbnail.src !== lastRenderedSrc) {
      lastRenderedSrc = state.thumbnail.src;
      if (hasCover) {
        cover.src = state.thumbnail.src;
        if (cover.complete && cover.naturalWidth > 0) {
          extractFromLoadedCover(state);
          return;
        }
      } else {
        cover.removeAttribute('src');
        ascii.clear();
      }
    }

    const resText =
      state.local.naturalWidth > 0
        ? `${state.local.naturalWidth}×${state.local.naturalHeight}`
        : '—';
    coverRes.textContent = resText;

    // Live API inspector values
    debug.enabled.textContent = displayValue(state.status.enabled);
    debug.title.textContent = displayValue(state.properties.title);
    debug.artist.textContent = displayValue(state.properties.artist);
    debug.subTitle.textContent = displayValue(state.properties.subTitle);
    debug.albumTitle.textContent = displayValue(state.properties.albumTitle);
    debug.albumArtist.textContent = displayValue(state.properties.albumArtist);
    debug.genres.textContent = displayValue(state.properties.genres);
    debug.contentType.textContent = displayValue(state.properties.contentType);
    debug.playback.textContent = `${state.playback.state} (raw=${displayValue(state.playback.rawState)})`;
    debug.thumbInfo.textContent = hasCover
      ? `base64 (${state.thumbnail.src.length.toLocaleString()} chars)`
      : 'empty';

    setColorRow(debug.primaryColor, state.thumbnail.primaryColor);
    setColorRow(debug.secondaryColor, state.thumbnail.secondaryColor);
    setColorRow(debug.tertiaryColor, state.thumbnail.tertiaryColor);
    setColorRow(debug.textColor, state.thumbnail.textColor);
    setColorRow(debug.highContrastColor, state.thumbnail.highContrastColor);

    debug.localRes.textContent = resText;
    setColorRow(debug.localDominant, state.local.colorThiefDominant ?? '');

    renderPaletteStrip(state);
    syncTimelineLoop(state);
  }

  return { render };
}
