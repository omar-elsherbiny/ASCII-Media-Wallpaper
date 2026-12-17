import { clearTrackState, MediaState, PlaybackState } from './state';
import type {
  WallpaperMediaPlaybackEvent,
  WallpaperMediaPropertiesEvent,
  WallpaperMediaStatusEvent,
  WallpaperMediaThumbnailEvent,
  WallpaperMediaTimelineEvent,
} from './wallpaper';

const MAX_DEBUG_EVENTS = 6;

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

function pushDebugEvent(state: MediaState, line: string): void {
  const d = new Date();
  const stamp = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}.${Math.floor(d.getMilliseconds() / 100)}`;
  state.debugEvents.unshift(`${stamp} ${line}`);
  if (state.debugEvents.length > MAX_DEBUG_EVENTS) {
    state.debugEvents.length = MAX_DEBUG_EVENTS;
  }
}

// Wallpaper Engine requires synchronous listener registration during initial page load.
export function registerMediaListeners(
  state: MediaState,
  onChange: () => void
): void {
  function onStatus(event: WallpaperMediaStatusEvent): void {
    const enabled = Boolean(event?.enabled);
    state.status.enabled = enabled;
    pushDebugEvent(state, `status=${enabled}`);
    if (!enabled) clearTrackState(state);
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
    pushDebugEvent(state, `props="${state.properties.title || '—'}"`);
    onChange();
  }

  function onPlayback(event: WallpaperMediaPlaybackEvent): void {
    const raw = typeof event?.state === 'number' ? event.state : null;
    const next = mapPlaybackState(raw ?? undefined);
    const prev = state.playback.state;

    // Never overwrite raw timeline.position on pause so multi-pause drift cannot accumulate.
    // On resume, re-anchor the clock to start counting smoothly from the true OS position.
    if (prev !== 'playing' && next === 'playing') {
      state.timeline.updatedAt = performance.now();
    }

    state.playback.rawState = raw;
    state.playback.state = next;
    pushDebugEvent(state, `play=${next}(${raw ?? 'null'})`);

    if (next === 'stopped') clearTrackState(state);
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
    pushDebugEvent(
      state,
      state.thumbnail.src ? `thumb=${state.thumbnail.src.length}c` : 'thumb=empty'
    );

    if (!state.thumbnail.src) {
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
    pushDebugEvent(
      state,
      `time=${state.timeline.position.toFixed(1)}/${state.timeline.duration.toFixed(1)}`
    );
    onChange();
  }

  window.wallpaperRegisterMediaStatusListener?.(onStatus);
  window.wallpaperRegisterMediaPropertiesListener?.(onProperties);
  window.wallpaperRegisterMediaPlaybackListener?.(onPlayback);
  window.wallpaperRegisterMediaThumbnailListener?.(onThumbnail);
  window.wallpaperRegisterMediaTimelineListener?.(onTimeline);
}
