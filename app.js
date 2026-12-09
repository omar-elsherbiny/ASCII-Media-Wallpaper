"use strict";
(() => {
  // src/state.ts
  var DEFAULT_COLORS = {
    primary: "#3a4a6b",
    secondary: "#1f2433"
  };
  var COLOR_HEX_RE = /^#[0-9a-fA-F]{3,8}$/;
  function createInitialState() {
    return {
      enabled: true,
      playback: "stopped",
      title: "",
      artist: "",
      album: "",
      contentType: "",
      thumbnail: "",
      primaryColor: DEFAULT_COLORS.primary,
      secondaryColor: DEFAULT_COLORS.secondary,
      position: 0,
      duration: 0,
      timelineUpdatedAt: 0
    };
  }
  function safeColor(value, fallback) {
    return typeof value === "string" && COLOR_HEX_RE.test(value.trim()) ? value.trim() : fallback;
  }
  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "--:--";
    const total = Math.floor(seconds);
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  function getLivePosition(state2, now) {
    if (state2.duration <= 0) return 0;
    if (state2.playback !== "playing") {
      return Math.min(state2.duration, Math.max(0, state2.position));
    }
    const elapsed = Math.max(0, (now - state2.timelineUpdatedAt) / 1e3);
    return Math.min(state2.duration, Math.max(0, state2.position + elapsed));
  }

  // src/media.ts
  function mapPlaybackState(rawState) {
    const api = window.wallpaperMediaIntegration;
    if (!api) return "stopped";
    if (rawState === api.PLAYBACK_PLAYING) return "playing";
    if (rawState === api.PLAYBACK_PAUSED) return "paused";
    return "stopped";
  }
  function registerMediaListeners(state2, onChange) {
    function onStatus(event) {
      state2.enabled = Boolean(event?.enabled);
      onChange();
    }
    function onProperties(event) {
      if (!event) return;
      state2.title = event.title || "";
      state2.artist = event.artist || event.albumArtist || "";
      state2.album = event.albumTitle || event.subTitle || "";
      state2.contentType = event.contentType || "";
      onChange();
    }
    function onPlayback(event) {
      const next = mapPlaybackState(event?.state);
      const now = performance.now();
      if (state2.playback === "playing" && next === "paused" && state2.duration > 0) {
        state2.position = getLivePosition(state2, now);
        state2.timelineUpdatedAt = now;
      } else if (state2.playback !== "playing" && next === "playing") {
        state2.timelineUpdatedAt = now;
      }
      state2.playback = next;
      onChange();
    }
    function onThumbnail(event) {
      if (!event) return;
      state2.thumbnail = typeof event.thumbnail === "string" ? event.thumbnail : "";
      state2.primaryColor = safeColor(event.primaryColor, DEFAULT_COLORS.primary);
      state2.secondaryColor = safeColor(event.secondaryColor, DEFAULT_COLORS.secondary);
      onChange();
    }
    function onTimeline(event) {
      if (!event) return;
      const duration = Number(event.duration);
      const position = Number(event.position);
      state2.duration = Number.isFinite(duration) && duration > 0 ? duration : 0;
      state2.position = Number.isFinite(position) && position >= 0 ? position : 0;
      state2.timelineUpdatedAt = performance.now();
      onChange();
    }
    window.wallpaperRegisterMediaStatusListener?.(onStatus);
    window.wallpaperRegisterMediaPropertiesListener?.(onProperties);
    window.wallpaperRegisterMediaPlaybackListener?.(onPlayback);
    window.wallpaperRegisterMediaThumbnailListener?.(onThumbnail);
    window.wallpaperRegisterMediaTimelineListener?.(onTimeline);
  }

  // src/ui.ts
  function requireEl(selector) {
    const el = document.querySelector(selector);
    if (!el) throw new Error(`Missing DOM element: ${selector}`);
    return el;
  }
  function createUI() {
    const root = document.documentElement;
    const stage = requireEl("#stage");
    const playbackState = requireEl("#playback-state");
    const progressPct = requireEl("#progress-pct");
    const coverWrap = requireEl(".cover-wrap");
    const cover = requireEl("#cover");
    const title = requireEl("#track-title");
    const artist = requireEl("#track-artist");
    const album = requireEl("#track-album");
    const clock = requireEl("#timeline-clock");
    const contentType = requireEl("#content-type");
    let rafId = null;
    let lastRenderedSrc = "";
    function renderTimeline(state2, now) {
      if (state2.duration <= 0) {
        progressPct.textContent = "t --.--%";
        clock.textContent = "--:-- / --:--";
        return;
      }
      const pos = getLivePosition(state2, now);
      const pct = pos / state2.duration * 100;
      progressPct.textContent = `t ${pct.toFixed(2)}%`;
      clock.textContent = `${formatTime(pos)} / ${formatTime(state2.duration)}`;
    }
    function stopTimelineLoop() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }
    function syncTimelineLoop(state2) {
      const shouldTick = state2.enabled && state2.playback === "playing" && state2.duration > 0;
      if (!shouldTick) {
        stopTimelineLoop();
        renderTimeline(state2, performance.now());
        return;
      }
      if (rafId !== null) return;
      const tick = (now) => {
        renderTimeline(state2, now);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    }
    function render(state2) {
      stage.dataset.enabled = String(state2.enabled);
      stage.dataset.state = state2.playback;
      playbackState.textContent = state2.playback;
      title.textContent = state2.title || "\u2014";
      artist.textContent = state2.artist || "\u2014";
      album.textContent = state2.album && state2.album !== state2.title ? state2.album : "";
      contentType.textContent = state2.contentType || "";
      root.style.setProperty("--primary-color", state2.primaryColor);
      root.style.setProperty("--secondary-color", state2.secondaryColor);
      const hasCover = Boolean(state2.thumbnail);
      coverWrap.dataset.hasCover = String(hasCover);
      if (state2.thumbnail !== lastRenderedSrc) {
        lastRenderedSrc = state2.thumbnail;
        if (hasCover) {
          cover.src = state2.thumbnail;
        } else {
          cover.removeAttribute("src");
        }
      }
      syncTimelineLoop(state2);
    }
    return { render };
  }

  // src/main.ts
  var state = createInitialState();
  var ui = createUI();
  registerMediaListeners(state, () => ui.render(state));
  ui.render(state);
})();
