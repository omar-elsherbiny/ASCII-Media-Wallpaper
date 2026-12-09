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

  // src/ascii/config.ts
  var DEFAULT_ASCII_SETTINGS = {
    cellSize: 10,
    contrast: 1.25,
    blackFloor: 0.07,
    saturation: 1.35,
    sharpen: 0.45,
    colorMode: "rgb"
  };
  var COLOR_MODE_INDEX = {
    rgb: 0,
    palette: 1,
    duotone: 2
  };
  var BACKGROUND_RGB = [4 / 255, 4 / 255, 6 / 255];
  var MAX_PALETTE = 8;
  var RAMP_LEVELS = 20;
  var GLYPH_CANDIDATES = " .'`^\",:;Il!i><~+_-?][}{1)(|/\\tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";
  var FONT_STACK = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';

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
  function buildPalette(dominant, palette, max) {
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    const all = dominant ? [dominant, ...palette] : palette;
    for (const hex of all) {
      const key = hex.trim().toLowerCase();
      if (seen.has(key)) continue;
      const rgb = hexToRgb01(key);
      if (!rgb) continue;
      seen.add(key);
      out.push(rgb);
      if (out.length === max) break;
    }
    return out;
  }
  var luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  var brightest = ([r, g, b]) => Math.max(r, g, b);
  var distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  function pickDuotone(colors) {
    if (colors.length === 0) {
      return { dark: [0.2, 0.25, 0.4], light: [1, 1, 1] };
    }
    if (colors.length === 1) {
      const [r, g, b2] = colors[0];
      return { dark: [r * 0.35, g * 0.35, b2 * 0.35], light: colors[0] };
    }
    const visible = colors.filter((c) => brightest(c) >= 0.25);
    const pool = visible.length >= 2 ? visible : colors;
    let best = [pool[0], pool[1]];
    let bestDist = -1;
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        const d = distance(pool[i], pool[j]);
        if (d > bestDist) {
          bestDist = d;
          best = [pool[i], pool[j]];
        }
      }
    }
    const [a, b] = best;
    return luma(a) <= luma(b) ? { dark: a, light: b } : { dark: b, light: a };
  }

  // src/ascii/atlas.ts
  function buildAtlas(cellH) {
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
    const measured = Array.from(new Set(GLYPH_CANDIDATES)).map((ch) => {
      paint(ch);
      const data = sctx.getImageData(0, 0, cellW, cellH).data;
      let sum = 0;
      for (let i = 3; i < data.length; i += 4) sum += data[i];
      return { ch, ink: sum / (255 * cellW * cellH) };
    });
    const ramp = pickEvenRamp(measured, RAMP_LEVELS);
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
      ramp: ramp.map((g) => g.ch).join("")
    };
  }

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

uniform sampler2D u_image;      // cover, mipmapped, row 0 = top of the image
uniform sampler2D u_atlas;      // glyph strip, alpha = ink, row 0 = top of the glyph
uniform ivec2 u_cell;           // cell size in physical pixels
uniform vec2 u_grid;            // cols, rows
uniform vec2 u_imageSize;
uniform int u_glyphCount;
uniform float u_contrast;
uniform float u_blackFloor;
uniform float u_saturation;
uniform float u_sharpen;
uniform int u_colorMode;        // 0 rgb, 1 palette, 2 duotone (see COLOR_MODE_INDEX)
uniform vec3 u_palette[8];
uniform int u_paletteCount;
uniform vec3 u_duoDark;
uniform vec3 u_duoLight;
uniform vec3 u_bg;

out vec4 outColor;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const float LIFT = 0.55;            // raises ink brightness so thin glyphs stay visible
const float DITHER_STRENGTH = 0.75; // in glyph steps
const float BAYER[16] = float[16](
   0.0,  8.0,  2.0, 10.0,
  12.0,  4.0, 14.0,  6.0,
   3.0, 11.0,  1.0,  9.0,
  15.0,  7.0, 13.0,  5.0
);

vec3 sampleCell(vec2 cellTop, float lod) {
  vec2 uv = clamp((cellTop + 0.5) / u_grid, vec2(0.0), vec2(1.0));
  return textureLod(u_image, uv, lod).rgb;
}

vec3 nearestPalette(vec3 c) {
  vec3 best = c;
  float bestDist = 1e9;
  for (int i = 0; i < 8; i++) {
    if (i >= u_paletteCount) break;
    vec3 d = u_palette[i] - c;
    float dist = dot(d, d);
    if (dist < bestDist) { bestDist = dist; best = u_palette[i]; }
  }
  return best;
}

vec3 lift(vec3 c) {
  float m = max(max(c.r, c.g), c.b);
  vec3 hue = m > 0.001 ? c / m : vec3(1.0);
  return hue * mix(m, 1.0, LIFT);
}

