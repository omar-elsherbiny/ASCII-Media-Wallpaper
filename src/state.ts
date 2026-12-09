export type PlaybackState = 'playing' | 'paused' | 'stopped';

export interface MediaState {
  enabled: boolean;
  playback: PlaybackState;
  title: string;
  artist: string;
  album: string;
  contentType: string;
  thumbnail: string;
  primaryColor: string;
  secondaryColor: string;
  position: number;
  duration: number;
  timelineUpdatedAt: number;
}

export const DEFAULT_COLORS = {
  primary: '#3a4a6b',
  secondary: '#1f2433',
} as const;

const COLOR_HEX_RE = /^#[0-9a-fA-F]{3,8}$/;

export function createInitialState(): MediaState {
  return {
    enabled: true,
    playback: 'stopped',
    title: '',
    artist: '',
    album: '',
    contentType: '',
    thumbnail: '',
    primaryColor: DEFAULT_COLORS.primary,
    secondaryColor: DEFAULT_COLORS.secondary,
    position: 0,
    duration: 0,
    timelineUpdatedAt: 0,
  };
}

export function safeColor(value: string | undefined, fallback: string): string {
  return typeof value === 'string' && COLOR_HEX_RE.test(value.trim())
    ? value.trim()
    : fallback;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getLivePosition(state: MediaState, now: number): number {
  if (state.duration <= 0) return 0;
  if (state.playback !== 'playing') {
    return Math.min(state.duration, Math.max(0, state.position));
  }
  const elapsed = Math.max(0, (now - state.timelineUpdatedAt) / 1000);
  return Math.min(state.duration, Math.max(0, state.position + elapsed));
}
