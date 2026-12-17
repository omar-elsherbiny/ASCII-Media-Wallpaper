import { clearTrackState, getLivePosition, MediaState, PlaybackState } from './state';
import type {
  WallpaperMediaPlaybackEvent,
  WallpaperMediaPropertiesEvent,
  WallpaperMediaStatusEvent,
  WallpaperMediaThumbnailEvent,
  WallpaperMediaTimelineEvent,
} from './wallpaper';

// Grace period before clearing stale cover art on stop, avoiding flicker between tracks.
export const STOP_CLEAR_DELAY_MS = 350;

function mapPlaybackState(rawState: number | undefined): PlaybackState {
  const api = window.wallpaperMediaIntegration;
  if (!api) return 'stopped';
  if (rawState === api.PLAYBACK_PLAYING) return 'playing';
  if (rawState === api.PLAYBACK_PAUSED) return 'paused';
  return 'stopped';
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

// Wallpaper Engine requires synchronous listener registration during initial page load.
export function registerMediaListeners(
  state: MediaState,
  onChange: () => void
): void {
  let clearTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelPendingClear(): void {
    if (clearTimer !== null) {
      clearTimeout(clearTimer);
      clearTimer = null;
    }
  }

  function scheduleClear(): void {
    if (clearTimer !== null) return;
    clearTimer = setTimeout(() => {
      clearTimer = null;
      if (state.playback.state === 'stopped' || state.status.enabled === false) {
        clearTrackState(state);
        onChange();
      }
    }, STOP_CLEAR_DELAY_MS);
  }

  function onStatus(event: WallpaperMediaStatusEvent): void {
    const enabled = Boolean(event?.enabled);
    state.status.enabled = enabled;
    if (!enabled) {
      scheduleClear();
    } else if (state.playback.state !== 'stopped') {
      cancelPendingClear();
    }
    onChange();
  }

  function onProperties(event: WallpaperMediaPropertiesEvent): void {
    if (!event) return;
    state.properties.title = asString(event.title);
    state.properties.artist = asString(event.artist);
    state.properties.subTitle = asString(event.subTitle);
    state.properties.albumTitle = asString(event.albumTitle);
    state.properties.albumArtist = asString(event.albumArtist);
    state.properties.genres = asString(event.genres);
    state.properties.contentType = asString(event.contentType);
    onChange();
  }

  function onPlayback(event: WallpaperMediaPlaybackEvent): void {
    const raw = typeof event?.state === 'number' ? event.state : null;
    const next = mapPlaybackState(raw ?? undefined);
    const now = performance.now();

    // Freeze position on pause and anchor clock on resume so playback never jumps.
    if (
      state.playback.state === 'playing' &&
      next === 'paused' &&
      state.timeline.duration > 0
    ) {
      state.timeline.position = getLivePosition(state, now);
      state.timeline.updatedAt = now;
    } else if (state.playback.state !== 'playing' && next === 'playing') {
      state.timeline.updatedAt = now;
    }

    state.playback.rawState = raw;
    state.playback.state = next;

    if (next === 'stopped') {
      scheduleClear();
    } else {
      cancelPendingClear();
    }
    onChange();
  }

  function onThumbnail(event: WallpaperMediaThumbnailEvent): void {
    if (!event) return;
    // Wallpaper Engine sends "" when a track has no artwork.
    state.thumbnail.src = asString(event.thumbnail);
    state.thumbnail.primaryColor = asString(event.primaryColor);
    state.thumbnail.secondaryColor = asString(event.secondaryColor);
    state.thumbnail.tertiaryColor = asString(event.tertiaryColor);
    state.thumbnail.textColor = asString(event.textColor);
    state.thumbnail.highContrastColor = asString(event.highContrastColor);

    if (state.thumbnail.src) {
      cancelPendingClear();
    } else {
      state.local.naturalWidth = 0;
      state.local.naturalHeight = 0;
      state.local.colorThiefDominant = null;
      state.local.colorThiefPalette = [];
    }
    onChange();
  }

  function onTimeline(event: WallpaperMediaTimelineEvent): void {
    if (!event) return;
    const duration = Number(event.duration);
    const position = Number(event.position);
    state.timeline.duration = Number.isFinite(duration) && duration > 0 ? duration : 0;
    state.timeline.position = Number.isFinite(position) && position >= 0 ? position : 0;
    state.timeline.updatedAt = performance.now();
    onChange();
  }

  window.wallpaperRegisterMediaStatusListener?.(onStatus);
  window.wallpaperRegisterMediaPropertiesListener?.(onProperties);
  window.wallpaperRegisterMediaPlaybackListener?.(onPlayback);
  window.wallpaperRegisterMediaThumbnailListener?.(onThumbnail);
  window.wallpaperRegisterMediaTimelineListener?.(onTimeline);
}
