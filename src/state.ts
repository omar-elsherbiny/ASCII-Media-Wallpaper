import type { RgbTuple } from './color-thief';

export type PlaybackState = 'playing' | 'paused' | 'stopped';

// Grouped by source so it is obvious what comes from Wallpaper Engine vs our own code.
export interface MediaState {
  // wallpaperRegisterMediaStatusListener
  status: {
    enabled: boolean | null;
  };
  // wallpaperRegisterMediaPropertiesListener
  properties: {
    title: string;
    artist: string;
    subTitle: string;
    albumTitle: string;
    albumArtist: string;
    genres: string;
    contentType: string;
  };
  // wallpaperRegisterMediaPlaybackListener
  playback: {
    rawState: number | null;
    state: PlaybackState;
  };
  // wallpaperRegisterMediaThumbnailListener (WE extracts all 5 colors itself)
  thumbnail: {
    src: string;
    primaryColor: string;
    secondaryColor: string;
    tertiaryColor: string;
    textColor: string;
    highContrastColor: string;
  };
  // wallpaperRegisterMediaTimelineListener (+ local updatedAt clock & anti-wander tracking)
  timeline: {
    position: number;
    duration: number;
    updatedAt: number;
    stalled: boolean;
    audioStalled: boolean;
    frozenPosition: number;
    lastAudioAt: number;
    audioConnected: boolean;
  };
  // Computed locally in our own browser code (not sent by Wallpaper Engine)
  local: {
    naturalWidth: number;
    naturalHeight: number;
    colorThiefDominant: string | null;
    colorThiefPalette: string[];
  };
  // Rolling log of raw Wallpaper Engine API callbacks for debugging SMTC order/latency.
  debugEvents: string[];
}

// Local fallback glow colors used only when Wallpaper Engine sends no color.
export const FALLBACK_GLOW_COLORS = {
  primary: '#3a4a6b',
  secondary: '#1f2433',
} as const;

const COLOR_HEX_RE = /^#[0-9a-fA-F]{3,8}$/;

export function createInitialState(): MediaState {
  return {
    status: { enabled: null },
    properties: {
      title: '',
      artist: '',
      subTitle: '',
      albumTitle: '',
      albumArtist: '',
      genres: '',
      contentType: '',
    },
    playback: {
      rawState: null,
      state: 'stopped',
    },
    thumbnail: {
      src: '',
      primaryColor: '',
      secondaryColor: '',
      tertiaryColor: '',
      textColor: '',
      highContrastColor: '',
    },
    timeline: {
      position: 0,
      duration: 0,
      updatedAt: 0,
      stalled: false,
      audioStalled: false,
      frozenPosition: 0,
      lastAudioAt: 0,
      audioConnected: false,
    },
    local: {
      naturalWidth: 0,
      naturalHeight: 0,
      colorThiefDominant: null,
      colorThiefPalette: [],
    },
    debugEvents: [],
  };
}

export function resetTimeline(state: MediaState): void {
  state.timeline.position = 0;
  state.timeline.duration = 0;
  state.timeline.updatedAt = 0;
  state.timeline.stalled = false;
  state.timeline.audioStalled = false;
  state.timeline.frozenPosition = 0;
}

/** Wipe track-specific fields when playback ends so stale covers never linger. */
export function clearTrackState(state: MediaState): void {
  state.properties.title = '';
  state.properties.artist = '';
  state.properties.subTitle = '';
  state.properties.albumTitle = '';
  state.properties.albumArtist = '';
  state.properties.genres = '';
  state.properties.contentType = '';

  state.thumbnail.src = '';
  state.thumbnail.primaryColor = '';
  state.thumbnail.secondaryColor = '';
  state.thumbnail.tertiaryColor = '';
  state.thumbnail.textColor = '';
  state.thumbnail.highContrastColor = '';

  resetTimeline(state);

  state.local.naturalWidth = 0;
  state.local.naturalHeight = 0;
  state.local.colorThiefDominant = null;
  state.local.colorThiefPalette = [];
}

export function safeColor(value: string | undefined, fallback: string): string {
  return typeof value === 'string' && COLOR_HEX_RE.test(value.trim())
    ? value.trim()
    : fallback;
}

export function rgbToHex([r, g, b]: RgbTuple): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const AUDIO_STALL_MS = 1500;

/**
 * Freeze clock extrapolation after 1.5 s of continuous audio silence while playing,
 * and re-anchor cleanly when audio resumes so buffering never causes clock wander.
 */
export function syncTimelineAudio(
  state: MediaState,
  hasAudio: boolean,
  now: number
): boolean {
  const tl = state.timeline;
  tl.audioConnected = true;

  if (hasAudio) {
    const wasStalled = tl.audioStalled;
    if (wasStalled) {
      tl.position = Math.min(tl.duration, Math.max(0, tl.frozenPosition));
      tl.updatedAt = now;
      tl.audioStalled = false;
    }
    tl.lastAudioAt = now;
    return wasStalled;
  }

  if (state.playback.state !== 'playing' || tl.duration <= 0 || tl.stalled) {
    return false;
  }
  if (!tl.audioStalled && tl.lastAudioAt > 0 && now - tl.lastAudioAt > AUDIO_STALL_MS) {
    const elapsedBeforeSilence = Math.max(0, (tl.lastAudioAt - tl.updatedAt) / 1000);
    tl.frozenPosition = Math.min(tl.duration, Math.max(0, tl.position + elapsedBeforeSilence));
    tl.audioStalled = true;
    return true;
  }
  return false;
}

export function getLivePosition(state: MediaState, now: number): number {
  const {
    position,
    duration,
    updatedAt,
    stalled,
    audioStalled,
    frozenPosition,
    audioConnected,
  } = state.timeline;
  if (duration <= 0) return 0;
  if (state.playback.state !== 'playing' || stalled) {
    return Math.min(duration, Math.max(0, position));
  }
  if (audioConnected && audioStalled) {
    return Math.min(duration, Math.max(0, frozenPosition));
  }
  const elapsed = Math.max(0, (now - updatedAt) / 1000);
  return Math.min(duration, Math.max(0, position + elapsed));
}
