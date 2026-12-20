"use strict";
(() => {
  // src/audio.ts
  var EQ_BAR_COUNT = 32;
  function clamp01(v) {
    if (!Number.isFinite(v)) return 0;
    return Math.min(1, Math.max(0, v));
  }
  function safeBin(raw, idx) {
    if (idx < 0 || idx >= raw.length) return 0;
    const v = Number(raw[idx]);
    return Number.isFinite(v) ? Math.min(2, Math.max(0, v)) : 0;
  }
  function smoothEnv(cur, dst, attackK, releaseK) {
    return cur + (dst - cur) * (dst > cur ? attackK : releaseK);
  }
  var BAR_RANGES = Array.from({ length: EQ_BAR_COUNT }, (_, i) => {
    const start = Math.floor(Math.pow(i / EQ_BAR_COUNT, 1.55) * 55);
    const next = Math.floor(Math.pow((i + 1) / EQ_BAR_COUNT, 1.55) * 55);
    return [start, Math.max(start, next - 1)];
  });
  function createAudioAnalyzer() {
    let rawBass = 0;
    let rawMid = 0;
    let rawTreble = 0;
    const rawBars = new Float32Array(EQ_BAR_COUNT);
    let gainPeak = 0.18;
    let bass = 0;
    let mid = 0;
    let treble = 0;
    let slowBass = 0;
    let slowTreble = 0;
    let beat = 0;
    let treblePeak = 0;
    const bars = new Array(EQ_BAR_COUNT).fill(0);
    let ageSinceIngest = 99;
    const mono = new Float32Array(64);
    function ingest(rawBins) {
      const len = rawBins?.length ?? 0;
      if (len === 0) return;
      ageSinceIngest = 0;
      if (len >= 128) {
        for (let i = 0; i < 64; i++) {
          mono[i] = 0.5 * (safeBin(rawBins, i) + safeBin(rawBins, i + 64));
        }
      } else {
        for (let i = 0; i < 64; i++) {
          mono[i] = i < len ? safeBin(rawBins, i) : 0;
        }
      }
      let sumBass = 0;
      for (let i = 0; i <= 5; i++) sumBass += mono[i];
      rawBass = sumBass / 6;
      let sumMid = 0;
      for (let i = 6; i <= 22; i++) sumMid += mono[i];
      rawMid = sumMid / 17 * 1.15;
      let sumTreble = 0;
      for (let i = 23; i <= 52; i++) sumTreble += mono[i];
      rawTreble = sumTreble / 30 * 1.45;
      for (let b = 0; b < EQ_BAR_COUNT; b++) {
        const [lo, hi] = BAR_RANGES[b];
        let sum = 0;
        for (let k = lo; k <= hi; k++) sum += mono[k];
        const tilt = 1 + b / (EQ_BAR_COUNT - 1) * 0.65;
        rawBars[b] = sum / (hi - lo + 1) * tilt;
      }
    }
    function step(dtSec) {
      const dt = Math.min(0.1, Math.max(1e-3, dtSec));
      ageSinceIngest += dt;
      if (ageSinceIngest > 0.25) {
        rawBass = 0;
        rawMid = 0;
        rawTreble = 0;
        rawBars.fill(0);
      }
      const rawPeak = Math.max(rawBass, rawMid, rawTreble);
      gainPeak = Math.max(0.18, gainPeak - 0.45 * dt, rawPeak);
      const nBass = clamp01(rawBass / gainPeak);
      const nMid = clamp01(rawMid / gainPeak);
      const nTreble = clamp01(rawTreble / gainPeak);
      const attackK = 1 - Math.exp(-dt * 26);
      const releaseK = 1 - Math.exp(-dt * 7.5);
      const slowK = 1 - Math.exp(-dt * 2.2);
      bass = smoothEnv(bass, nBass, attackK, releaseK);
      mid = smoothEnv(mid, nMid, attackK, releaseK);
      treble = smoothEnv(treble, nTreble, attackK, releaseK);
      slowBass += (bass - slowBass) * slowK;
      slowTreble += (treble - slowTreble) * slowK;
      const rawBeat = clamp01((bass - slowBass) * 3.4);
      const rawTreblePeak = clamp01((treble - slowTreble) * 3.6);
      beat = smoothEnv(beat, rawBeat, attackK, 1 - Math.exp(-dt * 11));
      treblePeak = smoothEnv(treblePeak, rawTreblePeak, attackK, 1 - Math.exp(-dt * 13));
      let maxBar = 0;
      for (let b = 0; b < EQ_BAR_COUNT; b++) {
        const target = clamp01(rawBars[b] / gainPeak);
        bars[b] = smoothEnv(bars[b], target, attackK, releaseK);
        if (bars[b] < 4e-3) bars[b] = 0;
        if (bars[b] > maxBar) maxBar = bars[b];
      }
      if (bass < 4e-3) bass = 0;
      if (mid < 4e-3) mid = 0;
      if (treble < 4e-3) treble = 0;
      if (beat < 4e-3) beat = 0;
      if (treblePeak < 4e-3) treblePeak = 0;
      const energy = clamp01(bass * 0.45 + mid * 0.35 + treble * 0.2);
      const active = energy > 0.012 || maxBar > 0.015;
      return { bass, mid, treble, energy, beat, treblePeak, active, bars };
    }
    return { ingest, step };
  }
  function registerAudioListener(onSamples) {
    window.wallpaperRegisterAudioListener?.((audioArray) => {
      if (audioArray && typeof audioArray.length === "number") {
        onSamples(audioArray);
      }
    });
  }

  // src/state.ts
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
        updatedAt: 0,
        stalled: false,
        audioStalled: false,
        frozenPosition: 0,
        lastAudioAt: 0,
        audioConnected: false
      },
      local: {
        naturalWidth: 0,
        naturalHeight: 0,
        colorThiefDominant: null,
        colorThiefPalette: []
      },
      debugEvents: []
    };
  }
  function resetTimeline(state2) {
    state2.timeline.position = 0;
    state2.timeline.duration = 0;
    state2.timeline.updatedAt = 0;
    state2.timeline.stalled = false;
    state2.timeline.audioStalled = false;
    state2.timeline.frozenPosition = 0;
  }
  function clearTrackState(state2) {
    state2.properties.title = "";
    state2.properties.artist = "";
    state2.properties.subTitle = "";
    state2.properties.albumTitle = "";
    state2.properties.albumArtist = "";
    state2.properties.genres = "";
    state2.properties.contentType = "";
    state2.thumbnail.src = "";
    state2.thumbnail.primaryColor = "";
    state2.thumbnail.secondaryColor = "";
    state2.thumbnail.tertiaryColor = "";
    state2.thumbnail.textColor = "";
    state2.thumbnail.highContrastColor = "";
    resetTimeline(state2);
    state2.local.naturalWidth = 0;
    state2.local.naturalHeight = 0;
    state2.local.colorThiefDominant = null;
    state2.local.colorThiefPalette = [];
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
  var AUDIO_STALL_MS = 1500;
  function syncTimelineAudio(state2, hasAudio, now) {
    const tl = state2.timeline;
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
    if (state2.playback.state !== "playing" || tl.duration <= 0 || tl.stalled) {
      return false;
    }
    if (!tl.audioStalled && tl.lastAudioAt > 0 && now - tl.lastAudioAt > AUDIO_STALL_MS) {
      const elapsedBeforeSilence = Math.max(0, (tl.lastAudioAt - tl.updatedAt) / 1e3);
      tl.frozenPosition = Math.min(tl.duration, Math.max(0, tl.position + elapsedBeforeSilence));
      tl.audioStalled = true;
      return true;
    }
    return false;
  }
  function getLivePosition(state2, now) {
    const {
      position,
      duration,
      updatedAt,
      stalled,
      audioStalled,
      frozenPosition,
      audioConnected
    } = state2.timeline;
    if (duration <= 0) return 0;
    if (state2.playback.state !== "playing" || stalled) {
      return Math.min(duration, Math.max(0, position));
    }
    if (audioConnected && audioStalled) {
      return Math.min(duration, Math.max(0, frozenPosition));
    }
    const elapsed = Math.max(0, (now - updatedAt) / 1e3);
    return Math.min(duration, Math.max(0, position + elapsed));
  }

  // src/media.ts
  var MAX_DEBUG_EVENTS = 6;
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
  function pushDebugEvent(state2, line) {
    const d = /* @__PURE__ */ new Date();
    const stamp = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}.${Math.floor(d.getMilliseconds() / 100)}`;
    state2.debugEvents.unshift(`${stamp} ${line}`);
    if (state2.debugEvents.length > MAX_DEBUG_EVENTS) {
      state2.debugEvents.length = MAX_DEBUG_EVENTS;
    }
  }
  function registerMediaListeners(state2, onChange) {
    function onStatus(event) {
      const enabled = Boolean(event?.enabled);
      state2.status.enabled = enabled;
      pushDebugEvent(state2, `status=${enabled}`);
      if (!enabled) clearTrackState(state2);
      onChange();
    }
    function onProperties(event) {
      if (!event) return;
      const prevTitle = state2.properties.title;
      const nextTitle = asString(event.title);
      if (prevTitle && nextTitle !== prevTitle) {
        resetTimeline(state2);
      }
      state2.properties.title = nextTitle;
      state2.properties.artist = asString(event.artist);
      state2.properties.subTitle = asString(event.subTitle);
      state2.properties.albumTitle = asString(event.albumTitle);
      state2.properties.albumArtist = asString(event.albumArtist);
      state2.properties.genres = asString(event.genres);
      state2.properties.contentType = asString(event.contentType);
      pushDebugEvent(state2, `props="${state2.properties.title || "\u2014"}"`);
      onChange();
    }
    function onPlayback(event) {
      const raw = typeof event?.state === "number" ? event.state : null;
      const next = mapPlaybackState(raw ?? void 0);
      const prev = state2.playback.state;
      const now = performance.now();
      if (prev !== "playing" && next === "playing") {
        state2.timeline.updatedAt = now;
        state2.timeline.lastAudioAt = now;
        state2.timeline.stalled = false;
        state2.timeline.audioStalled = false;
      } else if (prev === "playing" && next !== "playing") {
        if (state2.timeline.audioStalled) {
          state2.timeline.position = state2.timeline.frozenPosition;
        }
        state2.timeline.audioStalled = false;
      }
      state2.playback.rawState = raw;
      state2.playback.state = next;
      pushDebugEvent(state2, `play=${next}(${raw ?? "null"})`);
      if (next === "stopped") clearTrackState(state2);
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
      pushDebugEvent(
        state2,
        state2.thumbnail.src ? `thumb=${state2.thumbnail.src.length}c` : "thumb=empty"
      );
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
      const now = performance.now();
      const prevPos = state2.timeline.position;
      const prevDur = state2.timeline.duration;
      const prevAt = state2.timeline.updatedAt;
      const duration = Number(event.duration);
      const position = Number(event.position);
      const nextDur = Number.isFinite(duration) && duration > 0 ? duration : 0;
      const nextPos = Number.isFinite(position) && position >= 0 ? position : 0;
      const repeatedSame = state2.playback.state === "playing" && prevDur > 0 && nextDur === prevDur && Math.abs(nextPos - prevPos) < 0.05 && prevAt > 0 && now - prevAt > 250;
      state2.timeline.duration = nextDur;
      state2.timeline.position = nextPos;
      state2.timeline.updatedAt = now;
      state2.timeline.stalled = repeatedSame;
      state2.timeline.audioStalled = false;
      state2.timeline.frozenPosition = nextPos;
      state2.timeline.lastAudioAt = now;
      pushDebugEvent(
        state2,
        `time=${state2.timeline.position.toFixed(1)}/${state2.timeline.duration.toFixed(1)}${repeatedSame ? " [stall]" : ""}`
      );
      onChange();
    }
    window.wallpaperRegisterMediaStatusListener?.(onStatus);
    window.wallpaperRegisterMediaPropertiesListener?.(onProperties);
    window.wallpaperRegisterMediaPlaybackListener?.(onPlayback);
    window.wallpaperRegisterMediaThumbnailListener?.(onThumbnail);
    window.wallpaperRegisterMediaTimelineListener?.(onTimeline);
  }

  // src/ascii/config.ts
  var DEFAULT_ASCII_SETTINGS = {
    cellSize: 10,
    saturation: 1.25,
    rampStyle: "code",
    transitionStyle: "scanline",
    idleMode: "prompt",
    captionStyle: "swatches",
    ambientWash: 0.75,
    bloom: 0.55,
    fisheye: 0.22,
    vhs: 0.35,
    audioReactivity: 0.75,
    mouseSpotlight: true,
    showAlbumTitle: false,
    retroTvOverlay: false
  };
  var TUNING = {
    /** S-curve strength after exposure. 1 = off. */
    contrast: 1.22,
    /** Normalized brightness below this becomes empty space. */
    blackFloor: 0.04,
    /** Unsharp-mask strength against the 4 neighbor cells. */
    sharpen: 0.4,
    /** Share of max(r, g, b) mixed into brightness, so saturated reds and blues are not dim. */
    chromaWeight: 0.35
  };
  var BACKGROUND_RGB = [4 / 255, 4 / 255, 6 / 255];
  var RAMP_CANDIDATES = {
    code: " .'`^,:;i!~+_-?1tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
    classic: " .,:;i1tfLCG08@",
    minimal: " .:-=+*#%@",
    blocks: " \u2591\u2592\u2593\u2588",
    katakana: " .\xB7:\uFF66\uFF71\uFF73\uFF74\uFF75\uFF76\uFF77\uFF79\uFF7A\uFF7B\uFF7C\uFF7D\uFF7E\uFF7F\uFF80\uFF82\uFF83\uFF85\uFF86\uFF87\uFF88\uFF8A\uFF8B\uFF8E\uFF8F\uFF90\uFF91\uFF92\uFF93\uFF94\uFF95\uFF97\uFF98\uFF9C",
    binary: " .01"
  };
  var RAMP_LEVELS = {
    code: 20,
    classic: 15,
    minimal: 10,
    blocks: 5,
    katakana: 16,
    binary: 4
  };
  var FONT_STACK = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';
  var TRANSITION_DURATIONS_MS = {
    scanline: { switch: 1050, enter: 900, exit: 600 },
    beam: { switch: 1350, enter: 950, exit: 700 },
    signal: { switch: 1450, enter: 1100, exit: 700 }
  };
  var TYPEWRITER_DURATION_MS = 850;
  var EXPOSURE_SAMPLE_SIZE = 96;

  // src/mouse.ts
  var HOLD_MS = 1200;
  function clamp012(v) {
    if (!Number.isFinite(v)) return 0.5;
    return Math.min(1, Math.max(0, v));
  }
  function createMouseTracker() {
    let hasMoved = false;
    let left = true;
    let lastMoveMs = -Infinity;
    let targetX = 0.5;
    let targetY = 0.5;
    let x = 0.5;
    let y = 0.5;
    let vx = 0;
    let vy = 0;
    let speed = 0;
    let active = 0;
    return {
      onMove(nx, ny, nowMs) {
        const cx = clamp012(nx);
        const cy = clamp012(ny);
        if (!hasMoved) {
          x = cx;
          y = cy;
          hasMoved = true;
        }
        targetX = cx;
        targetY = cy;
        left = false;
        lastMoveMs = nowMs;
      },
      onLeave() {
        left = true;
      },
      step(nowMs, dtSec) {
        const dt = Math.min(0.1, Math.max(1e-3, dtSec));
        const posAlpha = 1 - Math.exp(-dt * 14);
        const prevX = x;
        const prevY = y;
        x += (targetX - x) * posAlpha;
        y += (targetY - y) * posAlpha;
        const vAlpha = 1 - Math.exp(-dt * 10);
        const rawVx = (x - prevX) / dt;
        const rawVy = (y - prevY) / dt;
        vx += (rawVx - vx) * vAlpha;
        vy += (rawVy - vy) * vAlpha;
        speed = Math.min(2.5, Math.hypot(vx, vy));
        if (speed < 5e-3) speed = 0;
        const shouldHold = hasMoved && !left && nowMs - lastMoveMs <= HOLD_MS;
        if (shouldHold) {
          active += (1 - active) * (1 - Math.exp(-dt * 16));
          if (active > 0.995) active = 1;
        } else {
          active *= Math.exp(-dt * 3.2);
          if (active < 5e-3) active = 0;
        }
        return { x, y, vx, vy, speed, active };
      }
    };
  }
  function bindMouseListeners(tracker, onWake) {
    window.addEventListener("mousemove", (event) => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      tracker.onMove(event.clientX / w, event.clientY / h, performance.now());
      onWake();
    });
    window.addEventListener("mouseleave", () => {
      tracker.onLeave();
      onWake();
    });
  }

  // src/ascii/math.ts
  function pickEvenRamp(glyphs, levels) {
    const sorted = [...glyphs].sort((a, b) => a.ink - b.ink);
    if (sorted.length <= levels) return sorted;
    const lo = sorted[0].ink;
    const hi = sorted[sorted.length - 1].ink;
    const steps = Math.max(1, levels - 1);
    const used = /* @__PURE__ */ new Set();
    const picked = [];
    for (let i = 0; i < levels; i++) {
      const target = lo + (hi - lo) * i / steps;
      let best = -1;
      let bestDist = Infinity;
      sorted.forEach((glyph, idx) => {
        if (used.has(idx)) return;
        const dist = Math.abs(glyph.ink - target);
        if (dist < bestDist) {
          bestDist = dist;
          best = idx;
        }
      });
      used.add(best);
      picked.push(sorted[best]);
    }
    return picked.sort((a, b) => a.ink - b.ink);
  }
  function computeGrid(imageW, imageH, cellW, cellH, maxW, maxH) {
    const aspect = imageW > 0 && imageH > 0 ? imageW / imageH : 1;
    const maxCols = Math.max(1, Math.floor(maxW / cellW));
    const maxRows = Math.max(1, Math.floor(maxH / cellH));
    const cols = Math.max(
      1,
      Math.min(maxCols, Math.floor(maxRows * cellH * aspect / cellW))
    );
    const rows = Math.min(
      maxRows,
      Math.max(1, Math.round(cols * cellW / (aspect * cellH)))
    );
    return { cols, rows };
  }
  function computeCoverRect(viewportW, viewportH, imageW, imageH, cellW, cellH, maxFill, rightReservePx, captionReservePx) {
    const usableW = Math.max(cellW, viewportW - rightReservePx);
    const maxW = Math.max(cellW, usableW * maxFill);
    const maxH = Math.max(cellH, viewportH * maxFill - captionReservePx);
    const { cols, rows } = computeGrid(imageW, imageH, cellW, cellH, maxW, maxH);
    const width = cols * cellW;
    const height = rows * cellH;
    const x = Math.max(0, Math.round((usableW - width) / 2));
    const y = Math.max(0, Math.round((viewportH - captionReservePx - height) / 2));
    return { cols, rows, width, height, x, y };
  }
  function chromaBrightness(r, g, b, chromaWeight) {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return luma + (Math.max(r, g, b) - luma) * chromaWeight;
  }
  var MIN_EXPOSURE_SPAN = 0.28;
  function computeExposure(brightness) {
    const n = brightness.length;
    if (n === 0) return { low: 0, high: 1 };
    const sorted = Array.from(brightness).sort((a, b) => a - b);
    const at = (q) => sorted[Math.min(n - 1, Math.max(0, Math.round(q * (n - 1))))];
    const low = Math.min(0.14, Math.max(0, at(0.05)));
    const high = Math.max(low + MIN_EXPOSURE_SPAN, Math.min(0.96, Math.max(0.3, at(0.98))));
    return { low, high };
  }
  function hexToRgb01(hex) {
    const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
    if (!match) return null;
    let digits = match[1];
    if (digits.length === 3) {
      digits = digits.split("").map((d) => d + d).join("");
    }
    const n = parseInt(digits, 16);
    return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
  }
  var DEFAULT_AMBIENT = [
    [0.14, 0.19, 0.34],
    [0.09, 0.13, 0.24],
    [0.07, 0.09, 0.16]
  ];
  function colorDistance(a, b) {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  }
  function colorSaturation([r, g, b]) {
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    return mx > 1e-3 ? (mx - mn) / mx : 0;
  }
  function pickAmbientColors(dominant, palette, fallbacks = []) {
    const seen = /* @__PURE__ */ new Set();
    const parsed = [];
    const candidates = [
      ...dominant ? [dominant] : [],
      ...palette,
      ...fallbacks
    ];
    for (const hex of candidates) {
      const key = hex.trim().toLowerCase();
      if (seen.has(key)) continue;
      const rgb = hexToRgb01(key);
      if (!rgb) continue;
      seen.add(key);
      parsed.push(rgb);
    }
    if (parsed.length === 0) {
      return [[...DEFAULT_AMBIENT[0]], [...DEFAULT_AMBIENT[1]], [...DEFAULT_AMBIENT[2]]];
    }
    const vibrant = parsed.filter(
      (c) => Math.max(...c) >= 0.18 && colorSaturation(c) >= 0.15
    );
    const pool = vibrant.length >= 2 ? vibrant : parsed.filter((c) => Math.max(...c) >= 0.12);
    const source = pool.length > 0 ? pool : parsed;
    const picked = [source[0]];
    const remaining = source.slice(1);
    while (picked.length < 3 && remaining.length > 0) {
      let bestIdx = 0;
      let bestMinDist = -1;
      for (let i = 0; i < remaining.length; i++) {
        let minDist = Infinity;
        for (const chosen of picked) {
          minDist = Math.min(minDist, colorDistance(remaining[i], chosen));
        }
        if (minDist > bestMinDist) {
          bestMinDist = minDist;
          bestIdx = i;
        }
      }
      picked.push(remaining.splice(bestIdx, 1)[0]);
    }
    while (picked.length < 3) {
      const base = picked[0];
      const scale = picked.length === 1 ? 0.65 : 0.42;
      picked.push([base[0] * scale, base[1] * scale, base[2] * scale]);
    }
    return [picked[0], picked[1], picked[2]];
  }
  function formatTextProgressBar(ratio, slots = 12) {
    const safeSlots = Math.max(1, Math.round(slots));
    const clamped = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
    const filledCount = Math.round(clamped * safeSlots);
    return {
      filled: "#".repeat(filledCount),
      empty: " ".repeat(safeSlots - filledCount)
    };
  }
  function easeInOutCubic(t) {
    const x = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 1;
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }
  function formatCaptionSuffix(title, artist, albumTitle, showAlbum) {
    const parts = [];
    const a = artist.trim();
    if (a) parts.push(` \xB7 ${a}`);
    if (showAlbum) {
      const alb = albumTitle.trim();
      if (alb && alb.toLowerCase() !== title.trim().toLowerCase()) {
        parts.push(` [${alb}]`);
      }
    }
    return parts.join("");
  }
  function sliceTypewriter(title, artist, progress, suffixOverride) {
    const safeTitle = title || "\u2014";
    const safeArtist = suffixOverride ?? (artist ? ` \xB7 ${artist}` : "");
    const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 1;
    if (p >= 1) {
      return { titleShown: safeTitle, artistShown: safeArtist, showCursor: false };
    }
    const totalChars = safeTitle.length + safeArtist.length;
    const shownChars = Math.max(1, Math.floor(p * totalChars));
    const titleShown = safeTitle.slice(0, shownChars);
    const artistChars = Math.max(0, shownChars - safeTitle.length);
    const artistShown = safeArtist.slice(0, artistChars);
    return { titleShown, artistShown, showCursor: true };
  }
  function formatClock24(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }
  function computeHudDimAlpha(coverAlpha) {
    const t = Number.isFinite(coverAlpha) ? Math.min(1, Math.max(0, (coverAlpha - 0.45) / (1 - 0.45))) : 1;
    return 0.52 + (1 - 0.52) * t;
  }

  // src/ascii/atlas.ts
  function buildAtlas(cellH, rampStyle) {
    const fontPx = Math.max(4, Math.round(cellH * 0.9));
    const font = `${fontPx}px ${FONT_STACK}`;
    const scratch = document.createElement("canvas");
    const sctx = scratch.getContext("2d", { willReadFrequently: true });
    if (!sctx) throw new Error("2D canvas is unavailable");
    sctx.font = font;
    const cellW = Math.max(2, Math.round(sctx.measureText("M").width));
    scratch.width = cellW;
    scratch.height = cellH;
    const paint = (ch) => {
      sctx.clearRect(0, 0, cellW, cellH);
      sctx.font = font;
      sctx.fillStyle = "#ffffff";
      sctx.textAlign = "center";
      sctx.textBaseline = "middle";
      sctx.fillText(ch, cellW / 2, cellH / 2);
    };
    const measured = Array.from(new Set(RAMP_CANDIDATES[rampStyle])).map((ch) => {
      paint(ch);
      const data = sctx.getImageData(0, 0, cellW, cellH).data;
      let sum = 0;
      for (let i = 3; i < data.length; i += 4) sum += data[i];
      return { ch, ink: sum / (255 * cellW * cellH) };
    });
    const ramp = pickEvenRamp(measured, RAMP_LEVELS[rampStyle]);
    const canvas = document.createElement("canvas");
    canvas.width = ramp.length * cellW;
    canvas.height = cellH;
    const actx = canvas.getContext("2d");
    if (!actx) throw new Error("2D canvas is unavailable");
    ramp.forEach((glyph, i) => {
      paint(glyph.ch);
      actx.drawImage(scratch, i * cellW, 0);
    });
    return {
      canvas,
      glyphCount: ramp.length,
      cellW,
      cellH,
      rampStyle,
      ramp: ramp.map((g) => g.ch).join("")
    };
  }

  // src/ascii/hudOverlay.ts
  var BAR_SLOTS = 12;
  function applySaturation([r, g, b], saturation) {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const clamp = (v) => Math.min(1, Math.max(0, v));
    return [
      clamp(luma + (r - luma) * saturation),
      clamp(luma + (g - luma) * saturation),
      clamp(luma + (b - luma) * saturation)
    ];
  }
  function toCssRgb(rgb, alpha = 1) {
    const r = Math.round(rgb[0] * 255);
    const g = Math.round(rgb[1] * 255);
    const b = Math.round(rgb[2] * 255);
    return alpha < 1 ? `rgba(${r}, ${g}, ${b}, ${alpha})` : `rgb(${r}, ${g}, ${b})`;
  }
  function truncateText(ctx, text, maxWidth) {
    if (maxWidth <= 0) return "";
    if (ctx.measureText(text).width <= maxWidth) return text;
    const ellipsis = "\u2026";
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (ctx.measureText(text.slice(0, mid) + ellipsis).width <= maxWidth) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo > 0 ? text.slice(0, lo) + ellipsis : "";
  }
  function createHudOverlay() {
    const canvas = document.createElement("canvas");
    const ctxOrNull = canvas.getContext("2d");
    if (!ctxOrNull) throw new Error("2D canvas is unavailable for HUD overlay");
    const ctx = ctxOrNull;
    let lastKey = "";
    function paintIdlePrompt(width, height, dpr, opts) {
      const alpha = Math.min(1, Math.max(0, opts.idleAlpha));
      if (alpha <= 0.01) return;
      const fontPx = Math.round(13 * dpr);
      ctx.font = `${fontPx}px ${FONT_STACK}`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      const userHost = "admin@localhost";
      const tilde = " ~";
      const clockSep = " \xB7 ";
      const clockStr = opts.clock24;
      const promptGlyph = "\u276F ";
      const charW = ctx.measureText("M").width;
      const prefixW = Math.round(charW * 2.6);
      const fullLine1W = prefixW + ctx.measureText(`${userHost}${tilde}${clockSep}${clockStr}`).width;
      const usableW = Math.max(fullLine1W + 20 * dpr, width - opts.rightReservePx);
      const startX = Math.round((usableW - fullLine1W) / 2);
      const lineH = Math.round(fontPx * 1.7);
      const y1 = Math.round(height / 2 - lineH * 0.5);
      const y2 = y1 + lineH;
      const phosphorCool = applySaturation([0.62, 0.84, 1], opts.saturation);
      const treeColor = toCssRgb(applySaturation([0.46, 0.62, 0.84], opts.saturation), 0.78 * alpha);
      const hostColor = `rgba(226, 234, 248, ${0.88 * alpha})`;
      const mutedColor = `rgba(176, 190, 214, ${0.56 * alpha})`;
      const accentColor = toCssRgb(phosphorCool, 0.94 * alpha);
      const stemX = Math.round(startX + charW * 0.45) + 0.5;
      const dashEndX = Math.round(startX + charW * 1.75);
      const radius = Math.max(3, Math.round(charW * 0.55));
      ctx.save();
      ctx.strokeStyle = treeColor;
      ctx.lineWidth = Math.max(1.2, 1.35 * dpr);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(dashEndX, y1);
      ctx.arcTo(stemX, y1, stemX, y2, radius);
      ctx.arcTo(stemX, y2, dashEndX, y2, radius);
      ctx.lineTo(dashEndX, y2);
      ctx.stroke();
      ctx.restore();
      let x = startX + prefixW;
      ctx.fillStyle = hostColor;
      ctx.fillText(userHost, x, y1);
      x += ctx.measureText(userHost).width;
      ctx.fillStyle = accentColor;
      ctx.fillText(tilde, x, y1);
      x += ctx.measureText(tilde).width;
      ctx.fillStyle = mutedColor;
      ctx.fillText(`${clockSep}${clockStr}`, x, y1);
      let x2 = startX + prefixW;
      ctx.fillStyle = accentColor;
      ctx.fillText(promptGlyph, x2, y2);
      x2 += ctx.measureText(promptGlyph).width;
      if (opts.promptCursorOn) {
        const curW = Math.max(5, Math.round(charW));
        const curH = Math.max(9, Math.round(fontPx * 1.05));
        ctx.fillStyle = accentColor;
        ctx.fillRect(Math.round(x2), Math.round(y2 - curH / 2), curW, curH);
      }
    }
    function paintStaticBadge(width, height, dpr, opts) {
      const alpha = Math.min(1, Math.max(0, opts.idleAlpha));
      if (alpha <= 0.01) return;
      const mainPx = Math.round(13 * dpr);
      const subPx = Math.round(10 * dpr);
      const label = "[ NO SIGNAL // CH-03 ]";
      const subLabel = `STANDBY \xB7 ${opts.clock24}`;
      ctx.font = `${mainPx}px ${FONT_STACK}`;
      const mainW = ctx.measureText(label).width;
      const dotSize = Math.round(5 * dpr);
      const dotGap = Math.round(10 * dpr);
      const padX = Math.round(22 * dpr);
      const padY = Math.round(14 * dpr);
      const boxW = Math.round(mainW + dotSize + dotGap + padX * 2);
      const boxH = Math.round(mainPx + subPx + Math.round(10 * dpr) + padY * 2);
      const usableW = Math.max(boxW + 20 * dpr, width - opts.rightReservePx);
      const boxX = Math.round((usableW - boxW) / 2);
      const boxY = Math.round((height - boxH) / 2);
      const coolRgb = applySaturation([0.66, 0.84, 1], opts.saturation);
      const amberRgb = applySaturation([0.96, 0.64, 0.28], opts.saturation);
      ctx.fillStyle = `rgba(6, 8, 13, ${0.78 * alpha})`;
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeStyle = toCssRgb(coolRgb, 0.36 * alpha);
      ctx.lineWidth = Math.max(1, Math.round(1 * dpr));
      ctx.strokeRect(boxX + 0.5, boxY + 0.5, boxW - 1, boxH - 1);
      const rowY = boxY + padY + Math.round(mainPx * 0.52);
      const rowStartX = boxX + padX;
      ctx.fillStyle = toCssRgb(amberRgb, (opts.promptCursorOn ? 0.95 : 0.28) * alpha);
      ctx.beginPath();
      ctx.arc(rowStartX + dotSize / 2, rowY, dotSize / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillStyle = `rgba(232, 240, 252, ${0.92 * alpha})`;
      ctx.fillText(label, rowStartX + dotSize + dotGap, rowY);
      ctx.font = `${subPx}px ${FONT_STACK}`;
      ctx.textAlign = "center";
      ctx.fillStyle = `rgba(170, 186, 212, ${0.62 * alpha})`;
      ctx.fillText(subLabel, boxX + boxW / 2, boxY + boxH - padY - Math.round(subPx * 0.42));
    }
    function paint(width, height, dpr, rect, hud, opts) {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        lastKey = "";
      }
      const showTrackHud = hud.hasImage && opts.captionStyle !== "off" && rect !== null;
      const isBarMode = showTrackHud && (opts.captionStyle === "bar" || opts.captionStyle === "eqbar");
      const showMiniEq = showTrackHud && opts.captionStyle === "eqbar";
      const showPromptIdle = !hud.hasImage && opts.idleMode === "prompt" && opts.idleAlpha > 0.01;
      const showStaticIdle = !hud.hasImage && opts.idleMode === "static" && opts.idleAlpha > 0.01;
      const eqKey = showMiniEq ? opts.miniEq.map((v) => Math.round(v * 10)).join(",") : "";
      const swatchKey = showTrackHud && opts.captionStyle === "swatches" ? hud.swatches.slice(0, 5).map((c) => c.map((v) => Math.round(v * 255)).join(",")).join(";") : "";
      const textBar = isBarMode ? formatTextProgressBar(hud.progressRatio, BAR_SLOTS) : null;
      const suffix = showTrackHud ? formatCaptionSuffix(hud.title, hud.artist, hud.albumTitle, opts.showAlbumTitle) : "";
      const typed = showTrackHud ? sliceTypewriter(hud.title, hud.artist, opts.captionReveal, suffix) : null;
      let nextKey;
      if (showTrackHud && rect && typed) {
        nextKey = [
          "hud",
          width,
          height,
          dpr,
          `${rect.x},${rect.y},${rect.width},${rect.height}`,
          hud.playing ? "1" : "0",
          opts.hudDimAlpha.toFixed(2),
          `${typed.titleShown}|${typed.artistShown}|${typed.showCursor ? 1 : 0}`,
          textBar ? `${textBar.filled.length}|${hud.clockText}` : `${hud.progressPct}|${hud.clockText}`,
          opts.captionStyle,
          opts.saturation.toFixed(2),
          swatchKey,
          eqKey
        ].join("|");
      } else if (showPromptIdle || showStaticIdle) {
        nextKey = [
          showPromptIdle ? "prompt" : "static",
          width,
          height,
          dpr,
          opts.rightReservePx,
          opts.clock24,
          opts.promptCursorOn ? "1" : "0",
          opts.saturation.toFixed(2),
          opts.idleAlpha.toFixed(2)
        ].join("|");
      } else {
        nextKey = `${width}|${height}|empty`;
      }
      if (nextKey === lastKey) return false;
      lastKey = nextKey;
      ctx.clearRect(0, 0, width, height);
      if (showPromptIdle) {
        paintIdlePrompt(width, height, dpr, opts);
        return true;
      }
      if (showStaticIdle) {
        paintStaticBadge(width, height, dpr, opts);
        return true;
      }
      if (!showTrackHud || !rect || !typed) return true;
      const dimAlpha = Math.min(1, Math.max(0.2, opts.hudDimAlpha));
      const accent = applySaturation(hud.accent, opts.saturation);
      const dotFade = Math.min(1, Math.max(0, (dimAlpha - 0.52) / (1 - 0.52)));
      const fontPx = Math.round(11 * dpr);
      ctx.font = `${fontPx}px ${FONT_STACK}`;
      ctx.textBaseline = "middle";
      const y = rect.y + rect.height + Math.round(16 * dpr);
      const leftX = rect.x;
      const rightX = rect.x + rect.width;
      let rightReserve = 0;
      if (textBar) {
        const bracketOpen = "[";
        const bracketClose = "]";
        const clockSuffix = ` ${hud.clockText}`;
        const fullText = `${bracketOpen}${textBar.filled}${textBar.empty}${bracketClose}${clockSuffix}`;
        const totalW = ctx.measureText(fullText).width;
        const barStartX = rightX - totalW;
        let cursorX2 = barStartX;
        ctx.textAlign = "left";
        ctx.fillStyle = `rgba(182, 190, 210, ${0.52 * dimAlpha})`;
        ctx.fillText(bracketOpen, cursorX2, y);
        cursorX2 += ctx.measureText(bracketOpen).width;
        if (textBar.filled.length > 0) {
          ctx.fillStyle = toCssRgb(accent, 0.92 * dimAlpha);
          ctx.fillText(textBar.filled, cursorX2, y);
          cursorX2 += ctx.measureText(textBar.filled).width;
        }
        if (textBar.empty.length > 0) {
          cursorX2 += ctx.measureText(textBar.empty).width;
        }
        ctx.fillStyle = `rgba(182, 190, 210, ${0.52 * dimAlpha})`;
        ctx.fillText(bracketClose, cursorX2, y);
        cursorX2 += ctx.measureText(bracketClose).width;
        ctx.fillStyle = `rgba(182, 190, 210, ${0.68 * dimAlpha})`;
        ctx.fillText(clockSuffix, cursorX2, y);
        rightReserve = totalW + Math.round(14 * dpr);
        if (showMiniEq) {
          const barW = Math.max(2, Math.round(2.5 * dpr));
          const barGap = Math.max(1.5, Math.round(2 * dpr));
          const eqTotalW = 4 * barW + 3 * barGap;
          const eqX = Math.round(barStartX - Math.round(10 * dpr) - eqTotalW);
          if (eqX > leftX + 80 * dpr) {
            const maxH = Math.max(6, Math.round(fontPx * 0.95));
            const minH = Math.max(2, Math.round(2 * dpr));
            const baseY = Math.round(y + maxH * 0.42);
            for (let i = 0; i < 4; i++) {
              const v = Math.min(1, Math.max(0, opts.miniEq[i]));
              const h = Math.max(minH, Math.round(minH + v * (maxH - minH)));
              ctx.fillStyle = toCssRgb(accent, (0.42 + 0.54 * v) * dimAlpha);
              ctx.fillRect(Math.round(eqX + i * (barW + barGap)), baseY - h, barW, h);
            }
            rightReserve += eqTotalW + Math.round(12 * dpr);
          }
        }
      } else {
        const timeStr = `${hud.progressPct} \xB7 ${hud.clockText}`;
        const timeW = ctx.measureText(timeStr).width;
        ctx.fillStyle = `rgba(182, 190, 210, ${0.68 * dimAlpha})`;
        ctx.textAlign = "right";
        ctx.fillText(timeStr, rightX, y);
        rightReserve = timeW + Math.round(14 * dpr);
        if (opts.captionStyle === "swatches" && hud.swatches.length > 0) {
          const count = Math.min(5, hud.swatches.length);
          const swW = Math.round(10 * dpr);
          const swH = Math.round(6 * dpr);
          const swGap = Math.round(3 * dpr);
          const totalSwW = count * swW + (count - 1) * swGap;
          const startX = rightX - timeW - Math.round(12 * dpr) - totalSwW;
          if (startX > leftX + 80 * dpr) {
            for (let i = 0; i < count; i++) {
              const c = applySaturation(hud.swatches[i], opts.saturation);
              ctx.fillStyle = toCssRgb(c, 0.9 * dimAlpha);
              ctx.fillRect(startX + i * (swW + swGap), y - swH / 2, swW, swH);
            }
            rightReserve += totalSwW + Math.round(14 * dpr);
          }
        }
      }
      const dotR = 2.6 * dpr;
      const dotX = leftX + dotR;
      ctx.fillStyle = toCssRgb(accent, (0.4 + 0.55 * dotFade) * dimAlpha);
      ctx.beginPath();
      ctx.arc(dotX, y, dotR, 0, Math.PI * 2);
      ctx.fill();
      const textX = leftX + dotR * 2 + Math.round(8 * dpr);
      const curReserve = typed.showCursor ? Math.round(8 * dpr) : 0;
      const maxTrackW = Math.max(0, rightX - rightReserve - textX - curReserve);
      ctx.textAlign = "left";
      const titleShown = truncateText(ctx, typed.titleShown, maxTrackW);
      ctx.fillStyle = `rgba(236, 240, 248, ${0.92 * dimAlpha})`;
      ctx.fillText(titleShown, textX, y);
      let cursorX = textX + ctx.measureText(titleShown).width;
      if (typed.artistShown && titleShown === typed.titleShown) {
        const titleW = ctx.measureText(titleShown).width;
        const artistShown = truncateText(ctx, typed.artistShown, maxTrackW - titleW);
        if (artistShown) {
          ctx.fillStyle = `rgba(176, 184, 206, ${0.56 * dimAlpha})`;
          ctx.fillText(artistShown, textX + titleW, y);
          cursorX += ctx.measureText(artistShown).width;
        }
      }
      if (typed.showCursor && maxTrackW > 0) {
        const curW = Math.max(3, Math.round(5.5 * dpr));
        const curH = Math.max(6, Math.round(fontPx * 0.95));
        ctx.fillStyle = toCssRgb(accent, 0.9 * dimAlpha);
        ctx.fillRect(Math.round(cursorX + 2 * dpr), Math.round(y - curH / 2), curW, curH);
      }
      return true;
    }
    return { canvas, paint };
  }

  // src/ascii/postShaders.ts
  var BLOOM_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D u_tex;
