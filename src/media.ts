import {
  DEFAULT_COLORS,
  getLivePosition,
  MediaState,
  PlaybackState,
  safeColor,
} from './state';
import type {
  WallpaperMediaPlaybackEvent,
  WallpaperMediaPropertiesEvent,
  WallpaperMediaStatusEvent,
  WallpaperMediaThumbnailEvent,
  WallpaperMediaTimelineEvent,
} from './wallpaper';

function mapPlaybackState(rawState: number | undefined): PlaybackState {
  const api = window.wallpaperMediaIntegration;
  if (!api) return 'stopped';
  if (rawState === api.PLAYBACK_PLAYING) return 'playing';
  if (rawState === api.PLAYBACK_PAUSED) return 'paused';
  return 'stopped';
}

// Wallpaper Engine requires synchronous listener registration during initial page load.
export function registerMediaListeners(
  state: MediaState,
  onChange: () => void
): void {
  function onStatus(event: WallpaperMediaStatusEvent): void {
    state.enabled = Boolean(event?.enabled);
    onChange();
  }

  function onProperties(event: WallpaperMediaPropertiesEvent): void {
    if (!event) return;
    state.title = event.title || '';
    state.artist = event.artist || event.albumArtist || '';
    state.album = event.albumTitle || event.subTitle || '';
    state.contentType = event.contentType || '';
    onChange();
  }

  function onPlayback(event: WallpaperMediaPlaybackEvent): void {
    const next = mapPlaybackState(event?.state);
    const now = performance.now();
    // Freeze position on pause and anchor clock on resume so playback never jumps.
    if (state.playback === 'playing' && next === 'paused' && state.duration > 0) {
      state.position = getLivePosition(state, now);
      state.timelineUpdatedAt = now;
    } else if (state.playback !== 'playing' && next === 'playing') {
      state.timelineUpdatedAt = now;
    }
    state.playback = next;
    onChange();
  }

  function onThumbnail(event: WallpaperMediaThumbnailEvent): void {
    if (!event) return;
    // Wallpaper Engine sends "" when a track has no artwork.
    state.thumbnail = typeof event.thumbnail === 'string' ? event.thumbnail : '';
    state.primaryColor = safeColor(event.primaryColor, DEFAULT_COLORS.primary);
    state.secondaryColor = safeColor(event.secondaryColor, DEFAULT_COLORS.secondary);
    onChange();
  }

  function onTimeline(event: WallpaperMediaTimelineEvent): void {
    if (!event) return;
    const duration = Number(event.duration);
    const position = Number(event.position);
    state.duration = Number.isFinite(duration) && duration > 0 ? duration : 0;
    state.position = Number.isFinite(position) && position >= 0 ? position : 0;
    state.timelineUpdatedAt = performance.now();
    onChange();
  }

  window.wallpaperRegisterMediaStatusListener?.(onStatus);
  window.wallpaperRegisterMediaPropertiesListener?.(onProperties);
  window.wallpaperRegisterMediaPlaybackListener?.(onPlayback);
  window.wallpaperRegisterMediaThumbnailListener?.(onThumbnail);
  window.wallpaperRegisterMediaTimelineListener?.(onTimeline);
}
