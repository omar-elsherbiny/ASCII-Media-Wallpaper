import { createAsciiRenderer } from './ascii/renderer';
import { bindAsciiControls } from './controls';
import { requireEl } from './dom';
import {
  formatTime,
  getLivePosition,
  MediaState,
  rgbToHex,
  syncTimelineAudio,
} from './state';

const HUD_TICK_MIN_MS = 240; // ~4 Hz for smooth in-universe t XX.XX% without excess repaints

export interface UI {
  render(state: MediaState): void;
  onAudio(bins: ArrayLike<number>): void;
}

export function createUI(): UI {
  const stage = requireEl<HTMLElement>('#stage');
  const ascii = createAsciiRenderer(requireEl<HTMLElement>('#crt-mount'));
  bindAsciiControls(ascii);
  window.addEventListener('resize', () => ascii.resize());

  const cover = new Image();
  const colorThief = typeof ColorThief === 'function' ? new ColorThief() : null;
  let activeState: MediaState | null = null;
  let rafId: number | null = null;
  let lastRenderedSrc = '';
  let lastHudSyncMs = 0;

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
  }

  cover.addEventListener('load', () => {
    // Ignore late decode if the track was already cleared while decoding.
    if (activeState && activeState.thumbnail.src) {
      extractFromLoadedCover(activeState);
    }
  });

  function pushTimeline(state: MediaState, now: number): void {
    const { duration } = state.timeline;
    let progressPct = 't --.--%';
    let clockText = '--:-- / --:--';
    let progressRatio = 0;

    if (duration > 0) {
      const pos = getLivePosition(state, now);
      progressRatio = Math.min(1, Math.max(0, pos / duration));
      progressPct = `t ${(progressRatio * 100).toFixed(2)}%`;
      clockText = `${formatTime(pos)} / ${formatTime(duration)}`;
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
    if (state.thumbnail.src !== lastRenderedSrc) {
      lastRenderedSrc = state.thumbnail.src;
      if (hasCover) {
        cover.src = state.thumbnail.src;
        if (cover.complete && cover.naturalWidth > 0) {
          extractFromLoadedCover(state);
        }
      } else {
        cover.src = '';
        ascii.clear();
      }
    }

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
          if (Number(bins[i]) > 0.0008) {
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