void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  ivec2 cell = px / u_cell;               // cell index, bottom-up
  ivec2 inCell = px - cell * u_cell;      // pixel inside the cell, bottom-up
  vec2 cellTop = vec2(float(cell.x), u_grid.y - 1.0 - float(cell.y));

  // Average the cover over one cell using the mip chain, then sharpen with the 4 neighbors.
  float lod = max(0.0, log2(max(u_imageSize.x / u_grid.x, u_imageSize.y / u_grid.y)) - 0.5);
  vec3 c = sampleCell(cellTop, lod);
  vec3 blur = 0.25 * (
    sampleCell(cellTop + vec2( 1.0, 0.0), lod) +
    sampleCell(cellTop + vec2(-1.0, 0.0), lod) +
    sampleCell(cellTop + vec2( 0.0, 1.0), lod) +
    sampleCell(cellTop + vec2( 0.0,-1.0), lod)
  );
  c = clamp(c + (c - blur) * u_sharpen, 0.0, 1.0);

  // Luminance, black floor, then a symmetric S-curve (identity when contrast = 1).
  float luma = dot(c, LUMA);
  float l = clamp((luma - u_blackFloor) / (1.0 - u_blackFloor), 0.0, 1.0);
  if (l > 0.0) {
    float a = pow(l, u_contrast);
    float b = pow(1.0 - l, u_contrast);
    l = a / (a + b);
  }

  // Ordered dithering at cell level removes the banding between glyph steps.
  float bayer = (BAYER[(cell.y & 3) * 4 + (cell.x & 3)] + 0.5) / 16.0;
  float steps = float(u_glyphCount - 1);
  int idx = clamp(int(floor(l * steps + 0.5 + (bayer - 0.5) * DITHER_STRENGTH)), 0, u_glyphCount - 1);

  float coverage = texelFetch(u_atlas, ivec2(idx * u_cell.x + inCell.x, u_cell.y - 1 - inCell.y), 0).a;

  vec3 ink;
  if (u_colorMode == 0) {
    ink = mix(vec3(luma), c, u_saturation);
  } else if (u_colorMode == 1) {
    ink = nearestPalette(c);
  } else {
    ink = mix(u_duoDark, u_duoLight, l);
  }

  outColor = vec4(mix(u_bg, lift(clamp(ink, 0.0, 1.0)), coverage), 1.0);
}
`;

  // src/ascii/renderer.ts
  var NOOP_RENDERER = {
    setImage() {
    },
    setPalette() {
    },
    updateSettings() {
    },
    resize() {
    },
    clear() {
    }
  };
  var UNIFORM_NAMES = [
    "u_image",
    "u_atlas",
    "u_cell",
    "u_grid",
    "u_imageSize",
    "u_glyphCount",
    "u_contrast",
    "u_blackFloor",
    "u_saturation",
    "u_sharpen",
    "u_colorMode",
    "u_palette",
    "u_paletteCount",
    "u_duoDark",
    "u_duoLight",
    "u_bg"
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
  function createGlResources(gl) {
    const program = gl.createProgram();
    if (!program) throw new Error("Could not create program");
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Program link failed: ${gl.getProgramInfoLog(program)}`);
    }
    const vao = gl.createVertexArray();
    const imageTex = gl.createTexture();
    const atlasTex = gl.createTexture();
    if (!vao || !imageTex || !atlasTex) throw new Error("Could not create GL objects");
    const uniforms = {};
    for (const name of UNIFORM_NAMES) uniforms[name] = gl.getUniformLocation(program, name);
    return { program, vao, imageTex, atlasTex, uniforms };
  }
  function createAsciiRenderer(mount, options) {
    mount.dataset.hasImage = "false";
    const canvas = document.createElement("canvas");
    canvas.className = "ascii-canvas";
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
    const settings = { ...DEFAULT_ASCII_SETTINGS };
    const paletteData = new Float32Array(MAX_PALETTE * 3);
    let paletteCount = 0;
    let duotone = pickDuotone([]);
    let image = null;
    let imageW = 0;
    let imageH = 0;
    let atlas = null;
    let atlasStale = true;
    let grid = null;
    let drawQueued = false;
    function dpr() {
      return window.devicePixelRatio || 1;
    }
    function ensureAtlas() {
      const cellH = Math.max(6, Math.round(settings.cellSize * dpr()));
      if (!atlas || atlas.cellH !== cellH) {
        atlas = buildAtlas(cellH);
        atlasStale = true;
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
      const box = options.getMaxBox();
      const next = computeGrid(
        imageW,
        imageH,
        a.cellW,
        a.cellH,
        box.width * ratio,
        box.height * ratio
      );
      const w = next.cols * a.cellW;
      const h = next.rows * a.cellH;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      canvas.style.width = `${w / ratio}px`;
      canvas.style.height = `${h / ratio}px`;
      gl.viewport(0, 0, w, h);
      if (!grid || grid.cols !== next.cols || grid.rows !== next.rows) {
        grid = next;
        options.onGridChange?.(next);
      }
      return next;
    }
    function draw() {
      drawQueued = false;
      if (!image || gl.isContextLost()) return;
      const a = ensureAtlas();
      const g = layout(a);
      const u = res.uniforms;
      gl.useProgram(res.program);
      gl.bindVertexArray(res.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, res.imageTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, res.atlasTex);
      gl.uniform1i(u.u_image, 0);
      gl.uniform1i(u.u_atlas, 1);
      gl.uniform2i(u.u_cell, a.cellW, a.cellH);
      gl.uniform2f(u.u_grid, g.cols, g.rows);
      gl.uniform2f(u.u_imageSize, imageW, imageH);
      gl.uniform1i(u.u_glyphCount, a.glyphCount);
      gl.uniform1f(u.u_contrast, settings.contrast);
      gl.uniform1f(u.u_blackFloor, settings.blackFloor);
      gl.uniform1f(u.u_saturation, settings.saturation);
      gl.uniform1f(u.u_sharpen, settings.sharpen);
      gl.uniform1i(u.u_colorMode, COLOR_MODE_INDEX[settings.colorMode]);
      gl.uniform3fv(u.u_palette, paletteData);
      gl.uniform1i(u.u_paletteCount, paletteCount);
      gl.uniform3f(u.u_duoDark, ...duotone.dark);
      gl.uniform3f(u.u_duoLight, ...duotone.light);
      gl.uniform3f(u.u_bg, ...BACKGROUND_RGB);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function scheduleDraw() {
      if (drawQueued || !image) return;
      drawQueued = true;
      requestAnimationFrame(draw);
    }
    canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => {
      try {
        res = createGlResources(gl);
      } catch (error) {
        console.error("[ascii] could not restore the GL context:", error);
        mount.dataset.status = "unavailable";
        return;
      }
      atlasStale = true;
      uploadImage();
      scheduleDraw();
    });
    return {
      setImage(img) {
        if (img.naturalWidth === 0 || img.naturalHeight === 0) return;
        image = img;
        uploadImage();
        mount.dataset.hasImage = "true";
        scheduleDraw();
      },
      setPalette(dominant, palette) {
        const colors = buildPalette(dominant, palette, MAX_PALETTE);
        paletteData.fill(0);
        colors.forEach((rgb, i) => paletteData.set(rgb, i * 3));
        paletteCount = colors.length;
        duotone = pickDuotone(colors);
        scheduleDraw();
      },
      updateSettings(patch) {
        Object.assign(settings, patch);
        scheduleDraw();
      },
      resize() {
        scheduleDraw();
      },
      clear() {
        image = null;
        grid = null;
        mount.dataset.hasImage = "false";
        options.onGridChange?.(null);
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
  var PCT_KEYS = ["contrast", "blackFloor", "saturation", "sharpen"];
  function bindAsciiControls(renderer, initial) {
    const current = { ...initial };
    const readouts = {
      colorMode: requireEl("#ctl-colorMode-val"),
      cellSize: requireEl("#ctl-cellSize-val"),
      contrast: requireEl("#ctl-contrast-val"),
      blackFloor: requireEl("#ctl-blackFloor-val"),
      saturation: requireEl("#ctl-saturation-val"),
      sharpen: requireEl("#ctl-sharpen-val")
    };
    function syncReadouts() {
      readouts.colorMode.textContent = current.colorMode;
      readouts.cellSize.textContent = String(current.cellSize);
      readouts.contrast.textContent = current.contrast.toFixed(2);
      readouts.blackFloor.textContent = current.blackFloor.toFixed(2);
      readouts.saturation.textContent = current.saturation.toFixed(2);
      readouts.sharpen.textContent = current.sharpen.toFixed(2);
    }
    syncReadouts();
    window.wallpaperPropertyListener = {
      applyUserProperties(props) {
        const patch = {};
        const mode = props.colorMode?.value;
        if (mode === "rgb" || mode === "palette" || mode === "duotone") {
          patch.colorMode = mode;
        }
        const cell = Number(props.cellSize?.value);
        if (Number.isFinite(cell) && cell >= 5 && cell <= 20) {
          patch.cellSize = Math.round(cell);
        }
        for (const key of PCT_KEYS) {
          const raw = Number(props[key]?.value);
          if (Number.isFinite(raw)) patch[key] = raw / 100;
        }
        if (Object.keys(patch).length > 0) {
          Object.assign(current, patch);
          syncReadouts();
          renderer.updateSettings(patch);
        }
      }
    };
  }

  // src/ui.ts
  var DOCK_RESERVED_PX = 392;
  var FRAME_CHROME_PX = 140;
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
    const gridReadout = requireEl("#ctl-grid");
    const ascii = createAsciiRenderer(requireEl("#ascii-mount"), {
      getMaxBox: () => ({
        width: Math.max(320, window.innerWidth - 2 * DOCK_RESERVED_PX),
        height: Math.max(240, window.innerHeight - FRAME_CHROME_PX)
      }),
      onGridChange: (grid) => {
        gridReadout.textContent = grid ? `${grid.cols}\xD7${grid.rows} (${(grid.cols * grid.rows).toLocaleString()})` : "\u2014";
      }
    });
    bindAsciiControls(ascii, DEFAULT_ASCII_SETTINGS);
    window.addEventListener("resize", () => ascii.resize());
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
      ascii.setPalette(state2.local.colorThiefDominant, state2.local.colorThiefPalette);
      ascii.setImage(cover);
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
