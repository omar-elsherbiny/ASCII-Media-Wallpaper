import { DEFAULT_ASCII_SETTINGS } from './ascii/config';
import { createAsciiRenderer } from './ascii/renderer';
import { bindAsciiControls } from './controls';
import { requireEl } from './dom';
import {
  formatTime,
  getLivePosition,
  MediaState,
  rgbToHex,
  safeColor,
  syncTimelineAudio,
} from './state';

const HUD_TICK_MIN_MS = 240; // ~4 Hz for smooth in-universe t XX.XX% without excess repaints

function displayValue(value: string | number | boolean | null): string {
  if (value === null || value === '') return '—';
  return String(value);
}

export interface UI {
  render(state: MediaState): void;
  onAudio(bins: ArrayLike<number>): void;
}

export function createUI(): UI {
  const stage = requireEl<HTMLElement>('#stage');
  const coverWrap = requireEl<HTMLElement>('.cover-wrap');
  const cover = requireEl<HTMLImageElement>('#cover');
  const coverRes = requireEl<HTMLElement>('#cover-res');
  const paletteStrip = requireEl<HTMLElement>('#colorthief-palette');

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
    audio: requireEl<HTMLElement>('#dbg-audio'),
    localRes: requireEl<HTMLElement>('#dbg-local-res'),
    localDominant: requireEl<HTMLElement>('#dbg-local-dominant'),
    events: requireEl<HTMLElement>('#dbg-events'),
  };

  const gridReadout = requireEl<HTMLElement>('#ctl-grid');
  const exposureReadout = requireEl<HTMLElement>('#ctl-exposure-val');
  const ascii = createAsciiRenderer(requireEl<HTMLElement>('#crt-mount'), {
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
    onAudioChange: (audio) => {
      debug.audio.textContent = audio.active
        ? `B:${audio.bass.toFixed(2)} M:${audio.mid.toFixed(2)} T:${audio.treble.toFixed(2)} K:${audio.beat.toFixed(2)}`
        : 'silent';
    },
  });
  bindAsciiControls(ascii, stage, DEFAULT_ASCII_SETTINGS);
  window.addEventListener('resize', () => ascii.resize());

  const colorThief = typeof ColorThief === 'function' ? new ColorThief() : null;
  let activeState: MediaState | null = null;
  let rafId: number | null = null;
  let lastRenderedSrc = '';
  let lastHudSyncMs = 0;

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

    ascii.setPalette(
      state.local.colorThiefDominant,
      state.local.colorThiefPalette,
      [
        state.thumbnail.primaryColor,
        state.thumbnail.secondaryColor,
        state.thumbnail.tertiaryColor,
      ].filter(Boolean)
    );
    ascii.setImage(cover);
    render(state);
  }

  cover.addEventListener('load', () => {
    // Ignore late decode if the track was already cleared while decoding.
    if (activeState && activeState.thumbnail.src) {
      extractFromLoadedCover(activeState);
    }
  });

  function pushTimeline(state: MediaState, now: number): void {
    const { position, duration } = state.timeline;
    let progressPct = 't --.--%';
    let clockText = '--:-- / --:--';
    let progressRatio = 0;

    if (duration > 0) {
      const pos = getLivePosition(state, now);
      progressRatio = Math.min(1, Math.max(0, pos / duration));
      const pct = progressRatio * 100;
      progressPct = `t ${pct.toFixed(2)}%`;
      clockText = `${formatTime(pos)} / ${formatTime(duration)}`;
      debug.timeline.textContent = `${pos.toFixed(1)}s / ${duration.toFixed(1)}s (raw=${position.toFixed(1)}s)`;
    } else {
      debug.timeline.textContent = `pos=${position}s / dur=${duration}s`;
    }

    const enabled = state.status.enabled !== false;
    ascii.setHud({
      hasImage: Boolean(state.thumbnail.src),
      playing: enabled && state.playback.state === 'playing',
      paused: enabled && state.playback.state === 'paused',
      title: state.properties.title,
      artist: state.properties.artist || state.properties.albumArtist,
      albumTitle: state.properties.albumTitle,
      progressPct,
      clockText,
      progressRatio,
    });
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
      pushTimeline(state, performance.now());
      return;
    }

    if (rafId !== null) return;

    const tick = (): void => {
      const now = performance.now();
      if (activeState && now - lastHudSyncMs >= HUD_TICK_MIN_MS) {
        lastHudSyncMs = now;
        pushTimeline(activeState, now);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function render(state: MediaState): void {
    activeState = state;

    const enabled = state.status.enabled !== false;
    stage.dataset.enabled = String(enabled);
    stage.dataset.state = state.playback.state;
    ascii.setPlaybackState(
      enabled && state.playback.state === 'playing',
      enabled && state.playback.state === 'paused'
    );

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
    debug.events.textContent = state.debugEvents.join('\n') || '—';

    renderPaletteStrip(state);

    const now = performance.now();
    lastHudSyncMs = now;
    pushTimeline(state, now);
    syncTimelineLoop(state);
  }

  return {
    render,
    onAudio: (bins) => {
      if (activeState) {
        let hasSignal = false;
        for (let i = 0; i < bins.length && i < 128; i++) {
          if (Number(bins[i]) > 0.005) {
            hasSignal = true;
            break;
          }
        }
        const now = performance.now();
        if (syncTimelineAudio(activeState, hasSignal, now)) {
          pushTimeline(activeState, now);
        }
      }
      ascii.setAudioSamples(bins);
    },
  };
}
