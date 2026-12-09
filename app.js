"use strict";
(() => {
  // src/state.ts
  var FALLBACK_GLOW_COLORS = {
    primary: "#3a4a6b",
    secondary: "#1f2433"
  };
  var COLOR_HEX_RE = /^#[0-9a-fA-F]{3,8}$/;
  function createInitialState() {
    return {
      status: { enabled: null },
      properties: {
        title: "",
        artist: "",
        subTitle: "",
        albumTitle: "",
        albumArtist: "",
        genres: "",
        contentType: ""
      },
      playback: {
        rawState: null,
        state: "stopped"
      },
      thumbnail: {
        src: "",
        primaryColor: "",
        secondaryColor: "",
        tertiaryColor: "",
        textColor: "",
        highContrastColor: ""
      },
      timeline: {
        position: 0,
        duration: 0,
        updatedAt: 0
      },
      local: {
        naturalWidth: 0,
        naturalHeight: 0,
        colorThiefDominant: null,
        colorThiefPalette: []
      }
    };
  }
  function safeColor(value, fallback) {
    return typeof value === "string" && COLOR_HEX_RE.test(value.trim()) ? value.trim() : fallback;
  }
  function rgbToHex([r, g, b]) {
    const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }
  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "--:--";
    const total = Math.floor(seconds);
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  function getLivePosition(state2, now) {
    const { position, duration, updatedAt } = state2.timeline;
    if (duration <= 0) return 0;
    if (state2.playback.state !== "playing") {
      return Math.min(duration, Math.max(0, position));
    }
    const elapsed = Math.max(0, (now - updatedAt) / 1e3);
    return Math.min(duration, Math.max(0, position + elapsed));
  }

  // src/media.ts
  function mapPlaybackState(rawState) {
    const api = window.wallpaperMediaIntegration;
    if (!api) return "stopped";
    if (rawState === api.PLAYBACK_PLAYING) return "playing";
    if (rawState === api.PLAYBACK_PAUSED) return "paused";
    return "stopped";
  }
  function asString(value) {
    return typeof value === "string" ? value : "";
  }
  function registerMediaListeners(state2, onChange) {
    function onStatus(event) {
      state2.status.enabled = Boolean(event?.enabled);
      onChange();
    }
    function onProperties(event) {
      if (!event) return;
      state2.properties.title = asString(event.title);
      state2.properties.artist = asString(event.artist);
      state2.properties.subTitle = asString(event.subTitle);
      state2.properties.albumTitle = asString(event.albumTitle);
      state2.properties.albumArtist = asString(event.albumArtist);
      state2.properties.genres = asString(event.genres);
      state2.properties.contentType = asString(event.contentType);
      onChange();
    }
    function onPlayback(event) {
      const raw = typeof event?.state === "number" ? event.state : null;
      const next = mapPlaybackState(raw ?? void 0);
      const now = performance.now();
      if (state2.playback.state === "playing" && next === "paused" && state2.timeline.duration > 0) {
        state2.timeline.position = getLivePosition(state2, now);
        state2.timeline.updatedAt = now;
      } else if (state2.playback.state !== "playing" && next === "playing") {
        state2.timeline.updatedAt = now;
      }
      state2.playback.rawState = raw;
      state2.playback.state = next;
      onChange();
    }
    function onThumbnail(event) {
      if (!event) return;
      state2.thumbnail.src = asString(event.thumbnail);
      state2.thumbnail.primaryColor = asString(event.primaryColor);
      state2.thumbnail.secondaryColor = asString(event.secondaryColor);
      state2.thumbnail.tertiaryColor = asString(event.tertiaryColor);
      state2.thumbnail.textColor = asString(event.textColor);
      state2.thumbnail.highContrastColor = asString(event.highContrastColor);
      if (!state2.thumbnail.src) {
        state2.local.naturalWidth = 0;
        state2.local.naturalHeight = 0;
        state2.local.colorThiefDominant = null;
        state2.local.colorThiefPalette = [];
      }
      onChange();
    }
    function onTimeline(event) {
      if (!event) return;
      const duration = Number(event.duration);
      const position = Number(event.position);
      state2.timeline.duration = Number.isFinite(duration) && duration > 0 ? duration : 0;
      state2.timeline.position = Number.isFinite(position) && position >= 0 ? position : 0;
      state2.timeline.updatedAt = performance.now();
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
  function displayValue(value) {
    if (value === null || value === "") return "\u2014";
    return String(value);
  }
  function createUI() {
    const root = document.documentElement;
    const stage = requireEl("#stage");
    const playbackState = requireEl("#playback-state");
    const progressPct = requireEl("#progress-pct");
    const coverWrap = requireEl(".cover-wrap");
    const cover = requireEl("#cover");
    const coverRes = requireEl("#cover-res");
    const paletteStrip = requireEl("#colorthief-palette");
    const title = requireEl("#track-title");
    const artist = requireEl("#track-artist");
    const clock = requireEl("#timeline-clock");
    const debug = {
      enabled: requireEl("#dbg-enabled"),
      title: requireEl("#dbg-title"),
      artist: requireEl("#dbg-artist"),
      subTitle: requireEl("#dbg-subtitle"),
      albumTitle: requireEl("#dbg-album-title"),
      albumArtist: requireEl("#dbg-album-artist"),
      genres: requireEl("#dbg-genres"),
      contentType: requireEl("#dbg-content-type"),
      playback: requireEl("#dbg-playback"),
      thumbInfo: requireEl("#dbg-thumb-info"),
      primaryColor: requireEl("#dbg-primary"),
      secondaryColor: requireEl("#dbg-secondary"),
      tertiaryColor: requireEl("#dbg-tertiary"),
      textColor: requireEl("#dbg-text"),
      highContrastColor: requireEl("#dbg-high-contrast"),
      timeline: requireEl("#dbg-timeline"),
      localRes: requireEl("#dbg-local-res"),
      localDominant: requireEl("#dbg-local-dominant")
    };
    const colorThief = typeof ColorThief === "function" ? new ColorThief() : null;
    let activeState = null;
    let rafId = null;
    let lastRenderedSrc = "";
    function setColorRow(el, hex) {
      const valid = safeColor(hex, "");
      el.textContent = displayValue(hex);
      el.style.setProperty("--swatch", valid || "transparent");
      el.dataset.hasColor = String(Boolean(valid));
    }
    function renderPaletteStrip(state2) {
      const { colorThiefDominant, colorThiefPalette } = state2.local;
      paletteStrip.replaceChildren();
      const entries = [];
      if (colorThiefDominant) {
        entries.push({ hex: colorThiefDominant, tag: "dom" });
      }
      colorThiefPalette.forEach((hex, idx) => {
        entries.push({ hex, tag: String(idx + 1) });
      });
      if (entries.length === 0) {
        const empty = document.createElement("div");
        empty.className = "palette-empty";
        empty.textContent = "no palette";
        paletteStrip.appendChild(empty);
        return;
      }
      for (const entry of entries) {
        const item = document.createElement("div");
        item.className = "swatch-row";
        const chip = document.createElement("span");
        chip.className = "swatch-chip";
        chip.style.backgroundColor = entry.hex;
        const label = document.createElement("span");
        label.className = "swatch-label";
        label.textContent = `${entry.tag} ${entry.hex}`;
        item.append(chip, label);
        paletteStrip.appendChild(item);
      }
    }
    function extractFromLoadedCover(state2) {
      if (!cover.complete || cover.naturalWidth === 0) return;
      state2.local.naturalWidth = cover.naturalWidth;
      state2.local.naturalHeight = cover.naturalHeight;
      if (colorThief) {
        try {
          const dominant = colorThief.getColor(cover);
          const palette = colorThief.getPalette(cover, 8);
          state2.local.colorThiefDominant = dominant ? rgbToHex(dominant) : null;
          state2.local.colorThiefPalette = Array.isArray(palette) ? palette.map(rgbToHex) : [];
        } catch {
          state2.local.colorThiefDominant = null;
          state2.local.colorThiefPalette = [];
        }
      }
      render(state2);
    }
    cover.addEventListener("load", () => {
      if (activeState) extractFromLoadedCover(activeState);
    });
    function renderTimeline(state2, now) {
      const { position, duration } = state2.timeline;
      if (duration <= 0) {
        progressPct.textContent = "t --.--%";
        clock.textContent = "--:-- / --:--";
        debug.timeline.textContent = `pos=${position}s / dur=${duration}s`;
        return;
      }
      const pos = getLivePosition(state2, now);
      const pct = pos / duration * 100;
      progressPct.textContent = `t ${pct.toFixed(2)}%`;
      clock.textContent = `${formatTime(pos)} / ${formatTime(duration)}`;
      debug.timeline.textContent = `${pos.toFixed(1)}s / ${duration.toFixed(1)}s (raw=${position.toFixed(1)}s)`;
    }
    function stopTimelineLoop() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }
    function syncTimelineLoop(state2) {
      const shouldTick = state2.status.enabled !== false && state2.playback.state === "playing" && state2.timeline.duration > 0;
      if (!shouldTick) {
        stopTimelineLoop();
        renderTimeline(state2, performance.now());
        return;
      }
      if (rafId !== null) return;
      const tick = (now) => {
        if (activeState) renderTimeline(activeState, now);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    }
    function render(state2) {
      activeState = state2;
      stage.dataset.enabled = String(state2.status.enabled !== false);
      stage.dataset.state = state2.playback.state;
      playbackState.textContent = state2.playback.state;
      title.textContent = state2.properties.title || "\u2014";
      artist.textContent = state2.properties.artist || state2.properties.albumArtist || "\u2014";
      const glowPrimary = safeColor(
        state2.thumbnail.primaryColor,
        FALLBACK_GLOW_COLORS.primary
      );
      const glowSecondary = safeColor(
        state2.thumbnail.secondaryColor,
        FALLBACK_GLOW_COLORS.secondary
      );
      root.style.setProperty("--primary-color", glowPrimary);
      root.style.setProperty("--secondary-color", glowSecondary);
      const hasCover = Boolean(state2.thumbnail.src);
      coverWrap.dataset.hasCover = String(hasCover);
      if (state2.thumbnail.src !== lastRenderedSrc) {
        lastRenderedSrc = state2.thumbnail.src;
        if (hasCover) {
          cover.src = state2.thumbnail.src;
          if (cover.complete && cover.naturalWidth > 0) {
            extractFromLoadedCover(state2);
            return;
          }
        } else {
          cover.removeAttribute("src");
        }
      }
      const resText = state2.local.naturalWidth > 0 ? `${state2.local.naturalWidth}\xD7${state2.local.naturalHeight}` : "\u2014";
      coverRes.textContent = resText;
      debug.enabled.textContent = displayValue(state2.status.enabled);
      debug.title.textContent = displayValue(state2.properties.title);
      debug.artist.textContent = displayValue(state2.properties.artist);
      debug.subTitle.textContent = displayValue(state2.properties.subTitle);
      debug.albumTitle.textContent = displayValue(state2.properties.albumTitle);
      debug.albumArtist.textContent = displayValue(state2.properties.albumArtist);
      debug.genres.textContent = displayValue(state2.properties.genres);
      debug.contentType.textContent = displayValue(state2.properties.contentType);
      debug.playback.textContent = `${state2.playback.state} (raw=${displayValue(state2.playback.rawState)})`;
      debug.thumbInfo.textContent = hasCover ? `base64 (${state2.thumbnail.src.length.toLocaleString()} chars)` : "empty";
      setColorRow(debug.primaryColor, state2.thumbnail.primaryColor);
      setColorRow(debug.secondaryColor, state2.thumbnail.secondaryColor);
      setColorRow(debug.tertiaryColor, state2.thumbnail.tertiaryColor);
      setColorRow(debug.textColor, state2.thumbnail.textColor);
      setColorRow(debug.highContrastColor, state2.thumbnail.highContrastColor);
      debug.localRes.textContent = resText;
      setColorRow(debug.localDominant, state2.local.colorThiefDominant ?? "");
      renderPaletteStrip(state2);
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
