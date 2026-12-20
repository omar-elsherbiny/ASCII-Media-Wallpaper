import { clearTrackState, MediaState, PlaybackState, resetTimeline } from './state';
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
    const prevTitle = state.properties.title;
    const nextTitle = asString(event.title);
    if (prevTitle && nextTitle !== prevTitle) {
      resetTimeline(state);
    }
    state.properties.title = nextTitle;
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
    const now = performance.now();

    // Never overwrite raw timeline.position on normal pause so multi-pause drift cannot accumulate.
    // On resume, re-anchor the clock and give a fresh 1.5s grace window before audio-silence freeze.
    if (prev !== 'playing' && next === 'playing') {
      state.timeline.updatedAt = now;
      state.timeline.lastAudioAt = now;
      state.timeline.stalled = false;
      state.timeline.audioStalled = false;
    } else if (prev === 'playing' && next !== 'playing') {
      if (state.timeline.audioStalled) {
        state.timeline.position = state.timeline.frozenPosition;
      }
      state.timeline.audioStalled = false;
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
    const now = performance.now();
    const prevPos = state.timeline.position;
    const prevDur = state.timeline.duration;
    const prevAt = state.timeline.updatedAt;

    const duration = Number(event.duration);
    const position = Number(event.position);
    const nextDur = Number.isFinite(duration) && duration > 0 ? duration : 0;
    const nextPos = Number.isFinite(position) && position >= 0 ? position : 0;

    const repeatedSame =
      state.playback.state === 'playing' &&
      prevDur > 0 &&
      nextDur === prevDur &&
      Math.abs(nextPos - prevPos) < 0.05 &&
      prevAt > 0 &&
      now - prevAt > 250;

    state.timeline.duration = nextDur;
    state.timeline.position = nextPos;
    state.timeline.updatedAt = now;
    state.timeline.stalled = repeatedSame;
    state.timeline.audioStalled = false;
    state.timeline.frozenPosition = nextPos;
    state.timeline.lastAudioAt = now;
    pushDebugEvent(
      state,
      `time=${state.timeline.position.toFixed(1)}/${state.timeline.duration.toFixed(1)}${repeatedSame ? ' [stall]' : ''}`
    );
    onChange();
  }

  window.wallpaperRegisterMediaStatusListener?.(onStatus);
  window.wallpaperRegisterMediaPropertiesListener?.(onProperties);
  window.wallpaperRegisterMediaPlaybackListener?.(onPlayback);
  window.wallpaperRegisterMediaThumbnailListener?.(onThumbnail);
  window.wallpaperRegisterMediaTimelineListener?.(onTimeline);
}
