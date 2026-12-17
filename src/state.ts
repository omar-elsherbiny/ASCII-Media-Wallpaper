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
  // wallpaperRegisterMediaTimelineListener (+ local updatedAt clock for smooth ticks)
  timeline: {
    position: number;
    duration: number;
    updatedAt: number;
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

  state.timeline.position = 0;
  state.timeline.duration = 0;
  state.timeline.updatedAt = 0;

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

export function getLivePosition(state: MediaState, now: number): number {
  const { position, duration, updatedAt } = state.timeline;
  if (duration <= 0) return 0;
  if (state.playback.state !== 'playing') {
    return Math.min(duration, Math.max(0, position));
  }
  const elapsed = Math.max(0, (now - updatedAt) / 1000);
  return Math.min(duration, Math.max(0, position + elapsed));
}
