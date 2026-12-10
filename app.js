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
    saturation: 1.25,
    rampStyle: "code"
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
    minimal: " .:-=+*#%@"
  };
  var RAMP_LEVELS = {
    code: 20,
    classic: 15,
    minimal: 10
  };
  var FONT_STACK = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';
  var EXPOSURE_SAMPLE_SIZE = 96;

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
uniform float u_expLow;         // per-cover brightness range (see computeExposure)
uniform float u_expHigh;
uniform float u_contrast;       // fixed tuning values from TUNING in config.ts
uniform float u_blackFloor;
uniform float u_sharpen;
uniform float u_chromaWeight;
uniform float u_saturation;     // the only user-facing look control besides cell size and ramp
uniform vec3 u_bg;

out vec4 outColor;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const float LIFT = 0.6;             // how far bright glyphs are pushed toward full brightness
const float DITHER_STRENGTH = 0.65; // in glyph steps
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

// Must match chromaBrightness() in src/ascii/math.ts.
float brightness(vec3 c) {
  float luma = dot(c, LUMA);
  return mix(luma, max(max(c.r, c.g), c.b), u_chromaWeight);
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

  // Stretch this cover's own brightness range to 0..1, then black floor and an S-curve.
  float l = clamp((brightness(c) - u_expLow) / max(0.05, u_expHigh - u_expLow), 0.0, 1.0);
  l = clamp((l - u_blackFloor) / (1.0 - u_blackFloor), 0.0, 1.0);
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

  // Ink color: same exposure gain as the brightness, then saturation, then a lift that
  // grows with brightness so shadows stay moody and highlights pop against the background.
  vec3 ink = clamp(c / max(u_expHigh, 0.25), 0.0, 1.0);
  ink = clamp(mix(vec3(dot(ink, LUMA)), ink, u_saturation), 0.0, 1.0);
  float m = max(max(ink.r, ink.g), ink.b);
  vec3 hue = m > 0.001 ? ink / m : vec3(1.0);
  ink = hue * mix(m, 1.0, LIFT * smoothstep(0.0, 0.85, l));

  outColor = vec4(mix(u_bg, ink, coverage), 1.0);
}
`;

  // src/ascii/renderer.ts
  var NOOP_RENDERER = {
    setImage() {
    },
    updateSettings() {
    },
    resize() {
    },
    clear() {
    }
  };
  var IDENTITY_EXPOSURE = { low: 0, high: 1 };
  var UNIFORM_NAMES = [
    "u_image",
    "u_atlas",
    "u_cell",
    "u_grid",
    "u_imageSize",
    "u_glyphCount",
    "u_expLow",
    "u_expHigh",
    "u_contrast",
    "u_blackFloor",
    "u_sharpen",
    "u_chromaWeight",
    "u_saturation",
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
    let image = null;
    let imageW = 0;
    let imageH = 0;
    let exposure = IDENTITY_EXPOSURE;
    let atlas = null;
    let atlasStale = true;
    let grid = null;
    let drawQueued = false;
    function dpr() {
      return window.devicePixelRatio || 1;
    }
    function ensureAtlas() {
      const cellH = Math.max(6, Math.round(settings.cellSize * dpr()));
      if (!atlas || atlas.cellH !== cellH || atlas.rampStyle !== settings.rampStyle) {
        atlas = buildAtlas(cellH, settings.rampStyle);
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
      gl.uniform1f(u.u_expLow, exposure.low);
      gl.uniform1f(u.u_expHigh, exposure.high);
      gl.uniform1f(u.u_contrast, TUNING.contrast);
      gl.uniform1f(u.u_blackFloor, TUNING.blackFloor);
      gl.uniform1f(u.u_sharpen, TUNING.sharpen);
      gl.uniform1f(u.u_chromaWeight, TUNING.chromaWeight);
      gl.uniform1f(u.u_saturation, settings.saturation);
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
        exposure = measureExposure(img);
        options.onExposureChange?.(exposure);
        uploadImage();
        mount.dataset.hasImage = "true";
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
        options.onExposureChange?.(null);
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
  var RAMP_STYLES = ["code", "classic", "minimal"];
  function bindAsciiControls(renderer, stage, initial) {
    const current = { ...initial };
    const readouts = {
      rampStyle: requireEl("#ctl-rampStyle-val"),
      cellSize: requireEl("#ctl-cellSize-val"),
      saturation: requireEl("#ctl-saturation-val")
    };
    function syncReadouts() {
      readouts.rampStyle.textContent = current.rampStyle;
      readouts.cellSize.textContent = String(current.cellSize);
      readouts.saturation.textContent = current.saturation.toFixed(2);
    }
    stage.dataset.debug = "false";
    stage.dataset.caption = "true";
    syncReadouts();
    window.wallpaperPropertyListener = {
      applyUserProperties(props) {
        const patch = {};
        const cell = Number(props.cellSize?.value);
        if (Number.isFinite(cell) && cell >= 5 && cell <= 20) {
          patch.cellSize = Math.round(cell);
        }
        const saturation = Number(props.saturation?.value);
        if (Number.isFinite(saturation)) {
          patch.saturation = Math.min(2, Math.max(0, saturation / 100));
        }
        const ramp = props.rampStyle?.value;
        if (typeof ramp === "string" && RAMP_STYLES.includes(ramp)) {
          patch.rampStyle = ramp;
        }
        let layoutChanged = false;
        const debug = props.showDebug?.value;
        if (typeof debug === "boolean") {
          stage.dataset.debug = String(debug);
          layoutChanged = true;
        }
        const caption = props.showCaption?.value;
        if (typeof caption === "boolean") {
          stage.dataset.caption = String(caption);
          layoutChanged = true;
        }
        if (Object.keys(patch).length > 0) {
          Object.assign(current, patch);
          renderer.updateSettings(patch);
          syncReadouts();
        }
        if (layoutChanged) renderer.resize();
      }
    };
  }

  // src/ui.ts
  var VIEWPORT_FILL = 0.86;
  var DOCK_RESERVED_PX = 392;
  var CAPTION_RESERVED_PX = 28;
  function displayValue(value) {
    if (value === null || value === "") return "\u2014";
    return String(value);
  }
  function createUI() {
    const root = document.documentElement;
    const stage = requireEl("#stage");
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
    const exposureReadout = requireEl("#ctl-exposure-val");
    const ascii = createAsciiRenderer(requireEl("#ascii-mount"), {
      getMaxBox: () => {
        const debugOn = stage.dataset.debug === "true";
        const captionPx = stage.dataset.caption === "false" ? 0 : CAPTION_RESERVED_PX;
        const width = debugOn ? window.innerWidth - 2 * DOCK_RESERVED_PX : window.innerWidth * VIEWPORT_FILL;
        return {
          width: Math.max(320, width),
          height: Math.max(240, window.innerHeight * VIEWPORT_FILL - captionPx)
        };
      },
      onGridChange: (grid) => {
        gridReadout.textContent = grid ? `${grid.cols}\xD7${grid.rows} (${(grid.cols * grid.rows).toLocaleString()})` : "\u2014";
      },
      onExposureChange: (exposure) => {
        exposureReadout.textContent = exposure ? `${exposure.low.toFixed(2)} \u2013 ${exposure.high.toFixed(2)}` : "\u2014";
      }
    });
    bindAsciiControls(ascii, stage, DEFAULT_ASCII_SETTINGS);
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