uniform sampler2D u_hud;
uniform vec2 u_outSize; // destination FBO size in pixels
uniform vec2 u_dir;     // blur step in UV units (either horizontal or vertical)
uniform int u_extract;  // 1 on first pass to threshold bright ASCII glyphs & HUD

out vec4 outColor;

const float WEIGHTS[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);

vec3 sampleInput(vec2 uv) {
  vec2 clamped = clamp(uv, vec2(0.0), vec2(1.0));
  vec3 c = texture(u_tex, clamped).rgb;
  if (u_extract == 1) {
    vec4 hud = texture(u_hud, clamped);
    c = mix(c, hud.rgb, hud.a);
    float peak = max(max(c.r, c.g), c.b);
    float mask = smoothstep(0.24, 0.82, peak);
    return c * mask;
  }
  return c;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_outSize;
  vec3 sum = sampleInput(uv) * WEIGHTS[0];
  for (int i = 1; i < 5; i++) {
    vec2 offset = u_dir * float(i);
    sum += sampleInput(uv + offset) * WEIGHTS[i];
    sum += sampleInput(uv - offset) * WEIGHTS[i];
  }
  outColor = vec4(sum, 1.0);
}
`;
  var COMPOSITE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D u_ascii; // full-screen Pass 1 scene (ambient wash + centered ASCII)
uniform sampler2D u_hud;   // full-screen in-universe caption + ColorThief swatches
uniform sampler2D u_bloom;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_bloomStrength;
uniform float u_fisheye;
uniform float u_vhs;
uniform vec3 u_bg;

// Part 3: live audio & mouse reactivity
uniform float u_audioBass;
uniform float u_audioEnergy;
uniform float u_audioBeat;
uniform float u_audioStrength;
uniform vec2 u_mouse;

// Experimental Retro TV Overlay (isolated; default 0.0)
uniform float u_tvOverlay;      // 0.0 = off, 1.0 = on
uniform int u_ledState;         // 0 = idle amber, 1 = paused dim, 2 = playing green

out vec4 outColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vhsNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float roundBoxSdf(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  bool tvOn = u_tvOverlay > 0.5;
  vec2 tvCentered = tvOn ? (uv - 0.5) / vec2(0.92, 0.90) * 2.0 : uv * 2.0 - 1.0;
  float r2 = dot(tvCentered, tvCentered);

  // 1. Subtle CRT barrel fisheye + micro bass kick breathe across the display
  float k = u_fisheye * 0.14 + (tvOn ? 0.065 : 0.0) + u_audioBeat * 0.018 * u_audioStrength;
  float breathe = 1.0 - u_audioBeat * 0.008 * u_audioStrength;
  vec2 fishUv = tvCentered * breathe * ((1.0 + k * r2) / (1.0 + k * 0.45)) * 0.5 + 0.5;

  // Curved screen boundary mask so edges outside [0, 1] fall cleanly to u_bg
  vec2 edge = smoothstep(vec2(0.0), vec2(0.008), fishUv) *
              smoothstep(vec2(1.0), vec2(0.992), fishUv);
  float inside = edge.x * edge.y;

  // 2. Subtle VHS horizontal tape wave + rare sweeping crease + bass wave bump
  float vhsAmp = u_vhs * (1.0 + u_audioBass * 0.38 * u_audioStrength);
  float tickTime = floor(u_time * 24.0);
  float wave = (
    sin(fishUv.y * 42.0 + u_time * 3.1) * 0.45 +
    (vhsNoise(vec2(fishUv.y * 85.0, tickTime)) - 0.5)
  ) * 0.0014 * vhsAmp;

  float creaseGate = smoothstep(0.955, 1.0, sin(fishUv.y * 5.0 - u_time * 1.15));
  float crease = (vhsNoise(vec2(fishUv.y * 120.0, floor(u_time * 30.0))) - 0.5) *
                 0.0055 * creaseGate * vhsAmp;

  vec2 sampleUv = vec2(fishUv.x + wave + crease, fishUv.y);

  // 3. Subtle horizontal + radial RGB chromatic fringe + bass kick fringe punch
  float fringe = (0.0008 + 0.0015 * r2) * vhsAmp + u_audioBeat * 0.0016 * u_audioStrength;
  vec3 col;
  vec3 hudCol;
  float hudAlpha;
  if (fringe > 0.00001) {
    col.r = texture(u_ascii, clamp(sampleUv + vec2(fringe, 0.0), 0.0, 1.0)).r;
    col.g = texture(u_ascii, clamp(sampleUv, 0.0, 1.0)).g;
    col.b = texture(u_ascii, clamp(sampleUv - vec2(fringe, 0.0), 0.0, 1.0)).b;

    vec4 hr = texture(u_hud, clamp(sampleUv + vec2(fringe, 0.0), 0.0, 1.0));
    vec4 hg = texture(u_hud, clamp(sampleUv, 0.0, 1.0));
    vec4 hb = texture(u_hud, clamp(sampleUv - vec2(fringe, 0.0), 0.0, 1.0));
    hudCol = vec3(hr.r, hg.g, hb.b);
    hudAlpha = max(hg.a, max(hr.a, hb.a) * 0.65);
  } else {
    col = texture(u_ascii, clamp(sampleUv, 0.0, 1.0)).rgb;
    vec4 h = texture(u_hud, clamp(sampleUv, 0.0, 1.0));
    hudCol = h.rgb;
    hudAlpha = h.a;
  }
  col = mix(col, hudCol, hudAlpha);

  // 4. Phosphor bloom (cached half-res texture covering both ASCII and HUD)
  if (u_bloomStrength > 0.001) {
    vec3 bloom = texture(u_bloom, clamp(fishUv, 0.0, 1.0)).rgb;
    col += bloom * (u_bloomStrength * (0.85 + u_audioEnergy * 0.42 * u_audioStrength));
  }

  // 5. Fine analog film grain + gentle AC beat hum
  if (u_vhs > 0.001) {
    float grain = (hash12(gl_FragCoord.xy + fract(u_time * 60.0) * 173.0) - 0.5) * 0.036 * u_vhs;
    float acBeat = 1.0 + sin(fishUv.y * 11.0 + u_time * 4.2) * 0.015 * u_vhs;
    col = col * acBeat + grain;
  }

  // 6. Subtle glass tube sheen & full-screen edge vignette
  vec2 sheenCenter = vec2(0.16, 0.86) + u_mouse * 0.04;
  float sheenDist = length((fishUv - sheenCenter) * vec2(0.95, 1.8));
  float glassSheen = pow(max(0.0, 1.0 - sheenDist), 3.0) * 0.028 * (0.3 + 0.7 * u_fisheye);
  col += vec3(0.75, 0.85, 1.0) * glassSheen;

  float vigCurve = fishUv.x * fishUv.y * (1.0 - fishUv.x) * (1.0 - fishUv.y) * 16.0;
  float vigAmount = 0.16 + 0.24 * u_fisheye + 0.08 * u_vhs;
  float vig = mix(1.0, pow(clamp(vigCurve, 0.0, 1.0), 0.35), vigAmount);
  col *= vig;

  col = mix(u_bg, max(col, vec3(0.0)), inside);

  // 7. Experimental Retro TV Overlay: rounded glass mask, scanlines, grille, bezel & power LED
  if (tvOn) {
    float aspect = u_resolution.x / max(1.0, u_resolution.y);
    vec2 ap = (uv - 0.5) * vec2(aspect, 1.0);
    vec2 halfBox = vec2(0.455 * aspect, 0.445);
    float cornerR = 0.055;
    float d = roundBoxSdf(ap, halfBox, cornerR);

    // Subtle scanlines & vertical aperture grille inside the CRT glass
    float scanline = 0.90 + 0.10 * sin(gl_FragCoord.y * 3.14159);
    float grille = 0.96 + 0.04 * cos(gl_FragCoord.x * 2.0944);
    col *= scanline * grille;

    // Inner glass corner shadow just inside the bezel lip
    float innerShadow = smoothstep(-0.042, 0.0, d);
    col *= mix(1.0, 0.35, innerShadow);

    // Matte dark vintage monitor bezel outside rounded glass mask
    float bevel = smoothstep(0.0, 0.018, d);
    float bezelGrain = (hash12(gl_FragCoord.xy * 0.5) - 0.5) * 0.014;
    vec3 bezelBase = mix(vec3(0.055, 0.062, 0.080), vec3(0.095, 0.106, 0.132), clamp(uv.y, 0.0, 1.0));
    vec3 bezelCol = (bezelBase + bezelGrain) * mix(0.82, 1.0, bevel);

    // Faint phosphor spill along the inner recessed lip
    float lipRim = exp(-abs(d - 0.005) * 140.0) * 0.18;
    bezelCol += vec3(0.32, 0.40, 0.56) * lipRim;

    // Outer recessed chassis edge line
    float outerEdge = smoothstep(0.036, 0.042, d);
    bezelCol *= mix(1.0, 0.65, outerEdge);

    // Bottom-right status LED on the bezel
    vec2 ledPos = vec2(halfBox.x - 0.065, -halfBox.y - 0.026);
    float ledDist = length(ap - ledPos);
    vec3 ledTint = u_ledState == 2
      ? vec3(0.24, 0.96, 0.48)
      : (u_ledState == 1 ? vec3(0.95, 0.62, 0.18) * 0.55 : vec3(0.95, 0.58, 0.18));
    float ledCore = smoothstep(0.0065, 0.0025, ledDist);
    float ledHalo = exp(-ledDist * 75.0) * 0.48;
    bezelCol += ledTint * (ledCore * 1.15 + ledHalo);

    col = mix(col, bezelCol, smoothstep(-0.003, 0.004, d));
  }

  outColor = vec4(col, 1.0);
}
`;

  // src/ascii/shaders.ts
  var VERTEX_SHADER = `#version 300 es
// Full-screen triangle from gl_VertexID, so no vertex buffer is needed.
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;
  var FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D u_image;      // active cover, mipmapped, row 0 = top
uniform sampler2D u_prevImage;  // outgoing cover for transitions
uniform sampler2D u_atlas;      // glyph strip, alpha = ink, row 0 = top
uniform vec2 u_resolution;      // full viewport size in physical pixels

uniform ivec2 u_coverOrigin;    // bottom-left physical pixel of active ASCII rect
uniform ivec2 u_coverSize;      // width, height of active ASCII rect
uniform int u_hasImage;
uniform float u_coverAlpha;     // 1.0 playing, 0.45 paused
uniform vec2 u_grid;            // cols, rows
uniform vec2 u_imageSize;
uniform float u_expLow;
uniform float u_expHigh;

uniform ivec2 u_prevOrigin;
uniform ivec2 u_prevSize;
uniform int u_hasPrev;
uniform float u_prevAlpha;
uniform vec2 u_prevGrid;
uniform vec2 u_prevImageSize;
uniform float u_prevExpLow;
uniform float u_prevExpHigh;

uniform ivec2 u_cell;           // cell size in physical pixels
uniform int u_glyphCount;
uniform float u_contrast;
uniform float u_blackFloor;
uniform float u_sharpen;
uniform float u_chromaWeight;
uniform float u_saturation;

uniform int u_transMode;        // 0=none, 1=scanline, 3=beam, 4=signal
uniform float u_transProgress;  // 0..1
uniform int u_transKind;        // 0=switch, 1=enter, 2=exit
uniform float u_transSeed;

uniform int u_idleMode;         // 0=off, 1=prompt, 2=torus, 3=scope, 4=static
uniform float u_idleTime;
uniform float u_idleAlpha;
uniform float u_idleCenterX;    // unobstructed horizontal center (0..1)

uniform vec3 u_washA;           // 3 ColorThief ambient phosphor hues
uniform vec3 u_washB;
uniform vec3 u_washC;
uniform float u_washStrength;
uniform vec3 u_bg;

// Part 3: live audio & mouse interactivity
uniform float u_audioBass;
uniform float u_audioMid;
uniform float u_audioTreble;
uniform float u_audioBeat;
uniform float u_audioStrength;
uniform float u_audioTime;
uniform vec2 u_mousePx;         // bottom-up physical pixel position
uniform float u_mouseActive;    // 0..1 when Mouse Spotlight is enabled

out vec4 outColor;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const float LIFT = 0.6;
const float DITHER_STRENGTH = 0.65;
const float BAYER[16] = float[16](
   0.0,  8.0,  2.0, 10.0,
  12.0,  4.0, 14.0,  6.0,
   3.0, 11.0,  1.0,  9.0,
  15.0,  7.0, 13.0,  5.0
);

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 sampleCell(sampler2D tex, vec2 cellTop, vec2 grid, float lod) {
  vec2 uv = clamp((cellTop + 0.5) / grid, vec2(0.0), vec2(1.0));
  return textureLod(tex, uv, lod).rgb;
}

// Must match chromaBrightness() in src/ascii/math.ts.
float brightness(vec3 c) {
  float luma = dot(c, LUMA);
  return mix(luma, max(max(c.r, c.g), c.b), u_chromaWeight);
}

vec3 applySat(vec3 c) {
  return clamp(mix(vec3(dot(c, LUMA)), c, u_saturation), 0.0, 1.0);
}

float mouseRadiusPx() {
  return max(110.0, min(u_resolution.x, u_resolution.y) * 0.16);
}

float mouseSpotAt(vec2 px) {
  if (u_mouseActive <= 0.001) return 0.0;
  float r = mouseRadiusPx();
  vec2 d = px - u_mousePx;
  return exp(-dot(d, d) / (r * r * 0.42)) * clamp(u_mouseActive, 0.0, 1.5);
}

// Experimental horizontal phosphor streak & blooming scanline underline under cursor.
float mouseStreakAt(vec2 px) {
  if (u_mouseActive <= 0.001) return 0.0;
  float r = mouseRadiusPx();
  vec2 d = (px - u_mousePx) * vec2(0.42, 1.55);
  return exp(-dot(d, d) / (r * r * 0.48)) * clamp(u_mouseActive, 0.0, 1.5);
}

float mouseUnderlineMask(ivec2 inCell) {
  if (inCell.y == 0) return 1.0;
  if (inCell.y == 1) return 0.42;
  return 0.0;
}

vec3 computeGlobalWash(vec2 uv, vec2 fragPx) {
  float breathe = 1.0 + (u_audioMid * 0.36 + u_audioBass * 0.22) * u_audioStrength;
  float effStrength = u_washStrength * breathe;
  vec3 bgOut = u_bg;
  if (effStrength > 0.001) {
    vec2 centerUv = u_hasImage == 1
      ? (vec2(u_coverOrigin) + 0.5 * vec2(u_coverSize)) / u_resolution
      : (u_hasPrev == 1
          ? (vec2(u_prevOrigin) + 0.5 * vec2(u_prevSize)) / u_resolution
          : vec2(0.5));
    float aspect = u_resolution.x / max(1.0, u_resolution.y);
    vec2 p = (uv - centerUv) * vec2(aspect, 1.0);

    vec2 dA = p - vec2(-0.22,  0.14);
    vec2 dB = p - vec2( 0.24, -0.16);
    float gA = exp(-dot(dA, dA) * 1.9);
    float gB = exp(-dot(dB, dB) * 2.1);
    float gC = exp(-dot(p, p) * 1.05);

    vec3 washRgb = (u_washA * gA * 0.56 + u_washB * gB * 0.52 + u_washC * gC * 0.40) * effStrength;
    washRgb = mix(vec3(dot(washRgb, LUMA)), washRgb, min(u_saturation, 1.35));

    float lsbDither = (hash12(fragPx) - 0.5) / 255.0;
    bgOut = clamp(u_bg + washRgb * 0.26 + lsbDither, 0.0, 1.0);
  }

  float spot = mouseSpotAt(fragPx);
  float streak = mouseStreakAt(fragPx);
  if (spot > 0.001 || streak > 0.001) {
    vec3 halo = mix(vec3(0.05, 0.08, 0.13), u_washA * 0.14, clamp(u_washStrength, 0.0, 1.0));
    bgOut = clamp(bgOut + applySat(halo) * (spot * 0.48 + streak * 0.32), 0.0, 1.0);
  }
  return bgOut;
}

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

float torusSdf(vec3 p, float R, float rTube) {
  vec2 q = vec2(length(p.xz) - R, p.y);
  return length(q) - rTube;
}

vec3 evalIdle(ivec2 px, vec2 uv, vec3 baseBg) {
  if (u_idleMode <= 1 || u_idleAlpha <= 0.001) return baseBg;

  ivec2 cell = px / u_cell;
  ivec2 inCell = px - cell * u_cell;
  vec2 cellCenterPx = (vec2(cell) + 0.5) * vec2(u_cell);
  float spot = mouseSpotAt(cellCenterPx);
  float streak = mouseStreakAt(cellCenterPx);
  float underline = mouseUnderlineMask(inCell) * streak;
  float audioBoost = u_audioBass * u_audioStrength;
  float aspect = u_resolution.x / max(1.0, u_resolution.y);
  vec2 gp = cellCenterPx / u_resolution;

  // Mode 2: 3D ASCII Torus (iconic raymarched SDF donut using active ramp atlas).
  if (u_idleMode == 2) {
    vec2 p2 = (gp - vec2(u_idleCenterX, 0.5)) * vec2(aspect, 1.0) * 2.15;
    vec3 ro = vec3(0.0, 0.0, 2.35);
    vec3 rd = normalize(vec3(p2, -1.65));

    float R = 0.54 + audioBoost * 0.05;
    float rTube = 0.23 + audioBoost * 0.03;
    float spinX = u_idleTime * 0.62 + 0.55;
    float spinY = u_idleTime * 0.39;
    mat2 rx = rot2(spinX);
    mat2 ry = rot2(spinY);

    float t = 0.0;
    bool hit = false;
    vec3 hp = vec3(0.0);
    for (int i = 0; i < 28; i++) {
      vec3 pos = ro + rd * t;
      pos.yz = rx * pos.yz;
      pos.xz = ry * pos.xz;
      float d = torusSdf(pos, R, rTube);
      if (d < 0.006) {
        hit = true;
        hp = pos;
        break;
      }
      t += d;
      if (t > 4.2) break;
    }

    if (!hit) return baseBg;

    vec2 xz = length(hp.xz) > 0.001 ? normalize(hp.xz) : vec2(1.0, 0.0);
    vec3 nLocal = normalize(hp - vec3(xz.x * R, 0.0, xz.y * R));
    // Inverse rotate normal back to camera space for clean key/rim lighting.
    mat2 iry = rot2(-spinY);
    mat2 irx = rot2(-spinX);
    vec3 n = nLocal;
    n.xz = iry * n.xz;
    n.yz = irx * n.yz;

    vec3 lightDir = normalize(vec3(0.55, 0.72, 0.85));
    float diff = max(0.0, dot(n, lightDir));
    float spec = pow(max(0.0, dot(reflect(-lightDir, n), -rd)), 10.0);
    float rim = pow(max(0.0, 1.0 - max(0.0, dot(n, -rd))), 2.2);
    float lit = clamp(0.14 + diff * 0.72 + spec * 0.38 + rim * 0.28 + audioBoost * 0.14 + spot * 0.18, 0.0, 1.0);

    float bayer = (BAYER[(cell.y & 3) * 4 + (cell.x & 3)] + 0.5) / 16.0;
    float steps = float(max(1, u_glyphCount - 1));
    int idx = clamp(int(floor(lit * steps + 0.5 + (bayer - 0.5) * 0.55)), 1, max(1, u_glyphCount - 1));
    float cov = texelFetch(
      u_atlas,
      ivec2(idx * u_cell.x + inCell.x, u_cell.y - 1 - inCell.y),
      0
    ).a;

    vec3 ink = applySat(mix(vec3(0.20, 0.44, 0.82), vec3(0.84, 0.95, 1.0), lit));
    ink = clamp(ink * (1.0 + spot * 0.35 + audioBoost * 0.2), 0.0, 1.0);
    vec3 col = mix(baseBg, ink, clamp(cov * (0.45 + 0.55 * lit) * u_idleAlpha, 0.0, 1.0));
    if (underline > 0.01) {
      col = mix(col, min(ink * 1.25 + vec3(0.12), vec3(1.0)), clamp(underline * 0.58 * u_idleAlpha, 0.0, 1.0));
    }
    return col;
  }

  // Mode 3: ASCII Oscilloscope \u2014 horizontal dual-trace phosphor carrier wave + graticule.
  if (u_idleMode == 3) {
    float xCentered = (gp.x - u_idleCenterX) * 2.0;
    float env = exp(-xCentered * xCentered * 1.15);
    float baseAmp = 0.075 + audioBoost * 0.16;
    float midRipple = u_audioMid * u_audioStrength * 0.08;
    float hiRipple = u_audioTreble * u_audioStrength * 0.045;

    float yWave1 = 0.5 + env * (
      sin(gp.x * 16.0 - u_idleTime * 2.3) * baseAmp +
      sin(gp.x * 34.0 + u_idleTime * 3.7) * midRipple +
      sin(gp.x * 62.0 - u_idleTime * 5.2) * hiRipple
    );
    float yWave2 = 0.5 + env * (
      sin(gp.x * 14.0 - u_idleTime * 1.7 + 1.4) * (baseAmp * 0.62) +
      cos(gp.x * 28.0 - u_idleTime * 2.9) * (midRipple * 0.6)
    );

    float d1 = abs(gp.y - yWave1) * u_resolution.y / float(u_cell.y);
    float d2 = abs(gp.y - yWave2) * u_resolution.y / float(u_cell.y);
    float trace1 = smoothstep(2.4, 0.0, d1);
    float trace2 = smoothstep(1.9, 0.0, d2) * 0.45;
    float signal = clamp(max(trace1, trace2) + spot * 0.12 * trace1, 0.0, 1.0);

    // Faint center CRT graticule line & ticks
    float dAxis = abs(gp.y - 0.5) * u_resolution.y / float(u_cell.y);
    float isAxis = dAxis < 0.5 ? 1.0 : 0.0;
    float isTick = (cell.x % 8 == 0 && dAxis < 1.2) ? 1.0 : 0.0;

    if (signal <= 0.01 && isAxis < 0.5 && isTick < 0.5) return baseBg;

    float val = signal > 0.01 ? signal : (isTick > 0.5 ? 0.24 : 0.14);
    float steps = float(max(1, u_glyphCount - 1));
    int idx = clamp(int(floor(val * steps + 0.5)), 1, max(1, u_glyphCount - 1));
    float cov = texelFetch(
      u_atlas,
      ivec2(idx * u_cell.x + inCell.x, u_cell.y - 1 - inCell.y),
      0
    ).a;

    vec3 ink = signal > 0.01
      ? applySat(mix(vec3(0.18, 0.44, 0.80), vec3(0.80, 0.96, 1.0), trace1))
      : applySat(vec3(0.24, 0.34, 0.48));
    ink = clamp(ink * (1.0 + spot * 0.36 + audioBoost * 0.22), 0.0, 1.0);
    float alpha = signal > 0.01 ? (0.38 + 0.62 * signal) : 0.24;
    vec3 col = mix(baseBg, ink, clamp(cov * alpha * u_idleAlpha, 0.0, 1.0));
    if (underline > 0.01 && signal > 0.05) {
      col = mix(col, min(ink * 1.25 + vec3(0.12), vec3(1.0)), clamp(underline * 0.6 * u_idleAlpha, 0.0, 1.0));
    }
    return col;
  }

  // Mode 4: CRT Standby Static \u2014 moody low-contrast ASCII snow + gentle interference bar.
  float tick = floor(u_idleTime * 18.0);
  float snow = hash12(vec2(cell) + tick * 1.37);
  float bar = smoothstep(0.92, 1.0, sin(uv.y * 5.0 - u_idleTime * 0.85));
  float grainVal = clamp(snow * 0.62 + bar * 0.26 + spot * 0.16, 0.0, 1.0);
  if (grainVal < 0.34) return baseBg;

  float steps = float(max(1, u_glyphCount - 1));
  int idx = clamp(1 + int(floor((grainVal - 0.34) / 0.66 * steps)), 1, max(1, u_glyphCount - 1));
  float cov = texelFetch(
    u_atlas,
    ivec2(idx * u_cell.x + inCell.x, u_cell.y - 1 - inCell.y),
    0
  ).a;
  vec3 snowInk = applySat(mix(vec3(0.22, 0.27, 0.36), vec3(0.56, 0.66, 0.82), bar + spot * 0.45));
  float snowAlpha = (0.14 + 0.20 * grainVal + bar * 0.12 + spot * 0.18) * u_idleAlpha;
  return mix(baseBg, snowInk, clamp(cov * snowAlpha, 0.0, 1.0));
}

vec4 evalCover(
  ivec2 px,
  sampler2D tex,
  ivec2 origin,
  ivec2 size,
  vec2 grid,
  vec2 imgSize,
  float expLow,
  float expHigh,
  float alphaScale,
  float scrambleMix,
  float scrambleTick
) {
  if (
    px.x < origin.x || px.x >= origin.x + size.x ||
    px.y < origin.y || px.y >= origin.y + size.y
  ) {
    return vec4(0.0);
  }

  ivec2 localPx = px - origin;
  ivec2 cell = localPx / u_cell;
  ivec2 inCell = localPx - cell * u_cell;
  vec2 cellCenterPx = vec2(origin) + (vec2(cell) + 0.5) * vec2(u_cell);
  float spot = mouseSpotAt(cellCenterPx);
  vec2 cellTop = vec2(float(cell.x), grid.y - 1.0 - float(cell.y));

  float lod = max(0.0, log2(max(imgSize.x / grid.x, imgSize.y / grid.y)) - 0.5);
  vec3 c = sampleCell(tex, cellTop, grid, lod);
  vec3 blur = 0.25 * (
    sampleCell(tex, cellTop + vec2( 1.0, 0.0), grid, lod) +
    sampleCell(tex, cellTop + vec2(-1.0, 0.0), grid, lod) +
    sampleCell(tex, cellTop + vec2( 0.0, 1.0), grid, lod) +
    sampleCell(tex, cellTop + vec2( 0.0,-1.0), grid, lod)
  );
  c = clamp(c + (c - blur) * u_sharpen, 0.0, 1.0);

  float l = clamp((brightness(c) - expLow) / max(0.05, expHigh - expLow), 0.0, 1.0);
  l = clamp((l - u_blackFloor) / (1.0 - u_blackFloor), 0.0, 1.0);
  if (l > 0.0) {
    float a = pow(l, u_contrast);
    float b = pow(1.0 - l, u_contrast);
    l = a / (a + b);
    // Bass Density Breathe: gently thickens lit glyphs on kicks without lifting black margins.
    l = clamp(l + u_audioBass * 0.14 * u_audioStrength, 0.0, 1.0);
  }
  if (spot > 0.001) {
    l = clamp(l + 0.12 * spot * smoothstep(0.0, 0.12, l + 0.03), 0.0, 1.0);
  }

  float bayer = (BAYER[(cell.y & 3) * 4 + (cell.x & 3)] + 0.5) / 16.0;
  float steps = float(max(1, u_glyphCount - 1));
  int idx = clamp(int(floor(l * steps + 0.5 + (bayer - 0.5) * DITHER_STRENGTH)), 0, u_glyphCount - 1);

  float shimmerBoost = 0.0;
  if (u_audioTreble * u_audioStrength > 0.04 && l > 0.14 && u_glyphCount > 2) {
    float sTick = floor(u_audioTime * 18.0);
    float sRand = hash12(vec2(cell) + sTick * 0.83);
    float gate = (0.02 + 0.06 * u_audioTreble) * u_audioStrength;
    if (sRand < gate) {
      idx = min(u_glyphCount - 1, idx + 1 + (sRand < gate * 0.35 ? 1 : 0));
      shimmerBoost = 0.24 * u_audioTreble * u_audioStrength;
    }
  }

  float flashTint = 0.0;
  if (scrambleMix > 0.01 && u_glyphCount > 1) {
    float cellNoise = hash12(vec2(cell) + scrambleTick * 0.73 + u_transSeed);
    if (cellNoise < scrambleMix && (l > 0.02 || scrambleMix > 0.45)) {
      float randGlyph = hash12(vec2(cell) * 1.7 + scrambleTick * 1.31 + u_transSeed);
      idx = clamp(1 + int(floor(randGlyph * steps)), 0, u_glyphCount - 1);
      flashTint = scrambleMix;
    }
  }

  float coverage = texelFetch(
    u_atlas,
    ivec2(idx * u_cell.x + inCell.x, u_cell.y - 1 - inCell.y),
    0
  ).a;

  vec3 ink = clamp(c / max(expHigh, 0.25), 0.0, 1.0);
  ink = applySat(ink);
  float m = max(max(ink.r, ink.g), ink.b);
  vec3 hue = m > 0.001 ? ink / m : vec3(1.0);
  ink = hue * mix(m, 1.0, LIFT * smoothstep(0.0, 0.85, l));
  if (spot > 0.001) {
    ink = mix(ink, min(ink * 1.38 + vec3(0.08), vec3(1.0)), min(1.0, spot * 0.72));
  }
  if (shimmerBoost > 0.001) {
    ink = clamp(ink + vec3(shimmerBoost), 0.0, 1.0);
  }
  if (flashTint > 0.001) {
    ink = mix(ink, applySat(vec3(0.75, 0.94, 1.0)), flashTint * 0.55);
  }

  float finalCov = coverage;
  float streak = mouseStreakAt(cellCenterPx);
  float underlineMask = mouseUnderlineMask(inCell);
  if (streak > 0.01 && underlineMask > 0.0 && l > 0.03) {
    float uAlpha = underlineMask * streak * smoothstep(0.03, 0.25, l) * 0.72;
    vec3 uCol = mix(ink, vec3(0.84, 0.94, 1.0), 0.35);
    ink = mix(uCol, ink, coverage);
    finalCov = max(coverage, uAlpha);
  }

  return vec4(ink, finalCov * alphaScale);
}

vec4 evalBeamSample(
  ivec2 px,
  sampler2D tex,
  ivec2 origin,
  ivec2 size,
  vec2 grid,
  vec2 imgSize,
  float expLow,
  float expHigh,
  float alphaScale,
  float scaleX,
  float scaleY
) {
  vec2 center = vec2(origin) + 0.5 * vec2(size);
  vec2 rel = vec2(px) - center;
  vec2 warped = center + vec2(rel.x / max(0.015, scaleX), rel.y / max(0.008, scaleY));
  return evalCover(
    ivec2(round(warped)),
    tex,
    origin,
    size,
    grid,
    imgSize,
    expLow,
    expHigh,
    alphaScale,
    0.0,
    0.0
  );
}

vec3 beamLineGlow(ivec2 px, ivec2 origin, ivec2 size, float collapse, float intensity) {
  vec2 center = vec2(origin) + 0.5 * vec2(size);
  vec2 rel = vec2(px) - center;
  float halfW = max(6.0, float(size.x) * 0.5 * (1.0 - 0.88 * pow(collapse, 2.2)));
  float halfH = max(1.5, mix(float(size.y) * 0.08, 2.0, collapse));
  float gx = smoothstep(halfW + 10.0, halfW * 0.4, abs(rel.x));
  float gy = exp(-abs(rel.y) / halfH);
  return applySat(vec3(0.78, 0.93, 1.0)) * gx * gy * intensity;
}

void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec2 uv = gl_FragCoord.xy / u_resolution;
  vec3 wash = computeGlobalWash(uv, gl_FragCoord.xy);
  vec3 backdrop = evalIdle(px, uv, wash);

  bool inTransition = u_transMode > 0 && u_transProgress < 0.9999;

  if (!inTransition) {
    if (u_hasImage == 0) {
      outColor = vec4(backdrop, 1.0);
      return;
    }
    vec4 cov = evalCover(
      px, u_image, u_coverOrigin, u_coverSize, u_grid, u_imageSize,
      u_expLow, u_expHigh, u_coverAlpha, 0.0, 0.0
    );
    outColor = vec4(mix(backdrop, cov.rgb, cov.a), 1.0);
    return;
  }

  // Union bounding box across prev and curr for scanline & decode geometry.
  int minX = u_hasImage == 1 && u_hasPrev == 1
    ? min(u_coverOrigin.x, u_prevOrigin.x)
    : (u_hasImage == 1 ? u_coverOrigin.x : u_prevOrigin.x);
  int maxX = u_hasImage == 1 && u_hasPrev == 1
    ? max(u_coverOrigin.x + u_coverSize.x, u_prevOrigin.x + u_prevSize.x)
    : (u_hasImage == 1 ? u_coverOrigin.x + u_coverSize.x : u_prevOrigin.x + u_prevSize.x);
  int minY = u_hasImage == 1 && u_hasPrev == 1
    ? min(u_coverOrigin.y, u_prevOrigin.y)
    : (u_hasImage == 1 ? u_coverOrigin.y : u_prevOrigin.y);
  int maxY = u_hasImage == 1 && u_hasPrev == 1
    ? max(u_coverOrigin.y + u_coverSize.y, u_prevOrigin.y + u_prevSize.y)
    : (u_hasImage == 1 ? u_coverOrigin.y + u_coverSize.y : u_prevOrigin.y + u_prevSize.y);

  // 1. Scanline Print: left-to-right CRT column sweep with leading glyph scramble & write beam.
  if (u_transMode == 1) {
    float scanX = mix(float(minX), float(maxX), u_transProgress);
    float dist = abs(gl_FragCoord.x - scanX);
    float band = smoothstep(float(u_cell.x) * 3.5, 0.0, dist);
    float tick = floor(u_transProgress * 28.0);
    bool inRows = px.y >= minY && px.y < maxY;

    bool written = gl_FragCoord.x <= scanX;
    vec3 col = backdrop;
    if (written) {
      if (u_hasImage == 1) {
        vec4 dst = evalCover(
          px, u_image, u_coverOrigin, u_coverSize, u_grid, u_imageSize,
          u_expLow, u_expHigh, u_coverAlpha, inRows ? band * 0.85 : 0.0, tick
        );
        col = mix(backdrop, dst.rgb, dst.a);
      }
    } else if (u_hasPrev == 1) {
      vec4 src = evalCover(
        px, u_prevImage, u_prevOrigin, u_prevSize, u_prevGrid, u_prevImageSize,
        u_prevExpLow, u_prevExpHigh, u_prevAlpha, inRows ? band * 0.85 : 0.0, tick
      );
      col = mix(backdrop, src.rgb, src.a);
    }

    if (px.y >= minY - u_cell.y && px.y < maxY + u_cell.y) {
      float edgeEnv = sin(u_transProgress * 3.14159);
      col += applySat(vec3(0.70, 0.92, 1.0)) * band * 0.36 * edgeEnv;
    }
    outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    return;
  }

  // 4. Signal Lock: corrupted-VRAM color & full-ramp scramble with decelerating stutter and late relapses.
  if (u_transMode == 4) {
    bool inCurr = u_hasImage == 1 &&
      px.x >= u_coverOrigin.x && px.x < u_coverOrigin.x + u_coverSize.x &&
      px.y >= u_coverOrigin.y && px.y < u_coverOrigin.y + u_coverSize.y;
    bool inPrev = u_hasPrev == 1 &&
      px.x >= u_prevOrigin.x && px.x < u_prevOrigin.x + u_prevSize.x &&
      px.y >= u_prevOrigin.y && px.y < u_prevOrigin.y + u_prevSize.y;

    if (!inCurr && !inPrev) {
      outColor = vec4(backdrop, 1.0);
      return;
    }

    ivec2 gridOrigin = inCurr ? u_coverOrigin : u_prevOrigin;
    ivec2 localPx = px - gridOrigin;
    ivec2 cell = localPx / u_cell;
    ivec2 inCell = localPx - cell * u_cell;

    vec2 gCell = vec2(cell);
    float cellRand = hash12(gCell + u_transSeed);
    float cellRand2 = hash12(gCell * 1.93 + u_transSeed + 17.3);
    float cellRand3 = hash12(gCell * 0.71 + u_transSeed + 41.9);

    float startTime = cellRand2 * 0.14;
    float lockTime = cellRand > 0.85
      ? 0.78 + ((cellRand - 0.85) / 0.15) * 0.19
      : 0.26 + (cellRand / 0.85) * 0.56;

    if (u_transProgress < startTime) {
      if (inPrev) {
        vec4 src = evalCover(
          px, u_prevImage, u_prevOrigin, u_prevSize, u_prevGrid, u_prevImageSize,
          u_prevExpLow, u_prevExpHigh, u_prevAlpha, 0.0, 0.0
        );
        outColor = vec4(mix(backdrop, src.rgb, src.a), 1.0);
      } else {
        outColor = vec4(backdrop, 1.0);
      }
      return;
    }

    bool hasRelapse = cellRand3 > 0.88 && lockTime < 0.89;
    bool inRelapse = hasRelapse &&
      u_transProgress >= lockTime + 0.03 &&
      u_transProgress < lockTime + 0.09;

    if (u_transProgress < lockTime || inRelapse) {
      float s = clamp((u_transProgress - startTime) / max(0.05, lockTime - startTime), 0.0, 1.0);
      float stutterStep = inRelapse
        ? 99.0 + floor(cellRand2 * 13.0)
        : floor((1.0 - pow(1.0 - s, 2.2)) * 18.0);

      // Exit fades cells out as they drop off toward lockTime.
      if (u_hasImage == 0 && s > 0.65 && hash12(gCell + stutterStep * 0.41 + u_transSeed) < (s - 0.65) / 0.35) {
        outColor = vec4(backdrop, 1.0);
        return;
      }

      float pickPick = hash12(gCell * 1.13 + stutterStep * 0.37 + u_transSeed);
      bool useCurrTex = u_hasImage == 1 && (u_hasPrev == 0 || pickPick < smoothstep(0.1, 0.9, s));

      vec2 vramUv = clamp(
        vec2(
          hash12(gCell * 1.31 + stutterStep * 0.71 + u_transSeed),
          hash12(gCell * 2.17 + stutterStep * 1.19 + u_transSeed)
        ),
        vec2(0.05),
        vec2(0.95)
      );
      vec3 rawCol = useCurrTex
        ? textureLod(u_image, vramUv, 2.0).rgb
        : textureLod(u_prevImage, vramUv, 2.0).rgb;
      float eLow = useCurrTex ? u_expLow : u_prevExpLow;
      float eHigh = useCurrTex ? u_expHigh : u_prevExpHigh;

      float l = clamp((brightness(rawCol) - eLow) / max(0.05, eHigh - eLow), 0.0, 1.0);
      vec3 ink = applySat(clamp(rawCol / max(eHigh, 0.25), 0.0, 1.0));
      float m = max(max(ink.r, ink.g), ink.b);
      vec3 hue = m > 0.001 ? ink / m : vec3(1.0);
      ink = hue * mix(m, 1.0, LIFT * smoothstep(0.0, 0.85, max(l, 0.25)));

      float steps = float(max(1, u_glyphCount - 1));
      float gRand = hash12(gCell * 1.7 + stutterStep * 1.31 + u_transSeed);
      int idx = clamp(1 + int(floor(gRand * steps)), 0, max(0, u_glyphCount - 1));
      float coverage = texelFetch(
        u_atlas,
        ivec2(idx * u_cell.x + inCell.x, u_cell.y - 1 - inCell.y),
        0
      ).a;

      float envAlpha = u_hasImage == 0
        ? u_prevAlpha * (1.0 - smoothstep(0.65, 1.0, s))
        : (u_hasPrev == 0 ? u_coverAlpha * smoothstep(0.0, 0.25, s) : mix(u_prevAlpha, u_coverAlpha, s));

      outColor = vec4(mix(backdrop, ink, coverage * envAlpha), 1.0);
      return;
    }

    // Locked solid into destination (+ brief subtle phosphor click highlight).
    if (inCurr) {
      vec4 dst = evalCover(
        px, u_image, u_coverOrigin, u_coverSize, u_grid, u_imageSize,
        u_expLow, u_expHigh, u_coverAlpha, 0.0, 0.0
      );
      float lockAge = max(0.0, u_transProgress - (hasRelapse ? lockTime + 0.09 : lockTime));
      float clickBoost = exp(-lockAge * 36.0) * 0.16;
      vec3 finalInk = dst.rgb + dst.rgb * clickBoost;
      outColor = vec4(clamp(mix(backdrop, finalInk, dst.a), 0.0, 1.0), 1.0);
    } else {
      outColor = vec4(backdrop, 1.0);
    }
    return;
  }

  // 3. CRT Power Beam: deliberate horizontal phosphor collapse, center dot hold, and expand.
  vec3 col = backdrop;
  if (u_transKind == 0) {
    // Switch: prev collapses to line (0..0.44), center dot hold (0.44..0.56), curr expands (0.56..1)
    if (u_transProgress < 0.44 && u_hasPrev == 1) {
      float t = clamp(u_transProgress / 0.44, 0.0, 1.0);
      float sy = max(0.015, 1.0 - t * t);
      float sx = 1.0 + 0.14 * sin(t * 3.14159) - 0.84 * pow(t, 3.0);
      vec4 s = evalBeamSample(
        px, u_prevImage, u_prevOrigin, u_prevSize, u_prevGrid, u_prevImageSize,
        u_prevExpLow, u_prevExpHigh, u_prevAlpha, sx, sy
      );
      col = mix(backdrop, s.rgb, s.a * (1.0 - 0.35 * t));
      col += beamLineGlow(px, u_prevOrigin, u_prevSize, t, 0.65 * smoothstep(0.15, 0.95, t));
    } else if (u_transProgress > 0.56 && u_hasImage == 1) {
      float t = clamp((u_transProgress - 0.56) / 0.44, 0.0, 1.0);
      float open = smoothstep(0.0, 1.0, t);
      float sy = max(0.015, open * open);
      float sx = 0.20 + 0.80 * smoothstep(0.0, 0.55, t);
      vec4 d = evalBeamSample(
        px, u_image, u_coverOrigin, u_coverSize, u_grid, u_imageSize,
        u_expLow, u_expHigh, u_coverAlpha, sx, sy
      );
      col = mix(backdrop, d.rgb, d.a * smoothstep(0.0, 0.3, t));
      col += beamLineGlow(px, u_coverOrigin, u_coverSize, 1.0 - open, 0.68 * (1.0 - open));
    } else {
      ivec2 midOrigin = u_hasImage == 1 ? u_coverOrigin : u_prevOrigin;
      ivec2 midSize = u_hasImage == 1 ? u_coverSize : u_prevSize;
      float holdPulse = 0.78 + 0.22 * sin(((u_transProgress - 0.44) / 0.12) * 3.14159);
      col += beamLineGlow(px, midOrigin, midSize, 0.985, 0.92 * holdPulse);
    }
  } else if (u_transKind == 1 && u_hasImage == 1) {
    // Enter: open from horizontal CRT beam into new cover
    float t = clamp(u_transProgress, 0.0, 1.0);
    float open = smoothstep(0.0, 1.0, t);
    float sy = max(0.015, open * open);
    float sx = 0.22 + 0.78 * smoothstep(0.0, 0.5, t);
    vec4 d = evalBeamSample(
      px, u_image, u_coverOrigin, u_coverSize, u_grid, u_imageSize,
      u_expLow, u_expHigh, u_coverAlpha, sx, sy
    );
    col = mix(backdrop, d.rgb, d.a * smoothstep(0.0, 0.28, t));
    col += beamLineGlow(px, u_coverOrigin, u_coverSize, 1.0 - open, 0.70 * (1.0 - open));
  } else if (u_transKind == 2 && u_hasPrev == 1) {
    // Exit: collapse outgoing cover into CRT beam and fade into idle
    float t = clamp(u_transProgress, 0.0, 1.0);
    float sy = max(0.012, 1.0 - t * t);
    float sx = 1.0 + 0.12 * sin(t * 3.14159) - 0.88 * pow(t, 2.6);
    float fade = 1.0 - smoothstep(0.72, 1.0, t);
    vec4 s = evalBeamSample(
      px, u_prevImage, u_prevOrigin, u_prevSize, u_prevGrid, u_prevImageSize,
      u_prevExpLow, u_prevExpHigh, u_prevAlpha, sx, sy
    );
    col = mix(backdrop, s.rgb, s.a * fade);
    col += beamLineGlow(px, u_prevOrigin, u_prevSize, t, 0.75 * smoothstep(0.1, 0.7, t) * fade);
  }

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

  // src/ascii/renderer.ts
  var VIEWPORT_FILL = 0.84;
  var DOCK_RESERVED_CSS_PX = 388;
  var CAPTION_RESERVED_CSS_PX = 34;
  var IDLE_FAST_FRAME_MS = 33;
  var IDLE_PROMPT_FRAME_MS = 250;
  var NOOP_RENDERER = {
    setImage() {
    },
    setPalette() {
    },
    setHud() {
    },
    setAudioSamples() {
    },
    setPlaybackState() {
    },
    setDebugOpen() {
    },
    updateSettings() {
    },
    resize() {
    },
    clear() {
    }
  };
  var IDENTITY_EXPOSURE = { low: 0, high: 1 };
  var DEFAULT_ACCENT = [0.42, 0.56, 0.85];
  var TRANS_MODE_ID = {
    none: 0,
    scanline: 1,
    beam: 3,
    signal: 4
  };
  var IDLE_MODE_ID = {
    off: 0,
    prompt: 1,
    torus: 2,
    scope: 3,
    static: 4
  };
  var ASCII_UNIFORMS = [
    "u_image",
    "u_prevImage",
    "u_atlas",
    "u_resolution",
    "u_coverOrigin",
    "u_coverSize",
    "u_hasImage",
    "u_coverAlpha",
    "u_grid",
    "u_imageSize",
    "u_expLow",
    "u_expHigh",
    "u_prevOrigin",
    "u_prevSize",
    "u_hasPrev",
    "u_prevAlpha",
    "u_prevGrid",
    "u_prevImageSize",
    "u_prevExpLow",
    "u_prevExpHigh",
    "u_cell",
    "u_glyphCount",
    "u_contrast",
    "u_blackFloor",
    "u_sharpen",
    "u_chromaWeight",
    "u_saturation",
    "u_transMode",
    "u_transProgress",
    "u_transKind",
    "u_transSeed",
    "u_idleMode",
    "u_idleTime",
    "u_idleAlpha",
    "u_idleCenterX",
    "u_washA",
    "u_washB",
    "u_washC",
    "u_washStrength",
    "u_bg",
    "u_audioBass",
    "u_audioMid",
    "u_audioTreble",
    "u_audioBeat",
    "u_audioStrength",
    "u_audioTime",
    "u_mousePx",
    "u_mouseActive"
  ];
  var BLOOM_UNIFORMS = ["u_tex", "u_hud", "u_outSize", "u_dir", "u_extract"];
  var COMP_UNIFORMS = [
    "u_ascii",
    "u_hud",
    "u_bloom",
    "u_resolution",
    "u_time",
    "u_bloomStrength",
    "u_fisheye",
    "u_vhs",
    "u_bg",
    "u_audioBass",
    "u_audioEnergy",
    "u_audioBeat",
    "u_audioStrength",
    "u_mouse",
    "u_tvOverlay",
    "u_ledState"
  ];
  function compile(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Could not create shader");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(`Shader compile failed: ${gl.getShaderInfoLog(shader)}`);
    }
    return shader;
  }
  function linkProgram(gl, vert, fragSource, uniformNames) {
    const program = gl.createProgram();
    if (!program) throw new Error("Could not create program");
    const frag = compile(gl, gl.FRAGMENT_SHADER, fragSource);
    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    gl.deleteShader(frag);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Program link failed: ${gl.getProgramInfoLog(program)}`);
    }
    const uniforms = {};
    for (const name of uniformNames) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, uniforms };
  }
  function createTarget(gl) {
    const fbo = gl.createFramebuffer();
    const tex = gl.createTexture();
    if (!fbo || !tex) throw new Error("Could not create framebuffer");
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { fbo, tex, width: 0, height: 0 };
  }
  function sizeTarget(gl, target, w, h) {
    if (target.width === w && target.height === h) return;
    target.width = w;
    target.height = h;
    gl.bindTexture(gl.TEXTURE_2D, target.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error("Framebuffer incomplete");
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  function createGlResources(gl) {
    const vert = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const ascii = linkProgram(gl, vert, FRAGMENT_SHADER, ASCII_UNIFORMS);
    const bloom = linkProgram(gl, vert, BLOOM_FRAGMENT_SHADER, BLOOM_UNIFORMS);
    const comp = linkProgram(gl, vert, COMPOSITE_FRAGMENT_SHADER, COMP_UNIFORMS);
    gl.deleteShader(vert);
    const vao = gl.createVertexArray();
    const imageTex = gl.createTexture();
    const prevImageTex = gl.createTexture();
    const atlasTex = gl.createTexture();
    const hudTex = gl.createTexture();
    if (!vao || !imageTex || !prevImageTex || !atlasTex || !hudTex) {
      throw new Error("Could not create GL objects");
    }
    gl.bindTexture(gl.TEXTURE_2D, hudTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return {
      vao,
      imageTex,
      prevImageTex,
      atlasTex,
      hudTex,
      ascii,
      bloom,
      comp,
      fboScene: createTarget(gl),
      fboBloomA: createTarget(gl),
      fboBloomB: createTarget(gl)
    };
  }
  function measureExposure(img) {
    try {
      const size = EXPOSURE_SAMPLE_SIZE;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return IDENTITY_EXPOSURE;
      ctx.drawImage(img, 0, 0, size, size);
      const data = ctx.getImageData(0, 0, size, size).data;
      const values = new Float32Array(size * size);
      for (let i = 0; i < values.length; i++) {
        values[i] = chromaBrightness(
          data[i * 4] / 255,
          data[i * 4 + 1] / 255,
          data[i * 4 + 2] / 255,
          TUNING.chromaWeight
        );
      }
      return computeExposure(values);
    } catch (error) {
      console.error("[ascii] could not measure exposure:", error);
      return IDENTITY_EXPOSURE;
    }
  }
  function lerpRgb(cur, dst, alpha) {
    let moved = false;
    for (let i = 0; i < 3; i++) {
      const diff = dst[i] - cur[i];
      if (Math.abs(diff) > 2e-3) {
        cur[i] += diff * alpha;
        moved = true;
      } else {
        cur[i] = dst[i];
      }
    }
    return moved;
  }
  function createAsciiRenderer(mount, options) {
    mount.dataset.hasImage = "false";
    const canvas = document.createElement("canvas");
    canvas.className = "crt-canvas";
    const glOrNull = canvas.getContext("webgl2", { alpha: false, antialias: false });
    let res;
    try {
      if (!glOrNull) throw new Error("WebGL2 is not available");
      res = createGlResources(glOrNull);
    } catch (error) {
      console.error("[ascii] renderer disabled:", error);
      mount.dataset.status = "unavailable";
      return NOOP_RENDERER;
    }
    const gl = glOrNull;
    mount.appendChild(canvas);
    const hudOverlay = createHudOverlay();
    const settings = { ...DEFAULT_ASCII_SETTINGS };
    let image = null;
    let imageW = 0;
    let imageH = 0;
    let exposure = IDENTITY_EXPOSURE;
    let hasPrev = false;
    let prevW = 0;
    let prevH = 0;
    let prevExposure = IDENTITY_EXPOSURE;
    let prevCoverAlpha = 1;
    let transActive = false;
    let transKind = 0;
    let transMode = "none";
    let transStartMs = 0;
    let transDurationMs = 0;
    let transSeed = 0;
    let captionRevealStartMs = 0;
    let captionTypeActive = false;
    let lastTrackKey = "";
    let atlas = null;
    let atlasStale = true;
    let grid = null;
    let debugOpen = false;
    let playing = false;
    let paused = false;
    let currentWash = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0]
    ];
    let targetWash = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0]
    ];
    let currentWashStrength = 0;
    let targetWashStrength = 0;
    let washTransitioning = false;
    let currentCoverAlpha = 1;
    let targetCoverAlpha = 1;
    let coverAlphaTransitioning = false;
    let paletteSwatches = [];
    let hudAccent = [...DEFAULT_ACCENT];
    let hudState = {
      hasImage: false,
      playing: false,
      paused: false,
      title: "",
      artist: "",
      albumTitle: "",
      progressPct: "t --.--%",
      clockText: "--:-- / --:--",
      progressRatio: 0
    };
    let sceneDirty = true;
    let hudTexDirty = true;
    let bloomDirty = true;
    let rafId = null;
    let drawQueued = false;
    let lastTickMs = performance.now();
    let lastDrawnMs = 0;
    let lastTimeSec = 0;
    let idleTimeSec = 0;
    let audioTimeSec = 0;
    let lastAudioUiMs = 0;
    const audioAnalyzer = createAudioAnalyzer();
    const mouseTracker = createMouseTracker();
    let audioFrame = audioAnalyzer.step(0.016);
    let mouseFrame = mouseTracker.step(performance.now(), 0.016);
    let audioWakePending = false;
    let mouseWakePending = false;
    function dpr() {
      return window.devicePixelRatio || 1;
    }
    function washEnabled() {
      return Boolean(image) && settings.ambientWash > 0;
    }
    function updateWashTarget() {
      const nextStrength = washEnabled() ? settings.ambientWash * (paused ? 0.55 : 1) : 0;
      if (Math.abs(nextStrength - targetWashStrength) > 1e-3) {
        targetWashStrength = nextStrength;
        washTransitioning = true;
      }
    }
    function swapImageHandles() {
      const tmp = res.imageTex;
      res.imageTex = res.prevImageTex;
      res.prevImageTex = tmp;
    }
    function snapshotActiveToPrev() {
      if (!image) return;
      swapImageHandles();
      hasPrev = true;
      prevW = imageW;
      prevH = imageH;
      prevExposure = exposure;
      prevCoverAlpha = currentCoverAlpha;
    }
    function startTransition(kind, now) {
      if (settings.transitionStyle === "none") {
        transActive = false;
        hasPrev = false;
        return;
      }
      transKind = kind;
      transMode = settings.transitionStyle;
      transStartMs = now;
      const durations = TRANSITION_DURATIONS_MS[transMode];
      transDurationMs = kind === 0 ? durations.switch : kind === 1 ? durations.enter : durations.exit;
      transSeed = (transSeed + 1.37) % 97;
      transActive = true;
      sceneDirty = true;
      bloomDirty = true;
    }
    function ensureAtlas() {
      const cellH = Math.max(6, Math.round(settings.cellSize * dpr()));
      if (!atlas || atlas.cellH !== cellH || atlas.rampStyle !== settings.rampStyle) {
        atlas = buildAtlas(cellH, settings.rampStyle);
        atlasStale = true;
        sceneDirty = true;
      }
      if (atlasStale) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, res.atlasTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        atlasStale = false;
      }
      return atlas;
    }
    function uploadImage() {
      if (!image) return;
      imageW = image.naturalWidth;
      imageH = image.naturalHeight;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, res.imageTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    function layout(a) {
      const ratio = dpr();
      const w = Math.max(1, Math.round(window.innerWidth * ratio));
      const h = Math.max(1, Math.round(window.innerHeight * ratio));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        sceneDirty = true;
      }
      sizeTarget(gl, res.fboScene, w, h);
      const bw = Math.max(1, w >> 1);
      const bh = Math.max(1, h >> 1);
      sizeTarget(gl, res.fboBloomA, bw, bh);
      sizeTarget(gl, res.fboBloomB, bw, bh);
      const rightReserve = debugOpen ? Math.round(DOCK_RESERVED_CSS_PX * ratio) : 0;
      const captionReserve = settings.captionStyle !== "off" ? Math.round(CAPTION_RESERVED_CSS_PX * ratio) : 0;
      const prevRect = hasPrev && prevW > 0 && prevH > 0 ? computeCoverRect(
        w,
        h,
        prevW,
        prevH,
        a.cellW,
        a.cellH,
        VIEWPORT_FILL,
        rightReserve,
        captionReserve
      ) : null;
      if (!image) {
        if (grid !== null) {
          grid = null;
          options.onGridChange?.(null);
        }
        return { width: w, height: h, ratio, rightReserve, rect: null, prevRect };
      }
      const rect = computeCoverRect(
        w,
        h,
        imageW,
        imageH,
        a.cellW,
        a.cellH,
        VIEWPORT_FILL,
        rightReserve,
        captionReserve
      );
      if (!grid || grid.cols !== rect.cols || grid.rows !== rect.rows) {
        grid = { cols: rect.cols, rows: rect.rows };
        options.onGridChange?.(grid);
        sceneDirty = true;
      }
      return { width: w, height: h, ratio, rightReserve, rect, prevRect };
    }
    function syncHudTexture(now, w, h, ratio, rightReserve, rect, idleAlpha) {
      let captionReveal = 1;
      if (captionTypeActive && image) {
        const elapsed = Math.max(0, now - captionRevealStartMs);
        if (elapsed >= TYPEWRITER_DURATION_MS) {
          captionTypeActive = false;
        } else {
          captionReveal = elapsed / TYPEWRITER_DURATION_MS;
        }
      }
      const cursorOn = now % 1100 < 700;
      const repainted = hudOverlay.paint(
        w,
        h,
        ratio,
        rect,
        {
          ...hudState,
          hasImage: Boolean(image),
          swatches: paletteSwatches,
          accent: hudAccent
        },
        {
          captionStyle: settings.captionStyle,
          saturation: settings.saturation,
          captionReveal,
          hudDimAlpha: computeHudDimAlpha(currentCoverAlpha),
          idleMode: settings.idleMode,
          idleAlpha,
          promptCursorOn: cursorOn,
          clock24: formatClock24(/* @__PURE__ */ new Date()),
          rightReservePx: rightReserve,
          showAlbumTitle: settings.showAlbumTitle,
          miniEq: [
            audioFrame.bass,
            audioFrame.mid,
            Math.min(1, 0.5 * (audioFrame.mid + audioFrame.treble)),
            audioFrame.treble
          ]
        }
      );
      if (repainted || hudTexDirty) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, res.hudTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, hudOverlay.canvas);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        hudTexDirty = false;
        bloomDirty = true;
      }
    }
    function renderScenePass(a, w, h, rightReserve, rect, prevRect, transProgress, idleAlpha) {
      const u = res.ascii.uniforms;
      gl.bindFramebuffer(gl.FRAMEBUFFER, res.fboScene.fbo);
      gl.viewport(0, 0, w, h);
      gl.useProgram(res.ascii.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, res.imageTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, res.atlasTex);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, res.prevImageTex);
      gl.uniform1i(u.u_image, 0);
      gl.uniform1i(u.u_atlas, 1);
      gl.uniform1i(u.u_prevImage, 3);
      gl.uniform2f(u.u_resolution, w, h);
      if (rect) {
        gl.uniform2i(u.u_coverOrigin, rect.x, h - rect.y - rect.height);
        gl.uniform2i(u.u_coverSize, rect.width, rect.height);
        gl.uniform1i(u.u_hasImage, 1);
      } else {
        gl.uniform2i(u.u_coverOrigin, 0, 0);
        gl.uniform2i(u.u_coverSize, 0, 0);
        gl.uniform1i(u.u_hasImage, 0);
      }
      gl.uniform1f(u.u_coverAlpha, currentCoverAlpha);
      gl.uniform2f(u.u_grid, rect ? rect.cols : 1, rect ? rect.rows : 1);
      gl.uniform2f(u.u_imageSize, Math.max(1, imageW), Math.max(1, imageH));
      gl.uniform1f(u.u_expLow, exposure.low);
      gl.uniform1f(u.u_expHigh, exposure.high);
      if (prevRect && hasPrev) {
        gl.uniform2i(u.u_prevOrigin, prevRect.x, h - prevRect.y - prevRect.height);
        gl.uniform2i(u.u_prevSize, prevRect.width, prevRect.height);
        gl.uniform1i(u.u_hasPrev, 1);
      } else {
        gl.uniform2i(u.u_prevOrigin, 0, 0);
        gl.uniform2i(u.u_prevSize, 0, 0);
        gl.uniform1i(u.u_hasPrev, 0);
      }
      gl.uniform1f(u.u_prevAlpha, prevCoverAlpha);
      gl.uniform2f(u.u_prevGrid, prevRect ? prevRect.cols : 1, prevRect ? prevRect.rows : 1);
      gl.uniform2f(u.u_prevImageSize, Math.max(1, prevW), Math.max(1, prevH));
      gl.uniform1f(u.u_prevExpLow, prevExposure.low);
      gl.uniform1f(u.u_prevExpHigh, prevExposure.high);
      gl.uniform2i(u.u_cell, a.cellW, a.cellH);
      gl.uniform1i(u.u_glyphCount, a.glyphCount);
      gl.uniform1f(u.u_contrast, TUNING.contrast);
      gl.uniform1f(u.u_blackFloor, TUNING.blackFloor);
      gl.uniform1f(u.u_sharpen, TUNING.sharpen);
      gl.uniform1f(u.u_chromaWeight, TUNING.chromaWeight);
      gl.uniform1f(u.u_saturation, settings.saturation);
      gl.uniform1i(u.u_transMode, transActive ? TRANS_MODE_ID[transMode] : 0);
      gl.uniform1f(u.u_transProgress, transProgress);
      gl.uniform1i(u.u_transKind, transKind);
      gl.uniform1f(u.u_transSeed, transSeed);
      gl.uniform1i(u.u_idleMode, IDLE_MODE_ID[settings.idleMode]);
      gl.uniform1f(u.u_idleTime, idleTimeSec);
      gl.uniform1f(u.u_idleAlpha, idleAlpha);
      const idleCenterX = Math.max(0.25, (w - rightReserve) * 0.5 / Math.max(1, w));
      gl.uniform1f(u.u_idleCenterX, idleCenterX);
      gl.uniform3f(u.u_washA, ...currentWash[0]);
      gl.uniform3f(u.u_washB, ...currentWash[1]);
      gl.uniform3f(u.u_washC, ...currentWash[2]);
      gl.uniform1f(u.u_washStrength, currentWashStrength);
      gl.uniform3f(u.u_bg, ...BACKGROUND_RGB);
      const effAudio = settings.audioReactivity;
      const effMouse = settings.mouseSpotlight ? mouseFrame.active * 0.75 : 0;
      gl.uniform1f(u.u_audioBass, audioFrame.bass);
      gl.uniform1f(u.u_audioMid, audioFrame.mid);
      gl.uniform1f(u.u_audioTreble, audioFrame.treble);
      gl.uniform1f(u.u_audioBeat, audioFrame.beat);
      gl.uniform1f(u.u_audioStrength, effAudio);
      gl.uniform1f(u.u_audioTime, audioTimeSec);
      gl.uniform2f(u.u_mousePx, mouseFrame.x * w, (1 - mouseFrame.y) * h);
      gl.uniform1f(u.u_mouseActive, effMouse);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      sceneDirty = false;
      bloomDirty = true;
    }
    function runBloomStep(srcTex, dst, dx, dy, extract) {
      const u = res.bloom.uniforms;
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
      gl.viewport(0, 0, dst.width, dst.height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, res.hudTex);
      gl.uniform1i(u.u_tex, 0);
      gl.uniform1i(u.u_hud, 2);
      gl.uniform2f(u.u_outSize, dst.width, dst.height);
      gl.uniform2f(u.u_dir, dx, dy);
      gl.uniform1i(u.u_extract, extract ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function renderBloomPass() {
      const bw = res.fboBloomA.width;
      const bh = res.fboBloomA.height;
      gl.useProgram(res.bloom.program);
      runBloomStep(res.fboScene.tex, res.fboBloomA, 1.25 / bw, 0, true);
      runBloomStep(res.fboBloomA.tex, res.fboBloomB, 0, 1.25 / bh, false);
      runBloomStep(res.fboBloomB.tex, res.fboBloomA, 2.5 / bw, 0, false);
      runBloomStep(res.fboBloomA.tex, res.fboBloomB, 0, 2.5 / bh, false);
      bloomDirty = false;
    }
    function renderCompositePass(w, h, timeSec) {
      const u = res.comp.uniforms;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(res.comp.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, res.fboScene.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, res.fboBloomB.tex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, res.hudTex);
      gl.uniform1i(u.u_ascii, 0);
      gl.uniform1i(u.u_bloom, 1);
      gl.uniform1i(u.u_hud, 2);
      gl.uniform2f(u.u_resolution, w, h);
      gl.uniform1f(u.u_time, timeSec);
      gl.uniform1f(u.u_bloomStrength, settings.bloom);
      gl.uniform1f(u.u_fisheye, settings.fisheye);
      gl.uniform1f(u.u_vhs, settings.vhs);
      gl.uniform3f(u.u_bg, ...BACKGROUND_RGB);
      gl.uniform1f(u.u_audioBass, audioFrame.bass);
      gl.uniform1f(u.u_audioEnergy, audioFrame.energy);
      gl.uniform1f(u.u_audioBeat, audioFrame.beat);
      gl.uniform1f(u.u_audioStrength, settings.audioReactivity);
      const spotScale = settings.mouseSpotlight ? mouseFrame.active * 0.75 : 0;
      gl.uniform2f(
        u.u_mouse,
        (mouseFrame.x * 2 - 1) * spotScale,
        ((1 - mouseFrame.y) * 2 - 1) * spotScale
      );
      gl.uniform1f(u.u_tvOverlay, settings.retroTvOverlay ? 1 : 0);
      gl.uniform1i(u.u_ledState, image ? paused ? 1 : 2 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function advanceDampers(dtSec) {
      if (!washTransitioning && !coverAlphaTransitioning) return;
      const alpha = 1 - Math.exp(-Math.min(0.1, Math.max(1e-3, dtSec)) * 5.5);
      if (washTransitioning) {
        let washMoved = false;
        for (let i = 0; i < 3; i++) {
          if (lerpRgb(currentWash[i], targetWash[i], alpha)) washMoved = true;
        }
        const sDiff = targetWashStrength - currentWashStrength;
        if (Math.abs(sDiff) > 2e-3) {
          currentWashStrength += sDiff * alpha;
          washMoved = true;
        } else {
          currentWashStrength = targetWashStrength;
        }
        washTransitioning = washMoved;
      }
      if (coverAlphaTransitioning) {
        const aDiff = targetCoverAlpha - currentCoverAlpha;
        if (Math.abs(aDiff) > 2e-3) {
          currentCoverAlpha += aDiff * alpha;
        } else {
          currentCoverAlpha = targetCoverAlpha;
          coverAlphaTransitioning = false;
        }
      }
      sceneDirty = true;
    }
    function advanceTimeAndTransition(now) {
      const dtSec = Math.min(0.25, Math.max(0, (now - lastTickMs) / 1e3));
      lastTickMs = now;
      const prevAudioActive = audioFrame.active;
      const prevMouseActive = mouseFrame.active > 0;
      audioFrame = audioAnalyzer.step(dtSec);
      mouseFrame = mouseTracker.step(now, dtSec);
      if (audioFrame.active) audioWakePending = false;
      if (mouseFrame.active > 0) mouseWakePending = false;
      if (options.onAudioChange && now - lastAudioUiMs >= 120) {
        lastAudioUiMs = now;
        options.onAudioChange(audioFrame);
      }
      const liveAudio = audioFrame.active && settings.audioReactivity > 0;
      const liveMouse = mouseFrame.active > 0 && settings.mouseSpotlight;
      if (liveAudio) {
        audioTimeSec = (audioTimeSec + dtSec) % 3600;
      }
      if (liveAudio || liveMouse || prevAudioActive !== audioFrame.active || prevMouseActive !== mouseFrame.active > 0) {
        sceneDirty = true;
      }
      if (playing && image && settings.vhs > 0 || transActive || liveAudio || !image && settings.idleMode !== "off" && settings.vhs > 0) {
        lastTimeSec = (lastTimeSec + dtSec) % 3600;
      }
      if (!image || transActive && (transKind === 1 || transKind === 2)) {
        if (settings.idleMode === "torus" || settings.idleMode === "scope" || settings.idleMode === "static") {
          const speedBoost = 1 + (liveAudio ? audioFrame.energy * 1.15 * settings.audioReactivity : 0);
          idleTimeSec = (idleTimeSec + dtSec * speedBoost) % 3600;
          sceneDirty = true;
        }
      }
      let transProgress = 1;
      if (transActive) {
        const raw = (now - transStartMs) / Math.max(1, transDurationMs);
        if (raw >= 1) {
          transActive = false;
          hasPrev = false;
          transProgress = 1;
        } else {
          transProgress = easeInOutCubic(raw);
        }
        sceneDirty = true;
      }
      let idleAlpha = 0;
      if (!image && !transActive) {
        idleAlpha = 1;
      } else if (transActive && transKind === 1) {
        idleAlpha = 1 - transProgress;
      } else if (transActive && transKind === 2) {
        idleAlpha = transProgress;
      }
      return { dtSec, transProgress, idleAlpha };
    }
    function drawFrame() {
      if (gl.isContextLost()) return;
      const now = performance.now();
      lastDrawnMs = now;
      const { dtSec, transProgress, idleAlpha } = advanceTimeAndTransition(now);
      advanceDampers(dtSec);
      gl.bindVertexArray(res.vao);
      const a = ensureAtlas();
      const { width: w, height: h, ratio, rightReserve, rect, prevRect } = layout(a);
      syncHudTexture(now, w, h, ratio, rightReserve, rect, idleAlpha);
      if (sceneDirty) {
        renderScenePass(a, w, h, rightReserve, rect, prevRect, transProgress, idleAlpha);
      }
      if (bloomDirty && settings.bloom > 0) renderBloomPass();
      renderCompositePass(w, h, lastTimeSec);
    }
    function shouldAnimate() {
      if (transActive || captionTypeActive || washTransitioning || coverAlphaTransitioning) return true;
      if ((audioFrame.active || audioWakePending) && (settings.audioReactivity > 0 || settings.captionStyle === "eqbar")) {
        return true;
      }
      if ((mouseFrame.active > 0 || mouseWakePending) && settings.mouseSpotlight) {
        return true;
      }
      if (Boolean(image) && playing && settings.vhs > 0) return true;
      if (!image && settings.idleMode !== "off") return true;
      return false;
    }
    function getMinFrameGapMs() {
      const liveAudio = (audioFrame.active || audioWakePending) && (settings.audioReactivity > 0 || settings.captionStyle === "eqbar");
      const liveMouse = (mouseFrame.active > 0 || mouseWakePending) && settings.mouseSpotlight;
      if (transActive || captionTypeActive || washTransitioning || coverAlphaTransitioning || liveAudio || liveMouse || Boolean(image) && playing) {
        return 0;
      }
      if (!image && settings.idleMode === "prompt" && settings.vhs <= 0) {
        return IDLE_PROMPT_FRAME_MS;
      }
      if (!image && settings.idleMode !== "off") {
        return IDLE_FAST_FRAME_MS;
      }
      return 0;
    }
    function stopLoop() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }
    function syncLoop() {
      if (!shouldAnimate()) {
        stopLoop();
        return;
      }
      if (rafId !== null) return;
      lastTickMs = performance.now();
      const tick = () => {
        const now = performance.now();
        const gap = getMinFrameGapMs();
        if (gap === 0 || now - lastDrawnMs >= gap) {
          drawFrame();
        }
        if (shouldAnimate()) {
          rafId = requestAnimationFrame(tick);
        } else {
          rafId = null;
        }
      };
      rafId = requestAnimationFrame(tick);
    }
    function scheduleDraw() {
      if (shouldAnimate()) {
        syncLoop();
      }
      if (drawQueued) return;
      drawQueued = true;
      requestAnimationFrame(() => {
        drawQueued = false;
        drawFrame();
      });
    }
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      stopLoop();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      try {
        res = createGlResources(gl);
      } catch (error) {
        console.error("[ascii] could not restore the GL context:", error);
        mount.dataset.status = "unavailable";
        return;
      }
      hasPrev = false;
      transActive = false;
      atlasStale = true;
      hudTexDirty = true;
      sceneDirty = true;
      bloomDirty = true;
      uploadImage();
      scheduleDraw();
    });
    bindMouseListeners(mouseTracker, () => {
      if (!settings.mouseSpotlight) return;
      mouseWakePending = true;
      sceneDirty = true;
      scheduleDraw();
    });
    return {
      setImage(img) {
        if (img.naturalWidth === 0 || img.naturalHeight === 0) return;
        const hadCover = Boolean(image);
        if (hadCover) {
          snapshotActiveToPrev();
        }
        const kind = hadCover || hasPrev ? 0 : 1;
        if (!hadCover && !hasPrev) {
          currentCoverAlpha = targetCoverAlpha;
          coverAlphaTransitioning = false;
        }
        image = img;
        exposure = measureExposure(img);
        options.onExposureChange?.(exposure);
        uploadImage();
        updateWashTarget();
        const now = performance.now();
        startTransition(kind, now);
        if (settings.transitionStyle !== "none") {
          captionRevealStartMs = now;
          captionTypeActive = true;
        } else {
          captionTypeActive = false;
        }
        sceneDirty = true;
        bloomDirty = true;
        mount.dataset.hasImage = "true";
        syncLoop();
        scheduleDraw();
      },
      setPalette(dominant, palette, fallbacks = []) {
        targetWash = pickAmbientColors(dominant, palette, fallbacks);
        const allHex = [...dominant ? [dominant] : [], ...palette, ...fallbacks];
        const swatches = [];
        const seen = /* @__PURE__ */ new Set();
        for (const hex of allHex) {
          const key = hex.trim().toLowerCase();
          if (seen.has(key)) continue;
          const rgb = hexToRgb01(key);
          if (!rgb) continue;
          seen.add(key);
          swatches.push(rgb);
          if (swatches.length === 6) break;
        }
        paletteSwatches = swatches;
        hudAccent = targetWash[0] ? [...targetWash[0]] : [...DEFAULT_ACCENT];
        if (currentWashStrength <= 5e-3) {
          currentWash = [[...targetWash[0]], [...targetWash[1]], [...targetWash[2]]];
        }
        if (washEnabled()) {
          washTransitioning = true;
          updateWashTarget();
        }
        syncLoop();
        scheduleDraw();
      },
      setHud(hud) {
        const nextTrackKey = hud.title || hud.artist ? `${hud.title}|${hud.artist}` : "";
        if (nextTrackKey && nextTrackKey !== lastTrackKey) {
          lastTrackKey = nextTrackKey;
          if (settings.transitionStyle !== "none") {
            captionRevealStartMs = performance.now();
            captionTypeActive = true;
          }
        } else if (!nextTrackKey) {
          lastTrackKey = "";
          captionTypeActive = false;
        }
        hudState = { ...hud };
        syncLoop();
        scheduleDraw();
      },
      setAudioSamples(bins) {
        if (settings.audioReactivity <= 0 && settings.captionStyle !== "eqbar") return;
        audioAnalyzer.ingest(bins);
        let hasEnergy = false;
        for (let i = 0; i < bins.length && i < 128; i++) {
          if (Number(bins[i]) > 5e-3) {
            hasEnergy = true;
            break;
          }
        }
        if (hasEnergy) {
          audioWakePending = true;
          syncLoop();
          scheduleDraw();
        }
      },
      setPlaybackState(nextPlaying, nextPaused) {
        if (playing === nextPlaying && paused === nextPaused) return;
        playing = nextPlaying;
        paused = nextPaused;
        targetCoverAlpha = nextPaused ? 0.45 : 1;
        if (Math.abs(targetCoverAlpha - currentCoverAlpha) > 1e-3) {
          coverAlphaTransitioning = true;
        }
        updateWashTarget();
        syncLoop();
        scheduleDraw();
      },
      setDebugOpen(open) {
        if (debugOpen === open) return;
        debugOpen = open;
        sceneDirty = true;
        scheduleDraw();
      },
      updateSettings(patch) {
        const sceneChanged = patch.cellSize !== void 0 && patch.cellSize !== settings.cellSize || patch.saturation !== void 0 && patch.saturation !== settings.saturation || patch.rampStyle !== void 0 && patch.rampStyle !== settings.rampStyle || patch.idleMode !== void 0 && patch.idleMode !== settings.idleMode || patch.captionStyle !== void 0 && patch.captionStyle !== settings.captionStyle || patch.ambientWash !== void 0 && patch.ambientWash !== settings.ambientWash || patch.audioReactivity !== void 0 && patch.audioReactivity !== settings.audioReactivity || patch.mouseSpotlight !== void 0 && patch.mouseSpotlight !== settings.mouseSpotlight || patch.showAlbumTitle !== void 0 && patch.showAlbumTitle !== settings.showAlbumTitle || patch.retroTvOverlay !== void 0 && patch.retroTvOverlay !== settings.retroTvOverlay;
        const bloomTurnedOn = settings.bloom === 0 && (patch.bloom ?? 0) > 0;
        Object.assign(settings, patch);
        if (settings.transitionStyle === "none") {
          transActive = false;
          hasPrev = false;
          captionTypeActive = false;
        }
        if (sceneChanged) sceneDirty = true;
        if (sceneChanged || bloomTurnedOn) bloomDirty = true;
        updateWashTarget();
        syncLoop();
        scheduleDraw();
      },
      resize() {
        sceneDirty = true;
        scheduleDraw();
      },
      clear() {
        const hadActiveImage = Boolean(image);
        const now = performance.now();
        if (hadActiveImage && settings.transitionStyle !== "none") {
          snapshotActiveToPrev();
          currentCoverAlpha = targetCoverAlpha;
          coverAlphaTransitioning = false;
          startTransition(2, now);
        } else if (!hadActiveImage && transActive && transKind === 2) {
        } else {
          hasPrev = false;
          transActive = false;
          currentWashStrength = 0;
          washTransitioning = false;
          currentCoverAlpha = targetCoverAlpha;
          coverAlphaTransitioning = false;
        }
        image = null;
        grid = null;
        paletteSwatches = [];
        hudAccent = [...DEFAULT_ACCENT];
        lastTrackKey = "";
        captionTypeActive = false;
        hudState = {
          hasImage: false,
          playing: false,
          paused: false,
          title: "",
          artist: "",
          albumTitle: "",
          progressPct: "t --.--%",
          clockText: "--:-- / --:--",
          progressRatio: 0
        };
        targetWashStrength = 0;
        if (hasPrev && transActive) {
          washTransitioning = true;
        }
        sceneDirty = true;
        bloomDirty = true;
        mount.dataset.hasImage = "false";
        options.onGridChange?.(null);
        options.onExposureChange?.(null);
        syncLoop();
        scheduleDraw();
      }
    };
  }

  // src/dom.ts
  function requireEl(selector) {
    const el = document.querySelector(selector);
    if (!el) throw new Error(`Missing DOM element: ${selector}`);
    return el;
  }

  // src/controls.ts
  var RAMP_STYLES = [
    "code",
    "classic",
    "minimal",
    "blocks",
    "katakana",
    "binary"
  ];
  var TRANSITION_STYLES = [
    "none",
    "scanline",
    "beam",
    "signal"
  ];
  var IDLE_MODES = ["off", "prompt", "torus", "scope", "static"];
  var CAPTION_STYLES = ["off", "text", "swatches", "bar", "eqbar"];
  var PCT_SLIDERS = [
    ["ambientWash", 150],
    ["saturation", 200],
    ["bloom", 150],
    ["fisheye", 100],
    ["vhs", 100],
    ["audioReactivity", 150]
  ];
  function bindAsciiControls(renderer, stage, initial) {
    const current = { ...initial };
    const readouts = {
      captionStyle: requireEl("#ctl-captionStyle-val"),
      ambientWash: requireEl("#ctl-ambientWash-val"),
      rampStyle: requireEl("#ctl-rampStyle-val"),
      transitionStyle: requireEl("#ctl-transitionStyle-val"),
      idleMode: requireEl("#ctl-idleMode-val"),
      cellSize: requireEl("#ctl-cellSize-val"),
      saturation: requireEl("#ctl-saturation-val"),
      bloom: requireEl("#ctl-bloom-val"),
      fisheye: requireEl("#ctl-fisheye-val"),
      vhs: requireEl("#ctl-vhs-val"),
      audioReactivity: requireEl("#ctl-audioReactivity-val"),
      mouseSpotlight: requireEl("#ctl-mouseSpotlight-val"),
      showAlbumTitle: requireEl("#ctl-showAlbumTitle-val"),
      retroTvOverlay: requireEl("#ctl-retroTvOverlay-val")
    };
    function syncReadouts() {
      readouts.captionStyle.textContent = current.captionStyle;
      readouts.ambientWash.textContent = current.ambientWash.toFixed(2);
      readouts.rampStyle.textContent = current.rampStyle;
      readouts.transitionStyle.textContent = current.transitionStyle;
      readouts.idleMode.textContent = current.idleMode;
      readouts.cellSize.textContent = String(current.cellSize);
      readouts.saturation.textContent = current.saturation.toFixed(2);
      readouts.bloom.textContent = current.bloom.toFixed(2);
      readouts.fisheye.textContent = current.fisheye.toFixed(2);
      readouts.vhs.textContent = current.vhs.toFixed(2);
      readouts.audioReactivity.textContent = current.audioReactivity.toFixed(2);
      readouts.mouseSpotlight.textContent = String(current.mouseSpotlight);
      readouts.showAlbumTitle.textContent = String(current.showAlbumTitle);
      readouts.retroTvOverlay.textContent = String(current.retroTvOverlay);
    }
    stage.dataset.debug = "false";
    syncReadouts();
    window.wallpaperPropertyListener = {
      applyUserProperties(props) {
        const patch = {};
        const cell = Number(props.cellSize?.value);
        if (Number.isFinite(cell) && cell >= 5 && cell <= 20) {
          patch.cellSize = Math.round(cell);
        }
        for (const [key, maxPct] of PCT_SLIDERS) {
          const raw = Number(props[key]?.value);
          if (Number.isFinite(raw)) {
            patch[key] = Math.min(maxPct, Math.max(0, raw)) / 100;
          }
        }
        const ramp = props.rampStyle?.value;
        if (typeof ramp === "string" && RAMP_STYLES.includes(ramp)) {
          patch.rampStyle = ramp;
        }
        const transition = props.transitionStyle?.value;
        if (typeof transition === "string" && TRANSITION_STYLES.includes(transition)) {
          patch.transitionStyle = transition;
        }
        const idle = props.idleMode?.value;
        if (typeof idle === "string" && IDLE_MODES.includes(idle)) {
          patch.idleMode = idle;
        }
        const caption = props.captionStyle?.value;
        if (typeof caption === "string" && CAPTION_STYLES.includes(caption)) {
          patch.captionStyle = caption;
        }
        const spotlight = props.mouseSpotlight?.value;
        if (typeof spotlight === "boolean") {
          patch.mouseSpotlight = spotlight;
        }
        const albumToggle = props.showAlbumTitle?.value;
        if (typeof albumToggle === "boolean") {
          patch.showAlbumTitle = albumToggle;
        }
        const tvOverlay = props.retroTvOverlay?.value;
        if (typeof tvOverlay === "boolean") {
          patch.retroTvOverlay = tvOverlay;
        }
        const debug = props.showDebug?.value;
        if (typeof debug === "boolean") {
          stage.dataset.debug = String(debug);
          renderer.setDebugOpen(debug);
        }
        if (Object.keys(patch).length > 0) {
          Object.assign(current, patch);
          renderer.updateSettings(patch);
          syncReadouts();
        }
      }
    };
  }

  // src/ui.ts
  var HUD_TICK_MIN_MS = 240;
  function displayValue(value) {
    if (value === null || value === "") return "\u2014";
    return String(value);
  }
  function createUI() {
    const stage = requireEl("#stage");
    const coverWrap = requireEl(".cover-wrap");
    const cover = requireEl("#cover");
    const coverRes = requireEl("#cover-res");
    const paletteStrip = requireEl("#colorthief-palette");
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
      audio: requireEl("#dbg-audio"),
      localRes: requireEl("#dbg-local-res"),
      localDominant: requireEl("#dbg-local-dominant"),
      events: requireEl("#dbg-events")
    };
    const gridReadout = requireEl("#ctl-grid");
    const exposureReadout = requireEl("#ctl-exposure-val");
    const ascii = createAsciiRenderer(requireEl("#crt-mount"), {
      onGridChange: (grid) => {
        gridReadout.textContent = grid ? `${grid.cols}\xD7${grid.rows} (${(grid.cols * grid.rows).toLocaleString()})` : "\u2014";
      },
      onExposureChange: (exposure) => {
        exposureReadout.textContent = exposure ? `${exposure.low.toFixed(2)} \u2013 ${exposure.high.toFixed(2)}` : "\u2014";
      },
      onAudioChange: (audio) => {
        debug.audio.textContent = audio.active ? `B:${audio.bass.toFixed(2)} M:${audio.mid.toFixed(2)} T:${audio.treble.toFixed(2)} K:${audio.beat.toFixed(2)}` : "silent";
      }
    });
    bindAsciiControls(ascii, stage, DEFAULT_ASCII_SETTINGS);
    window.addEventListener("resize", () => ascii.resize());
    const colorThief = typeof ColorThief === "function" ? new ColorThief() : null;
    let activeState = null;
    let rafId = null;
    let lastRenderedSrc = "";
    let lastHudSyncMs = 0;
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
      ascii.setPalette(
        state2.local.colorThiefDominant,
        state2.local.colorThiefPalette,
        [
          state2.thumbnail.primaryColor,
          state2.thumbnail.secondaryColor,
          state2.thumbnail.tertiaryColor
        ].filter(Boolean)
      );
      ascii.setImage(cover);
      render(state2);
    }
    cover.addEventListener("load", () => {
      if (activeState && activeState.thumbnail.src) {
        extractFromLoadedCover(activeState);
      }
    });
    function pushTimeline(state2, now) {
      const { position, duration } = state2.timeline;
      let progressPct = "t --.--%";
      let clockText = "--:-- / --:--";
      let progressRatio = 0;
      if (duration > 0) {
        const pos = getLivePosition(state2, now);
        progressRatio = Math.min(1, Math.max(0, pos / duration));
        const pct = progressRatio * 100;
        progressPct = `t ${pct.toFixed(2)}%`;
        clockText = `${formatTime(pos)} / ${formatTime(duration)}`;
        debug.timeline.textContent = `${pos.toFixed(1)}s / ${duration.toFixed(1)}s (raw=${position.toFixed(1)}s)`;
      } else {
        debug.timeline.textContent = `pos=${position}s / dur=${duration}s`;
      }
      const enabled = state2.status.enabled !== false;
      ascii.setHud({
        hasImage: Boolean(state2.thumbnail.src),
        playing: enabled && state2.playback.state === "playing",
        paused: enabled && state2.playback.state === "paused",
        title: state2.properties.title,
        artist: state2.properties.artist || state2.properties.albumArtist,
        albumTitle: state2.properties.albumTitle,
        progressPct,
        clockText,
        progressRatio
      });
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
        pushTimeline(state2, performance.now());
        return;
      }
      if (rafId !== null) return;
      const tick = () => {
        const now = performance.now();
        if (activeState && now - lastHudSyncMs >= HUD_TICK_MIN_MS) {
          lastHudSyncMs = now;
          pushTimeline(activeState, now);
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    }
    function render(state2) {
      activeState = state2;
      const enabled = state2.status.enabled !== false;
      stage.dataset.enabled = String(enabled);
      stage.dataset.state = state2.playback.state;
      ascii.setPlaybackState(
        enabled && state2.playback.state === "playing",
        enabled && state2.playback.state === "paused"
      );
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
          ascii.clear();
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
      debug.events.textContent = state2.debugEvents.join("\n") || "\u2014";
      renderPaletteStrip(state2);
      const now = performance.now();
      lastHudSyncMs = now;
      pushTimeline(state2, now);
      syncTimelineLoop(state2);
    }
    return {
      render,
      onAudio: (bins) => {
        if (activeState) {
          let hasSignal = false;
          for (let i = 0; i < bins.length && i < 128; i++) {
            if (Number(bins[i]) > 5e-3) {
              hasSignal = true;
              break;
            }
          }
          const now = performance.now();
          if (syncTimelineAudio(activeState, hasSignal, now)) {
            pushTimeline(activeState, now);
          }
        }
        ascii.setAudioSamples(bins);
      }
    };
  }

  // src/main.ts
  var state = createInitialState();
  var ui = createUI();
  registerMediaListeners(state, () => ui.render(state));
  registerAudioListener((bins) => ui.onAudio(bins));
  ui.render(state);
})();
