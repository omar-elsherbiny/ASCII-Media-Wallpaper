// Wallpaper Engine Web Media Integration API types.

export interface WallpaperMediaStatusEvent {
  enabled: boolean;
}

export interface WallpaperMediaPropertiesEvent {
  title: string;
  artist: string;
  subTitle: string;
  albumTitle: string;
  albumArtist: string;
  genres: string;
  contentType: string;
}

export interface WallpaperMediaPlaybackEvent {
  state: number;
}

export interface WallpaperMediaThumbnailEvent {
  thumbnail: string;
  primaryColor: string;
  secondaryColor: string;
  tertiaryColor: string;
  textColor: string;
  highContrastColor: string;
}

export interface WallpaperMediaTimelineEvent {
  position: number;
  duration: number;
}

declare global {
  interface Window {
    wallpaperMediaIntegration?: {
      PLAYBACK_STOPPED: number;
      PLAYBACK_PLAYING: number;
      PLAYBACK_PAUSED: number;
    };
    wallpaperRegisterMediaStatusListener?: (
      cb: (event: WallpaperMediaStatusEvent) => void
    ) => void;
    wallpaperRegisterMediaPropertiesListener?: (
      cb: (event: WallpaperMediaPropertiesEvent) => void
    ) => void;
    wallpaperRegisterMediaPlaybackListener?: (
      cb: (event: WallpaperMediaPlaybackEvent) => void
    ) => void;
    wallpaperRegisterMediaThumbnailListener?: (
      cb: (event: WallpaperMediaThumbnailEvent) => void
    ) => void;
    wallpaperRegisterMediaTimelineListener?: (
      cb: (event: WallpaperMediaTimelineEvent) => void
    ) => void;
    wallpaperRegisterAudioListener?: (
      cb: (audioArray: number[]) => void
    ) => void;
    wallpaperPropertyListener?: {
      applyUserProperties?: (properties: Record<string, { value?: unknown }>) => void;
    };
  }
}
