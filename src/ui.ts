import { formatTime, getLivePosition, MediaState } from './state';

function requireEl<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Missing DOM element: ${selector}`);
  return el;
}

export interface UI {
  render(state: MediaState): void;
}

export function createUI(): UI {
  const root = document.documentElement;
  const stage = requireEl<HTMLElement>('#stage');
  const playbackState = requireEl<HTMLElement>('#playback-state');
  const progressPct = requireEl<HTMLElement>('#progress-pct');
  const coverWrap = requireEl<HTMLElement>('.cover-wrap');
  const cover = requireEl<HTMLImageElement>('#cover');
  const title = requireEl<HTMLElement>('#track-title');
  const artist = requireEl<HTMLElement>('#track-artist');
  const album = requireEl<HTMLElement>('#track-album');
  const clock = requireEl<HTMLElement>('#timeline-clock');
  const contentType = requireEl<HTMLElement>('#content-type');

  let rafId: number | null = null;
  let lastRenderedSrc = '';

  function renderTimeline(state: MediaState, now: number): void {
    if (state.duration <= 0) {
      progressPct.textContent = 't --.--%';
      clock.textContent = '--:-- / --:--';
      return;
    }

    const pos = getLivePosition(state, now);
    const pct = (pos / state.duration) * 100;
    progressPct.textContent = `t ${pct.toFixed(2)}%`;
    clock.textContent = `${formatTime(pos)} / ${formatTime(state.duration)}`;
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
      state.enabled && state.playback === 'playing' && state.duration > 0;

    if (!shouldTick) {
      stopTimelineLoop();
      renderTimeline(state, performance.now());
      return;
    }

    if (rafId !== null) return;

    const tick = (now: number): void => {
      renderTimeline(state, now);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function render(state: MediaState): void {
    stage.dataset.enabled = String(state.enabled);
    stage.dataset.state = state.playback;

    playbackState.textContent = state.playback;
    title.textContent = state.title || '—';
    artist.textContent = state.artist || '—';
    album.textContent =
      state.album && state.album !== state.title ? state.album : '';
    contentType.textContent = state.contentType || '';

    root.style.setProperty('--primary-color', state.primaryColor);
    root.style.setProperty('--secondary-color', state.secondaryColor);

    const hasCover = Boolean(state.thumbnail);
    coverWrap.dataset.hasCover = String(hasCover);
    if (state.thumbnail !== lastRenderedSrc) {
      lastRenderedSrc = state.thumbnail;
      if (hasCover) {
        cover.src = state.thumbnail;
      } else {
        cover.removeAttribute('src');
      }
    }

    syncTimelineLoop(state);
  }

  return { render };
}
