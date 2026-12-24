"use strict";
(() => {
  // src/core.ts
  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
  }
  var VALID_DITHER_MODES = /* @__PURE__ */ new Set([
    "bayer4",
    "bayer2",
    "bayer8",
    "atkinson",
    "halftone",
    "flat"
  ]);
  function applyPalettePreset(current, preset) {
    return {
      ...current,
      inkHex: preset.inkHex,
      paperHex: preset.paperHex,
      accentHex: preset.accentHex,
      bgHex: preset.bgHex ?? current.bgHex
    };
  }
  function sanitizeSettings(raw, fallback) {
    if (!raw || typeof raw !== "object") return { ...fallback };
    const obj = raw;
    const hex = (v, def) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim() : def;
    const num = (v, def, min, max) => typeof v === "number" && Number.isFinite(v) ? clamp(v, min, max) : def;
    const bool = (v, def) => typeof v === "boolean" ? v : def;
    const ditherMode = typeof obj.ditherMode === "string" && VALID_DITHER_MODES.has(obj.ditherMode) ? obj.ditherMode : fallback.ditherMode;
    const aspectMode = obj.aspectMode === "square" || obj.aspectMode === "original" ? obj.aspectMode : fallback.aspectMode;
    const shadowClip = num(obj.shadowClip, fallback.shadowClip, 0, 0.45);
    const highlightClip = Math.max(
      shadowClip + 0.05,
      num(obj.highlightClip, fallback.highlightClip, 0.55, 1)
    );
    return {
      ditherMode,
      aspectMode,
      pixelWidth: Math.round(num(obj.pixelWidth, fallback.pixelWidth, 48, 320)),
      exportSize: [512, 1024, 2048].includes(Number(obj.exportSize)) ? Number(obj.exportSize) : fallback.exportSize,
      inkHex: hex(obj.inkHex, fallback.inkHex),
      paperHex: hex(obj.paperHex, fallback.paperHex),
      useCustomBg: bool(obj.useCustomBg, fallback.useCustomBg),
      bgHex: hex(obj.bgHex, fallback.bgHex),
      accentEnabled: bool(obj.accentEnabled, fallback.accentEnabled),
      accentHex: hex(obj.accentHex, fallback.accentHex),
      accentHueDeg: Math.round(num(obj.accentHueDeg, fallback.accentHueDeg, 0, 359)),
      accentThreshold: num(obj.accentThreshold, fallback.accentThreshold, 0.15, 0.85),
      autoExpose: bool(obj.autoExpose, fallback.autoExpose),
      exposure: num(obj.exposure, fallback.exposure, -0.4, 0.4),
      shadowClip,
      highlightClip,
      contrast: num(obj.contrast, fallback.contrast, 0.6, 2.4),
      sharpen: num(obj.sharpen, fallback.sharpen, 0, 1.5),
      lineartBoost: num(obj.lineartBoost, fallback.lineartBoost, 0, 1),
      chromaWeight: num(obj.chromaWeight, fallback.chromaWeight, 0, 1),
      cutoutEnabled: bool(obj.cutoutEnabled, fallback.cutoutEnabled),
      cutoutThreshold: num(obj.cutoutThreshold, fallback.cutoutThreshold, 0.1, 0.9),
      cutoutSoftness: num(obj.cutoutSoftness, fallback.cutoutSoftness, 0, 0.4),
      paperGrain: num(obj.paperGrain, fallback.paperGrain, 0, 1),
      circlePreview: bool(obj.circlePreview, fallback.circlePreview)
    };
  }
  function hexToRgb01(hex) {
    const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
    if (!match) return [0, 0, 0];
    let digits = match[1];
    if (digits.length === 3) {
      digits = digits.split("").map((d) => d + d).join("");
    }
    const n = parseInt(digits, 16);
    return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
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
    const low = Math.min(0.16, Math.max(0, at(0.04)));
    const high = Math.max(low + MIN_EXPOSURE_SPAN, Math.min(0.97, Math.max(0.32, at(0.97))));
    return { low, high };
  }
  function computeLogicalSize(srcW, srcH, pixelWidth, aspectMode) {
    const w = Math.max(16, Math.min(512, Math.round(pixelWidth)));
    if (aspectMode === "square" || srcW <= 0 || srcH <= 0) {
      return { width: w, height: w };
    }
    const h = Math.max(16, Math.min(512, Math.round(w * srcH / srcW)));
    return { width: w, height: h };
  }
  function computeExportScale(logicalW, logicalH, targetPx) {
    const maxDim = Math.max(1, logicalW, logicalH);
    const safeTarget = Math.max(maxDim, Math.round(targetPx));
    return Math.max(1, Math.round(safeTarget / maxDim));
  }
  function computeCropUvRect(srcW, srcH, logicalW, logicalH, crop) {
    const safeSrcW = Math.max(1, srcW);
    const safeSrcH = Math.max(1, srcH);
    const srcAspect = safeSrcW / safeSrcH;
    const dstAspect = Math.max(1, logicalW) / Math.max(1, logicalH);
    let baseSpanU = 1;
    let baseSpanV = 1;
    if (srcAspect > dstAspect) {
      baseSpanU = dstAspect / srcAspect;
    } else if (srcAspect < dstAspect) {
      baseSpanV = srcAspect / dstAspect;
    }
    const zoom = clamp(crop.zoom, 1, 4);
    const spanU = baseSpanU / zoom;
    const spanV = baseSpanV / zoom;
    const slackU = Math.max(0, 1 - spanU);
    const slackV = Math.max(0, 1 - spanV);
    const panX = clamp(crop.panX, -1, 1);
    const panY = clamp(crop.panY, -1, 1);
    const u0 = clamp((0.5 + 0.5 * panX) * slackU, 0, slackU);
    const v0 = clamp((0.5 - 0.5 * panY) * slackV, 0, slackV);
    return {
      u0,
      v0,
      u1: u0 + spanU,
      v1: v0 + spanV
    };
  }
  function runAtkinsonDither(pass1TopDown, width, height, inkRgb, paperRgb, accentRgb, bgRgb, accentEnabled) {
    const n = width * height;
    const tone = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      tone[i] = pass1TopDown[i * 4] / 255;
    }
    const out = new Uint8Array(n * 4);
    const inkR = Math.round(inkRgb[0] * 255);
    const inkG = Math.round(inkRgb[1] * 255);
    const inkB = Math.round(inkRgb[2] * 255);
    const papR = Math.round(paperRgb[0] * 255);
    const papG = Math.round(paperRgb[1] * 255);
    const papB = Math.round(paperRgb[2] * 255);
    const accR = Math.round(accentRgb[0] * 255);
    const accG = Math.round(accentRgb[1] * 255);
    const accB = Math.round(accentRgb[2] * 255);
    const bgR = Math.round(bgRgb[0] * 255);
    const bgG = Math.round(bgRgb[1] * 255);
    const bgB = Math.round(bgRgb[2] * 255);
    const spread = (x, y, err8) => {
      if (x < 0 || x >= width || y < 0 || y >= height) return;
      const idx = y * width + x;
      if (pass1TopDown[idx * 4 + 2] > 127) return;
      tone[idx] += err8;
    };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const o = idx * 4;
        if (pass1TopDown[o + 2] > 127) {
          out[o] = bgR;
          out[o + 1] = bgG;
          out[o + 2] = bgB;
          out[o + 3] = 255;
          continue;
        }
        const oldVal = clamp(tone[idx], 0, 1);
        const isAccent = accentEnabled && pass1TopDown[o + 1] > 105;
        let quant;
        let r;
        let g;
        let b;
        if (isAccent) {
          if (oldVal < 0.25) {
            quant = 0;
            r = inkR;
            g = inkG;
            b = inkB;
          } else if (oldVal < 0.75) {
            quant = 0.5;
            r = accR;
            g = accG;
            b = accB;
          } else {
            quant = 1;
            r = papR;
            g = papG;
            b = papB;
          }
        } else {
          if (oldVal < 0.5) {
            quant = 0;
            r = inkR;
            g = inkG;
            b = inkB;
          } else {
            quant = 1;
            r = papR;
            g = papG;
            b = papB;
          }
        }
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
        out[o + 3] = 255;
        const err8 = (oldVal - quant) / 8;
        spread(x + 1, y, err8);
        spread(x + 2, y, err8);
        spread(x - 1, y + 1, err8);
        spread(x, y + 1, err8);
        spread(x + 1, y + 1, err8);
        spread(x, y + 2, err8);
      }
    }
    return out;
  }

  // src/shaders.ts
  var FULLSCREEN_VERTEX_SHADER = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;
  var PREPROCESS_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D u_image;
uniform sampler2D u_fgMask;
uniform vec2 u_logicalSize;
uniform vec2 u_srcSize;
uniform vec4 u_cropUv; // (u0, v0, u1, v1)

uniform float u_expLow;
uniform float u_expHigh;
uniform float u_exposure;
uniform float u_shadowClip;
uniform float u_highlightClip;
uniform float u_contrast;
uniform float u_sharpen;
uniform float u_lineartBoost;
uniform float u_chromaWeight;

uniform int u_cutoutEnabled;
uniform float u_cutoutThreshold;
uniform float u_cutoutSoftness;

uniform int u_accentEnabled;
uniform float u_accentHue;       // 0..1
uniform float u_accentThreshold; // saturation threshold

out vec4 outColor;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float brightness(vec3 c) {
  float luma = dot(c, LUMA);
  return mix(luma, max(max(c.r, c.g), c.b), u_chromaWeight);
}

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-6;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

vec2 toSrcUv(vec2 cellUv) {
  return mix(u_cropUv.xy, u_cropUv.zw, clamp(cellUv, vec2(0.0), vec2(1.0)));
}

void main() {
  vec2 cellUv = gl_FragCoord.xy / u_logicalSize;
  vec2 spanUv = u_cropUv.zw - u_cropUv.xy;
  vec2 cellStep = spanUv / u_logicalSize;
  vec2 centerUv = toSrcUv(cellUv);

  float bgMask = 0.0;
  if (u_cutoutEnabled == 1) {
    float fgRaw = texture(u_fgMask, centerUv).r;
    float halfSoft = max(0.004, u_cutoutSoftness * 0.5);
    float fgAlpha = smoothstep(u_cutoutThreshold - halfSoft, u_cutoutThreshold + halfSoft, fgRaw);
    bgMask = 1.0 - fgAlpha;
    if (bgMask > 0.995) {
      outColor = vec4(1.0, 0.0, 1.0, 1.0);
      return;
    }
  }

  vec2 cropSrcPx = spanUv * u_srcSize;
  float lod = max(0.0, log2(max(cropSrcPx.x / u_logicalSize.x, cropSrcPx.y / u_logicalSize.y)) - 0.35);
  float fineLod = max(0.0, lod - 1.35);

  // 5-tap sub-cell sample: average for smooth skin/hair + min brightness to preserve thin anime ink lines.
  vec3 s0 = textureLod(u_image, centerUv, fineLod).rgb;
  vec3 s1 = textureLod(u_image, clamp(centerUv + cellStep * vec2(-0.25, -0.25), u_cropUv.xy, u_cropUv.zw), fineLod).rgb;
  vec3 s2 = textureLod(u_image, clamp(centerUv + cellStep * vec2( 0.25, -0.25), u_cropUv.xy, u_cropUv.zw), fineLod).rgb;
  vec3 s3 = textureLod(u_image, clamp(centerUv + cellStep * vec2(-0.25,  0.25), u_cropUv.xy, u_cropUv.zw), fineLod).rgb;
  vec3 s4 = textureLod(u_image, clamp(centerUv + cellStep * vec2( 0.25,  0.25), u_cropUv.xy, u_cropUv.zw), fineLod).rgb;
  vec3 avgC = (s0 + s1 + s2 + s3 + s4) * 0.2;

  // 4-neighbor unsharp mask (clamped to subject interior when cutout is on so BG never halos edge).
  vec2 uvR = toSrcUv(cellUv + vec2( 1.0,  0.0) / u_logicalSize);
  vec2 uvL = toSrcUv(cellUv + vec2(-1.0,  0.0) / u_logicalSize);
  vec2 uvU = toSrcUv(cellUv + vec2( 0.0,  1.0) / u_logicalSize);
  vec2 uvD = toSrcUv(cellUv + vec2( 0.0, -1.0) / u_logicalSize);
  vec3 cR = (u_cutoutEnabled == 1 && texture(u_fgMask, uvR).r < u_cutoutThreshold) ? avgC : textureLod(u_image, uvR, lod).rgb;
  vec3 cL = (u_cutoutEnabled == 1 && texture(u_fgMask, uvL).r < u_cutoutThreshold) ? avgC : textureLod(u_image, uvL, lod).rgb;
  vec3 cU = (u_cutoutEnabled == 1 && texture(u_fgMask, uvU).r < u_cutoutThreshold) ? avgC : textureLod(u_image, uvU, lod).rgb;
  vec3 cD = (u_cutoutEnabled == 1 && texture(u_fgMask, uvD).r < u_cutoutThreshold) ? avgC : textureLod(u_image, uvD, lod).rgb;
  vec3 blurC = 0.25 * (cR + cL + cU + cD);
  vec3 sharpC = clamp(avgC + (avgC - blurC) * u_sharpen, 0.0, 1.0);

  float span = max(0.05, u_expHigh - u_expLow);
  float normAvg = clamp((brightness(sharpC) - u_expLow) / span, 0.0, 1.0);

  // Preserve thin dark anime strokes (eyelashes, mouth, glasses) via sub-cell min + local dark valley.
  float minSub = min(brightness(s0), min(min(brightness(s1), brightness(s2)), min(brightness(s3), brightness(s4))));
  float normMin = clamp((minSub - u_expLow) / span, 0.0, 1.0);
  float normBlur = clamp((brightness(blurC) - u_expLow) / span, 0.0, 1.0);
  float darkValley = max(0.0, normBlur - normAvg);

  float l = mix(normAvg, min(normAvg, normMin), u_lineartBoost * 0.72);
  l = clamp(l - darkValley * u_lineartBoost * 0.85, 0.0, 1.0);

  // Manual exposure bias + Levels (shadow black floor / highlight white ceiling) + S-curve contrast.
  l = clamp(l + u_exposure, 0.0, 1.0);
  float levelSpan = max(0.05, u_highlightClip - u_shadowClip);
  l = clamp((l - u_shadowClip) / levelSpan, 0.0, 1.0);
  if (l > 0.0 && l < 1.0) {
    float a = pow(l, u_contrast);
    float b = pow(1.0 - l, u_contrast);
    l = a / (a + b);
  }

  // Optional 3rd accent color match (circular hue proximity + saturation + non-black gate).
  float accentMask = 0.0;
  if (u_accentEnabled == 1) {
    vec3 hsv = rgb2hsv(avgC);
    float dh = abs(hsv.x - u_accentHue);
    dh = min(dh, 1.0 - dh);
    float hueOk = 1.0 - smoothstep(0.035, 0.085, dh);
    float satOk = smoothstep(max(0.05, u_accentThreshold - 0.12), u_accentThreshold, hsv.y);
    float valOk = smoothstep(0.14, 0.30, hsv.z);
    accentMask = hueOk * satOk * valOk * (1.0 - bgMask);
  }

  outColor = vec4(l, accentMask, bgMask, 1.0);
}
`;
  var DITHER_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D u_pre;
uniform vec2 u_outSize;     // output FBO pixel size (logicalSize, or 4x logicalSize for halftone)
uniform vec2 u_logicalSize; // Pass 1 logical size
uniform int u_ditherMode;   // 0=bayer2, 1=bayer4, 2=bayer8, 3=halftone, 4=flat
uniform int u_accentEnabled;
uniform vec3 u_ink;
uniform vec3 u_paper;
uniform vec3 u_accent;
uniform vec3 u_bg;

out vec4 outColor;

const float BAYER2[4] = float[4](
  0.0, 2.0,
  3.0, 1.0
);

const float BAYER4[16] = float[16](
   0.0,  8.0,  2.0, 10.0,
  12.0,  4.0, 14.0,  6.0,
   3.0, 11.0,  1.0,  9.0,
  15.0,  7.0, 13.0,  5.0
);

float bayerThreshold(ivec2 p, int mode) {
  if (mode == 0) {
    return (BAYER2[(p.y & 1) * 2 + (p.x & 1)] + 0.5) / 4.0;
  }
  if (mode == 1) {
    return (BAYER4[(p.y & 3) * 4 + (p.x & 3)] + 0.5) / 16.0;
  }
  float hi = BAYER4[((p.y >> 1) & 3) * 4 + ((p.x >> 1) & 3)];
  float lo = BAYER2[(p.y & 1) * 2 + (p.x & 1)];
  return (hi * 4.0 + lo + 0.5) / 64.0;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_outSize;

  // Mode 3: 45-degree Rotated Comic / Manga Halftone Screentone (Ref 3 Makima style)
  if (u_ditherMode == 3) {
    vec4 pre = texture(u_pre, uv);
    float tone = pre.r;
    float accentMask = pre.g;
    float bgMask = pre.b;

    if (bgMask > 0.5) {
      outColor = vec4(u_bg, 1.0);
      return;
    }

    // Rotate 45 degrees; dot cell period = 7.0 subpixels (~75-110 dots across the portrait).
    vec2 p = gl_FragCoord.xy;
    vec2 rot = vec2(p.x + p.y, p.y - p.x) * 0.70710678;
    float period = 7.2;
    vec2 cellF = fract(rot / period) - 0.5;
    float d = length(cellF);

    // Classic dark ink dots on colored paper; merges to solid ink below tone ~0.12.
    float inkRadius = sqrt(max(0.0, 1.0 - tone)) * 0.78;
    bool isInk = d < inkRadius;

    vec3 paperOrAccent = (u_accentEnabled == 1 && accentMask > 0.42) ? u_accent : u_paper;
    vec3 col = isInk ? u_ink : paperOrAccent;
    outColor = vec4(col, 1.0);
    return;
  }

  ivec2 px = ivec2(gl_FragCoord.xy);
  vec4 pre = texelFetch(u_pre, px, 0);
  float tone = pre.r;
  float accentMask = pre.g;
  float bgMask = pre.b;

  // Mode 4: Clean Flat Posterized Pixel Art (Ref 2 Tangerine style, zero dither noise)
  if (u_ditherMode == 4) {
    if (bgMask > 0.5) {
      outColor = vec4(u_bg, 1.0);
      return;
    }
    if (u_accentEnabled == 1 && accentMask > 0.42) {
      vec3 col = tone < 0.28 ? u_ink : (tone > 0.82 ? u_paper : u_accent);
      outColor = vec4(col, 1.0);
      return;
    }
    vec3 col = (tone >= 0.48) ? u_paper : u_ink;
    outColor = vec4(col, 1.0);
    return;
  }

  // Modes 0/1/2: Ordered Bayer 2x2 / 4x4 / 8x8
  ivec2 bayerCoord = ivec2(px.x, int(u_logicalSize.y) - 1 - px.y);
  float t = bayerThreshold(bayerCoord, u_ditherMode);

  if (bgMask > 0.001 && bgMask >= t) {
    outColor = vec4(u_bg, 1.0);
    return;
  }

  vec3 col;
  bool useAccent = u_accentEnabled == 1 && accentMask > (0.35 + (t - 0.5) * 0.35);
  if (useAccent) {
    if (tone < 0.5) {
      col = (tone * 2.0 > t) ? u_accent : u_ink;
    } else {
      col = ((tone - 0.5) * 2.0 > t) ? u_paper : u_accent;
    }
  } else {
    col = (tone > t) ? u_paper : u_ink;
  }

  outColor = vec4(col, 1.0);
}
`;
  var DISPLAY_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D u_tex;
uniform sampler2D u_raw;
uniform vec2 u_viewport;
uniform vec4 u_cropUv;
uniform int u_compareRaw;
uniform int u_circleMask;
uniform float u_paperGrain;

out vec4 outColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_viewport;
  vec3 col;
  if (u_compareRaw == 1) {
    vec2 srcUv = mix(u_cropUv.xy, u_cropUv.zw, uv);
    col = texture(u_raw, srcUv).rgb;
  } else {
    col = texture(u_tex, uv).rgb;
    if (u_paperGrain > 0.001) {
      // Subtle diagonal print fiber + fine tactile paper grain (Ref 4 Rei print feel).
      vec2 gp = uv * 420.0;
      float diag = sin((gp.x * 0.85 + gp.y * 0.52) * 1.9) * 0.5 + 0.5;
      float weave = sin(gp.y * 2.6) * 0.5 + 0.5;
      float grain = hash12(floor(uv * 512.0)) - 0.5;
      float tex = (grain * 0.11 + (diag - 0.5) * 0.045 + (weave - 0.5) * 0.025) * u_paperGrain;
      col = clamp(col + vec3(tex, tex * 0.96, tex * 0.88), 0.0, 1.0);
    }
  }

  if (u_circleMask == 1) {
    vec2 p = uv * 2.0 - 1.0;
    float r = length(p);
    float outside = smoothstep(0.985, 1.005, r);
    float ring = smoothstep(0.014, 0.0, abs(r - 0.992));
    col = mix(col, col * 0.24, outside);
    col = mix(col, vec3(0.92, 0.94, 1.0), ring * 0.65);
  }

  outColor = vec4(col, 1.0);
}
`;

  // src/renderer.ts
  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Could not allocate shader");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(shader) || "Unknown shader compile error";
      gl.deleteShader(shader);
      throw new Error(info);
    }
    return shader;
  }
  function linkProgram(gl, vsSrc, fsSrc) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    const program = gl.createProgram();
    if (!program) throw new Error("Could not allocate program");
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(program) || "Unknown program link error";
      gl.deleteProgram(program);
      throw new Error(info);
    }
    return program;
  }
  function createTexture(gl, filter, wrap = gl.CLAMP_TO_EDGE) {
    const tex = gl.createTexture();
    if (!tex) throw new Error("Could not allocate texture");
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return tex;
  }
  function flipRowsRgba(src, width, height) {
    const rowBytes = width * 4;
    const dst = new Uint8Array(src.length);
    for (let y = 0; y < height; y++) {
      const srcOff = (height - 1 - y) * rowBytes;
      const dstOff = y * rowBytes;
      dst.set(src.subarray(srcOff, srcOff + rowBytes), dstOff);
    }
    return dst;
  }
  var PfpRenderer = class {
    constructor(canvas) {
      this.canvas = canvas;
      this.image = null;
      this.maskSource = null;
      this.maskVersion = 0;
      this.imageId = "";
      this.srcW = 1;
      this.srcH = 1;
      this.preW = 0;
      this.preH = 0;
      this.outW = 0;
      this.outH = 0;
      this.cachedExposureKey = "";
      this.cachedExposure = { low: 0, high: 1 };
      const gl = canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false
      });
      if (!gl) {
        throw new Error("WebGL2 is not available in this browser");
      }
      this.gl = gl;
      this.preProg = linkProgram(gl, FULLSCREEN_VERTEX_SHADER, PREPROCESS_FRAGMENT_SHADER);
      this.ditherProg = linkProgram(gl, FULLSCREEN_VERTEX_SHADER, DITHER_FRAGMENT_SHADER);
      this.displayProg = linkProgram(gl, FULLSCREEN_VERTEX_SHADER, DISPLAY_FRAGMENT_SHADER);
      this.srcTex = createTexture(gl, gl.LINEAR);
      this.fgMaskTex = createTexture(gl, gl.LINEAR);
      this.preTex = createTexture(gl, gl.NEAREST);
      this.outTex = createTexture(gl, gl.NEAREST);
      this.atkinsonTex = createTexture(gl, gl.NEAREST);
      const preFbo = gl.createFramebuffer();
      const outFbo = gl.createFramebuffer();
      if (!preFbo || !outFbo) throw new Error("Could not allocate framebuffers");
      this.preFbo = preFbo;
      this.outFbo = outFbo;
      this.resetMaskTexture();
      this.sampleCanvas = document.createElement("canvas");
      const ctx = this.sampleCanvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("Could not allocate 2D scratch canvas");
      this.sampleCtx = ctx;
      this.maskSampleCanvas = document.createElement("canvas");
      const mctx = this.maskSampleCanvas.getContext("2d", { willReadFrequently: true });
      if (!mctx) throw new Error("Could not allocate mask scratch canvas");
      this.maskSampleCtx = mctx;
    }
    resetMaskTexture() {
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.fgMaskTex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([255, 255, 255, 255])
      );
    }
    setImage(id, img, maskCanvas) {
      const gl = this.gl;
      this.image = img;
      this.imageId = id;
      this.srcW = img.naturalWidth || img.width || 1;
      this.srcH = img.naturalHeight || img.height || 1;
      this.cachedExposureKey = "";
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
      this.setMaskSource(maskCanvas);
    }
    setMaskSource(maskCanvas) {
      this.maskSource = maskCanvas;
      this.maskVersion++;
      this.cachedExposureKey = "";
      if (!maskCanvas) {
        this.resetMaskTexture();
        return;
      }
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.fgMaskTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas);
    }
    getCropUvRect(settings, crop) {
      const { width: logicalW, height: logicalH } = computeLogicalSize(
        this.srcW,
        this.srcH,
        settings.pixelWidth,
        settings.aspectMode
      );
      return computeCropUvRect(this.srcW, this.srcH, logicalW, logicalH, crop);
    }
    ensurePreSize(width, height) {
      if (this.preW === width && this.preH === height) return;
      const gl = this.gl;
      this.preW = width;
      this.preH = height;
      gl.bindTexture(gl.TEXTURE_2D, this.preTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.preFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.preTex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    ensureOutSize(width, height) {
      if (this.outW === width && this.outH === height) return;
      const gl = this.gl;
      this.outW = width;
      this.outH = height;
      gl.bindTexture(gl.TEXTURE_2D, this.outTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.outFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.outTex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    sampleCroppedRgba(source, srcW, srcH, cropUv, w, h, canvas, ctx) {
      canvas.width = w;
      canvas.height = h;
      const sx = cropUv.u0 * srcW;
      const sy = (1 - cropUv.v1) * srcH;
      const sw = (cropUv.u1 - cropUv.u0) * srcW;
      const sh = (cropUv.v1 - cropUv.v0) * srcH;
      ctx.imageSmoothingEnabled = true;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
      return ctx.getImageData(0, 0, w, h).data;
    }
    getExposure(cropUv, chromaWeight, useCutoutMask, cutoutThreshold) {
      const key = `${this.imageId}|${useCutoutMask ? this.maskVersion : -1}|${cutoutThreshold.toFixed(2)}|${cropUv.u0.toFixed(3)},${cropUv.v0.toFixed(3)},${cropUv.u1.toFixed(3)},${cropUv.v1.toFixed(3)}|${chromaWeight.toFixed(2)}`;
      if (key === this.cachedExposureKey) return this.cachedExposure;
      if (!this.image) return { low: 0, high: 1 };
      const side = 96;
      const data = this.sampleCroppedRgba(
        this.image,
        this.srcW,
        this.srcH,
        cropUv,
        side,
        side,
        this.sampleCanvas,
        this.sampleCtx
      );
      let maskData = null;
      if (useCutoutMask && this.maskSource) {
        maskData = this.sampleCroppedRgba(
          this.maskSource,
          this.maskSource.width,
          this.maskSource.height,
          cropUv,
          side,
          side,
          this.maskSampleCanvas,
          this.maskSampleCtx
        );
      }
      const threshByte = Math.round(cutoutThreshold * 255);
      const fgLuma = [];
      const allLuma = new Float32Array(side * side);
      for (let i = 0; i < side * side; i++) {
        const o = i * 4;
        const b = chromaBrightness(data[o] / 255, data[o + 1] / 255, data[o + 2] / 255, chromaWeight);
        allLuma[i] = b;
        if (maskData && maskData[o] >= threshByte) {
          fgLuma.push(b);
        }
      }
      this.cachedExposure = computeExposure(fgLuma.length >= 64 ? fgLuma : allLuma);
      this.cachedExposureKey = key;
      return this.cachedExposure;
    }
    renderPipeline(settings, crop, readBackQuantized) {
      const gl = this.gl;
      const { width: logicalW, height: logicalH } = computeLogicalSize(
        this.srcW,
        this.srcH,
        settings.pixelWidth,
        settings.aspectMode
      );
      const cropUv = computeCropUvRect(this.srcW, this.srcH, logicalW, logicalH, crop);
      const cutoutActive = settings.cutoutEnabled && this.maskSource !== null;
      this.ensurePreSize(logicalW, logicalH);
      const exp = settings.autoExpose ? this.getExposure(cropUv, settings.chromaWeight, cutoutActive, settings.cutoutThreshold) : { low: 0, high: 1 };
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.preFbo);
      gl.viewport(0, 0, logicalW, logicalH);
      gl.useProgram(this.preProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.uniform1i(gl.getUniformLocation(this.preProg, "u_image"), 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.fgMaskTex);
      gl.uniform1i(gl.getUniformLocation(this.preProg, "u_fgMask"), 1);
      gl.uniform2f(gl.getUniformLocation(this.preProg, "u_logicalSize"), logicalW, logicalH);
      gl.uniform2f(gl.getUniformLocation(this.preProg, "u_srcSize"), this.srcW, this.srcH);
      gl.uniform4f(
        gl.getUniformLocation(this.preProg, "u_cropUv"),
        cropUv.u0,
        cropUv.v0,
        cropUv.u1,
        cropUv.v1
      );
      gl.uniform1f(gl.getUniformLocation(this.preProg, "u_expLow"), exp.low);
      gl.uniform1f(gl.getUniformLocation(this.preProg, "u_expHigh"), exp.high);
      gl.uniform1f(gl.getUniformLocation(this.preProg, "u_exposure"), settings.exposure);
      gl.uniform1f(gl.getUniformLocation(this.preProg, "u_shadowClip"), settings.shadowClip);
      gl.uniform1f(gl.getUniformLocation(this.preProg, "u_highlightClip"), settings.highlightClip);
      gl.uniform1f(gl.getUniformLocation(this.preProg, "u_contrast"), settings.contrast);
      gl.uniform1f(gl.getUniformLocation(this.preProg, "u_sharpen"), settings.sharpen);
      gl.uniform1f(gl.getUniformLocation(this.preProg, "u_lineartBoost"), settings.lineartBoost);
      gl.uniform1f(gl.getUniformLocation(this.preProg, "u_chromaWeight"), settings.chromaWeight);
      gl.uniform1i(gl.getUniformLocation(this.preProg, "u_cutoutEnabled"), cutoutActive ? 1 : 0);
      gl.uniform1f(gl.getUniformLocation(this.preProg, "u_cutoutThreshold"), settings.cutoutThreshold);
      gl.uniform1f(gl.getUniformLocation(this.preProg, "u_cutoutSoftness"), settings.cutoutSoftness);
      gl.uniform1i(
        gl.getUniformLocation(this.preProg, "u_accentEnabled"),
        settings.accentEnabled ? 1 : 0
      );
      gl.uniform1f(
        gl.getUniformLocation(this.preProg, "u_accentHue"),
        (settings.accentHueDeg % 360 + 360) % 360 / 360
      );
      gl.uniform1f(
        gl.getUniformLocation(this.preProg, "u_accentThreshold"),
        settings.accentThreshold
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const ink = hexToRgb01(settings.inkHex);
      const paper = hexToRgb01(settings.paperHex);
      const accent = hexToRgb01(settings.accentHex);
      const bg = settings.useCustomBg ? hexToRgb01(settings.bgHex) : paper;
      if (settings.ditherMode === "atkinson") {
        const preRaw = new Uint8Array(logicalW * logicalH * 4);
        gl.readPixels(0, 0, logicalW, logicalH, gl.RGBA, gl.UNSIGNED_BYTE, preRaw);
        const preTopDown = flipRowsRgba(preRaw, logicalW, logicalH);
        const diffused = runAtkinsonDither(
          preTopDown,
          logicalW,
          logicalH,
          ink,
          paper,
          accent,
          bg,
          settings.accentEnabled
        );
        gl.bindTexture(gl.TEXTURE_2D, this.atkinsonTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          logicalW,
          logicalH,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          diffused
        );
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return {
          logicalW,
          logicalH,
          renderW: logicalW,
          renderH: logicalH,
          cropUv,
          tex: this.atkinsonTex,
          pixels: readBackQuantized ? diffused : void 0
        };
      }
      const isHalftone = settings.ditherMode === "halftone";
      const htScale = isHalftone ? Math.max(2, Math.min(4, Math.floor(1024 / Math.max(logicalW, logicalH)))) : 1;
      const renderW = logicalW * htScale;
      const renderH = logicalH * htScale;
      this.ensureOutSize(renderW, renderH);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.outFbo);
      gl.viewport(0, 0, renderW, renderH);
      gl.useProgram(this.ditherProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.preTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, isHalftone ? gl.LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, isHalftone ? gl.LINEAR : gl.NEAREST);
      gl.uniform1i(gl.getUniformLocation(this.ditherProg, "u_pre"), 0);
      gl.uniform2f(gl.getUniformLocation(this.ditherProg, "u_outSize"), renderW, renderH);
      gl.uniform2f(gl.getUniformLocation(this.ditherProg, "u_logicalSize"), logicalW, logicalH);
      const modeMap = {
        bayer2: 0,
        bayer4: 1,
        bayer8: 2,
        halftone: 3,
        flat: 4
      };
      gl.uniform1i(gl.getUniformLocation(this.ditherProg, "u_ditherMode"), modeMap[settings.ditherMode] ?? 1);
      gl.uniform1i(
        gl.getUniformLocation(this.ditherProg, "u_accentEnabled"),
        settings.accentEnabled ? 1 : 0
      );
      gl.uniform3f(gl.getUniformLocation(this.ditherProg, "u_ink"), ink[0], ink[1], ink[2]);
      gl.uniform3f(gl.getUniformLocation(this.ditherProg, "u_paper"), paper[0], paper[1], paper[2]);
      gl.uniform3f(gl.getUniformLocation(this.ditherProg, "u_accent"), accent[0], accent[1], accent[2]);
      gl.uniform3f(gl.getUniformLocation(this.ditherProg, "u_bg"), bg[0], bg[1], bg[2]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      let pixels;
      if (readBackQuantized) {
        const raw = new Uint8Array(renderW * renderH * 4);
        gl.readPixels(0, 0, renderW, renderH, gl.RGBA, gl.UNSIGNED_BYTE, raw);
        pixels = flipRowsRgba(raw, renderW, renderH);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { logicalW, logicalH, renderW, renderH, cropUv, tex: this.outTex, pixels };
    }
    render(settings, crop, compareRaw) {
      if (!this.image) {
        return { logicalW: 0, logicalH: 0, exportW: 0, exportH: 0, scale: 1 };
      }
      const gl = this.gl;
      const { logicalW, logicalH, renderW, renderH, cropUv, tex } = this.renderPipeline(
        settings,
        crop,
        false
      );
      const scale = computeExportScale(renderW, renderH, settings.exportSize);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const stageMax = Math.max(240, Math.min(720, Math.round(this.canvas.parentElement?.clientWidth ?? 640)));
      const stageMaxH = Math.max(240, Math.min(720, Math.round(this.canvas.parentElement?.clientHeight ?? 640)));
      const aspect = logicalW / logicalH;
      let cssW = stageMax;
      let cssH = Math.round(cssW / aspect);
      if (cssH > stageMaxH) {
        cssH = stageMaxH;
        cssW = Math.round(cssH * aspect);
      }
      const physW = Math.max(renderW, Math.round(cssW * dpr));
      const physH = Math.max(renderH, Math.round(cssH * dpr));
      if (this.canvas.width !== physW || this.canvas.height !== physH) {
        this.canvas.width = physW;
        this.canvas.height = physH;
      }
      this.canvas.style.width = `${cssW}px`;
      this.canvas.style.height = `${cssH}px`;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, physW, physH);
      gl.useProgram(this.displayProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(gl.getUniformLocation(this.displayProg, "u_tex"), 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.uniform1i(gl.getUniformLocation(this.displayProg, "u_raw"), 1);
      gl.uniform2f(gl.getUniformLocation(this.displayProg, "u_viewport"), physW, physH);
      gl.uniform4f(
        gl.getUniformLocation(this.displayProg, "u_cropUv"),
        cropUv.u0,
        cropUv.v0,
        cropUv.u1,
        cropUv.v1
      );
      gl.uniform1i(gl.getUniformLocation(this.displayProg, "u_compareRaw"), compareRaw ? 1 : 0);
      gl.uniform1i(
        gl.getUniformLocation(this.displayProg, "u_circleMask"),
        settings.circlePreview ? 1 : 0
      );
      gl.uniform1f(gl.getUniformLocation(this.displayProg, "u_paperGrain"), settings.paperGrain);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return {
        logicalW,
        logicalH,
        exportW: renderW * scale,
        exportH: renderH * scale,
        scale
      };
    }
    /** Export crisp integer-scaled lossless PNG Blob (with optional tactile paper grain). */
    async exportPngBlob(settings, crop) {
      if (!this.image) throw new Error("No image loaded");
      const needGrainPass = settings.paperGrain > 1e-3;
      const { logicalW, logicalH, renderW, renderH, cropUv, tex, pixels } = this.renderPipeline(
        settings,
        crop,
        !needGrainPass
      );
      const scale = computeExportScale(renderW, renderH, settings.exportSize);
      const outW = renderW * scale;
      const outH = renderH * scale;
      const out = document.createElement("canvas");
      out.width = outW;
      out.height = outH;
      const outCtx = out.getContext("2d");
      if (!outCtx) throw new Error("Could not create export canvas");
      if (needGrainPass) {
        const gl = this.gl;
        const expTex = createTexture(gl, gl.NEAREST);
        gl.bindTexture(gl.TEXTURE_2D, expTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, outW, outH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        const expFbo = gl.createFramebuffer();
        if (!expFbo) throw new Error("Could not allocate export FBO");
        gl.bindFramebuffer(gl.FRAMEBUFFER, expFbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, expTex, 0);
        gl.viewport(0, 0, outW, outH);
        gl.useProgram(this.displayProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1i(gl.getUniformLocation(this.displayProg, "u_tex"), 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
        gl.uniform1i(gl.getUniformLocation(this.displayProg, "u_raw"), 1);
        gl.uniform2f(gl.getUniformLocation(this.displayProg, "u_viewport"), outW, outH);
        gl.uniform4f(
          gl.getUniformLocation(this.displayProg, "u_cropUv"),
          cropUv.u0,
          cropUv.v0,
          cropUv.u1,
          cropUv.v1
        );
        gl.uniform1i(gl.getUniformLocation(this.displayProg, "u_compareRaw"), 0);
        gl.uniform1i(gl.getUniformLocation(this.displayProg, "u_circleMask"), 0);
        gl.uniform1f(gl.getUniformLocation(this.displayProg, "u_paperGrain"), settings.paperGrain);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const raw = new Uint8Array(outW * outH * 4);
        gl.readPixels(0, 0, outW, outH, gl.RGBA, gl.UNSIGNED_BYTE, raw);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteFramebuffer(expFbo);
        gl.deleteTexture(expTex);
        const topDown = flipRowsRgba(raw, outW, outH);
        outCtx.putImageData(new ImageData(new Uint8ClampedArray(topDown), outW, outH), 0, 0);
      } else {
        if (!pixels) throw new Error("Could not read rendered pixels");
        const small = document.createElement("canvas");
        small.width = renderW;
        small.height = renderH;
        const smallCtx = small.getContext("2d");
        if (!smallCtx) throw new Error("Could not create logical canvas");
        smallCtx.putImageData(new ImageData(new Uint8ClampedArray(pixels), renderW, renderH), 0, 0);
        outCtx.imageSmoothingEnabled = false;
        outCtx.drawImage(small, 0, 0, outW, outH);
      }
      const blob = await new Promise((resolve, reject) => {
        out.toBlob((b) => b ? resolve(b) : reject(new Error("PNG encoding failed")), "image/png");
      });
      return { blob, width: outW, height: outH, logicalW, logicalH };
    }
  };

  // src/types.ts
  var PALETTE_PRESETS = [
    { id: "ref-navy", name: "Reference Navy", inkHex: "#000733", paperHex: "#e8eaff", accentHex: "#e6192e" },
    { id: "ink-paper", name: "Ink & Paper", inkHex: "#0d0e14", paperHex: "#f4f2ec", accentHex: "#dc2626" },
    { id: "midnight", name: "Midnight Invert", inkHex: "#e8eaff", paperHex: "#05081a", accentHex: "#ff385c" },
    { id: "crimson", name: "Crimson Manga", inkHex: "#1d0710", paperHex: "#fff0f4", accentHex: "#e11d48" },
    { id: "pocket", name: "Pocket LCD", inkHex: "#0f380f", paperHex: "#9bbc0f", accentHex: "#306230" },
    { id: "tangerine", name: "Tangerine", inkHex: "#26180c", paperHex: "#e6e0d2", accentHex: "#ff4d00", bgHex: "#ff4d00" },
    { id: "halftone-red", name: "Halftone Crimson", inkHex: "#0a080c", paperHex: "#ff1648", accentHex: "#f5a623" },
    { id: "cobalt-print", name: "Cobalt Print", inkHex: "#0057c8", paperHex: "#f3efe4", accentHex: "#d90429" }
  ];
  var DEFAULT_CROP = {
    panX: 0,
    panY: 0,
    zoom: 1
  };
  var DEFAULT_PFP_SETTINGS = {
    ditherMode: "bayer4",
    aspectMode: "square",
    pixelWidth: 192,
    exportSize: 1024,
    inkHex: "#000733",
    paperHex: "#e8eaff",
    useCustomBg: false,
    bgHex: "#ff4d00",
    accentEnabled: false,
    accentHex: "#e6192e",
    accentHueDeg: 0,
    accentThreshold: 0.56,
    autoExpose: true,
    exposure: 0,
    shadowClip: 0.08,
    highlightClip: 0.9,
    contrast: 1.25,
    sharpen: 0.45,
    lineartBoost: 0.42,
    chromaWeight: 0.35,
    cutoutEnabled: false,
    cutoutThreshold: 0.5,
    cutoutSoftness: 0.04,
    paperGrain: 0,
    circlePreview: false
  };

  // src/main.ts
  var LS_SETTINGS_KEY = "pfp-studio:settings:v1";
  var LS_PRESETS_KEY = "pfp-studio:saved:v1";
  var HUE_CHIPS = [
    { label: "Red", deg: 0, color: "#e6192e" },
    { label: "Gold", deg: 44, color: "#f5a623" },
    { label: "Green", deg: 125, color: "#22c55e" },
    { label: "Cyan", deg: 200, color: "#06b6d4" },
    { label: "Pink", deg: 325, color: "#ec4899" }
  ];
  function byId(id) {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing element #${id}`);
    return el;
  }
  function loadImageElement(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load ${url}`));
      img.src = url;
    });
  }
  function baseNameNoExt(filename) {
    return filename.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9._-]+/g, "_") || "pfp";
  }
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
  }
  function makeMaskCanvasFromImage(srcW, srcH, aiMask) {
    const maxSide = 512;
    const scale = Math.min(1, maxSide / Math.max(1, srcW, srcH));
    const w = Math.max(32, Math.round(srcW * scale));
    const h = Math.max(32, Math.round(srcH * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return c;
    if (aiMask) {
      ctx.drawImage(aiMask, 0, 0, w, h);
    } else {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
    }
    return c;
  }
  function main() {
    const canvas = byId("preview-canvas");
    const stage = byId("stage");
    const emptyState = byId("empty-state");
    const statusEl = byId("status-pill");
    const metaEl = byId("meta-pill");
    const filmstrip = byId("filmstrip");
    const fileInput = byId("file-input");
    const presetsEl = byId("preset-list");
    const presetNameInput = byId("preset-name");
    const savePresetBtn = byId("save-preset-btn");
    const savedPresetListEl = byId("saved-preset-list");
    const inkInput = byId("ink-color");
    const paperInput = byId("paper-color");
    const swapColorsBtn = byId("swap-colors");
    const cutoutEnabledInput = byId("cutout-enabled");
    const cutoutBody = byId("cutout-body");
    const cutoutThreshInput = byId("cutout-thresh");
    const cutoutThreshVal = byId("cutout-thresh-val");
    const cutoutSoftInput = byId("cutout-soft");
    const cutoutSoftVal = byId("cutout-soft-val");
    const customBgInput = byId("use-custom-bg");
    const bgColorInput = byId("bg-color");
    const brushSizeInput = byId("brush-size");
    const brushSizeVal = byId("brush-size-val");
    const toolPanBtn = byId("tool-pan");
    const toolEraseBtn = byId("tool-erase");
    const toolKeepBtn = byId("tool-keep");
    const resetMaskBtn = byId("reset-mask");
    const accentEnabledInput = byId("accent-enabled");
    const accentBody = byId("accent-body");
    const accentColorInput = byId("accent-color");
    const hueChipsEl = byId("hue-chips");
    const accentHueInput = byId("accent-hue");
    const accentHueVal = byId("accent-hue-val");
    const accentThreshInput = byId("accent-thresh");
    const accentThreshVal = byId("accent-thresh-val");
    const ditherSelect = byId("dither-mode");
    const pixelWidthInput = byId("pixel-width");
    const pixelWidthVal = byId("pixel-width-val");
    const lineartInput = byId("lineart-boost");
    const lineartVal = byId("lineart-boost-val");
    const autoExposeInput = byId("auto-expose");
    const exposureInput = byId("exposure");
    const exposureVal = byId("exposure-val");
    const shadowClipInput = byId("shadow-clip");
    const shadowClipVal = byId("shadow-clip-val");
    const highlightClipInput = byId("highlight-clip");
    const highlightClipVal = byId("highlight-clip-val");
    const contrastInput = byId("contrast");
    const contrastVal = byId("contrast-val");
    const sharpenInput = byId("sharpen");
    const sharpenVal = byId("sharpen-val");
    const paperGrainInput = byId("paper-grain");
    const paperGrainVal = byId("paper-grain-val");
    const aspectSelect = byId("aspect-mode");
    const circlePreviewInput = byId("circle-preview");
    const zoomInput = byId("zoom");
    const zoomVal = byId("zoom-val");
    const resetCropBtn = byId("reset-crop");
    const exportSizeSelect = byId("export-size");
    const compareBtn = byId("compare-btn");
    const addImagesBtn = byId("add-images-btn");
    const exportBtn = byId("export-btn");
    const exportAllBtn = byId("export-all-btn");
    const resetSettingsBtn = byId("reset-settings-btn");
    let renderer;
    try {
      renderer = new PfpRenderer(canvas);
    } catch (err) {
      statusEl.textContent = err instanceof Error ? err.message : "WebGL2 init failed";
      return;
    }
    function loadLocalSettings() {
      try {
        const raw = localStorage.getItem(LS_SETTINGS_KEY);
        if (!raw) return { ...DEFAULT_PFP_SETTINGS };
        return sanitizeSettings(JSON.parse(raw), DEFAULT_PFP_SETTINGS);
      } catch {
        return { ...DEFAULT_PFP_SETTINGS };
      }
    }
    function loadLocalSavedPresets() {
      try {
        const raw = localStorage.getItem(LS_PRESETS_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((p) => p && typeof p.id === "string" && typeof p.name === "string").map((p) => ({
          id: p.id,
          name: p.name.trim().slice(0, 32) || "Preset",
          settings: sanitizeSettings(p.settings, DEFAULT_PFP_SETTINGS)
        }));
      } catch {
        return [];
      }
    }
    let settings = loadLocalSettings();
    let savedPresets = loadLocalSavedPresets();
    let activeTool = "pan";
    let brushRadiusPx = 22;
    const images = [];
    let activeIndex = -1;
    let compareRaw = false;
    let serverAvailable = false;
    let cutoutSupported = false;
    let rafId = 0;
    let toastTimer = 0;
    function persistSettings() {
      try {
        localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(settings));
      } catch {
      }
    }
    async function persistSavedPresets() {
      try {
        localStorage.setItem(LS_PRESETS_KEY, JSON.stringify(savedPresets));
      } catch {
      }
      if (!serverAvailable) return;
      try {
        await fetch("/api/presets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ presets: savedPresets })
        });
      } catch {
      }
    }
    function setStatus(msg, durationMs = 2800) {
      statusEl.textContent = msg;
      statusEl.classList.add("visible");
      if (toastTimer) window.clearTimeout(toastTimer);
      if (durationMs > 0) {
        toastTimer = window.setTimeout(() => {
          statusEl.classList.remove("visible");
        }, durationMs);
      }
    }
    function activeItem() {
      return activeIndex >= 0 && activeIndex < images.length ? images[activeIndex] : null;
    }
    function scheduleRender() {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const item = activeItem();
        if (!item) {
          emptyState.hidden = false;
          canvas.hidden = true;
          metaEl.textContent = "No image loaded";
          return;
        }
        emptyState.hidden = true;
        canvas.hidden = false;
        const info = renderer.render(settings, item.crop, compareRaw);
        const tag = compareRaw ? "ORIGINAL" : settings.ditherMode.toUpperCase();
        metaEl.textContent = `${item.name} \xB7 ${info.logicalW}\xD7${info.logicalH} px \xB7 Export ${info.exportW}\xD7${info.exportH} \xB7 ${tag}`;
      });
    }
    function setCanvasTool(tool) {
      activeTool = tool;
      toolPanBtn.classList.toggle("active", tool === "pan");
      toolEraseBtn.classList.toggle("active", tool === "erase-bg");
      toolKeepBtn.classList.toggle("active", tool === "keep-fg");
      canvas.style.cursor = tool === "pan" ? "grab" : "crosshair";
    }
    function syncControlsFromState() {
      inkInput.value = settings.inkHex;
      paperInput.value = settings.paperHex;
      cutoutEnabledInput.checked = settings.cutoutEnabled;
      cutoutBody.hidden = !settings.cutoutEnabled;
      cutoutThreshInput.value = String(settings.cutoutThreshold);
      cutoutThreshVal.textContent = settings.cutoutThreshold.toFixed(2);
      cutoutSoftInput.value = String(settings.cutoutSoftness);
      cutoutSoftVal.textContent = settings.cutoutSoftness.toFixed(2);
      customBgInput.checked = settings.useCustomBg;
      bgColorInput.value = settings.bgHex;
      bgColorInput.disabled = !settings.useCustomBg;
      brushSizeInput.value = String(brushRadiusPx);
      brushSizeVal.textContent = `${brushRadiusPx} px`;
      accentEnabledInput.checked = settings.accentEnabled;
      accentBody.hidden = !settings.accentEnabled;
      accentColorInput.value = settings.accentHex;
      accentHueInput.value = String(settings.accentHueDeg);
      accentHueVal.textContent = `${Math.round(settings.accentHueDeg)}\xB0`;
      accentThreshInput.value = String(settings.accentThreshold);
      accentThreshVal.textContent = settings.accentThreshold.toFixed(2);
      ditherSelect.value = settings.ditherMode;
      pixelWidthInput.value = String(settings.pixelWidth);
      pixelWidthVal.textContent = `${settings.pixelWidth} px`;
      lineartInput.value = String(settings.lineartBoost);
      lineartVal.textContent = settings.lineartBoost.toFixed(2);
      autoExposeInput.checked = settings.autoExpose;
      exposureInput.value = String(settings.exposure);
      exposureVal.textContent = settings.exposure >= 0 ? `+${settings.exposure.toFixed(2)}` : settings.exposure.toFixed(2);
      shadowClipInput.value = String(settings.shadowClip);
      shadowClipVal.textContent = settings.shadowClip.toFixed(2);
      highlightClipInput.value = String(settings.highlightClip);
      highlightClipVal.textContent = settings.highlightClip.toFixed(2);
      contrastInput.value = String(settings.contrast);
      contrastVal.textContent = settings.contrast.toFixed(2);
      sharpenInput.value = String(settings.sharpen);
      sharpenVal.textContent = settings.sharpen.toFixed(2);
      paperGrainInput.value = String(settings.paperGrain);
      paperGrainVal.textContent = settings.paperGrain.toFixed(2);
      aspectSelect.value = settings.aspectMode;
      circlePreviewInput.checked = settings.circlePreview;
      exportSizeSelect.value = String(settings.exportSize);
      const item = activeItem();
      const z = item ? item.crop.zoom : 1;
      zoomInput.value = String(z);
      zoomVal.textContent = `${z.toFixed(2)}\xD7`;
      presetsEl.querySelectorAll("button[data-preset]").forEach((btn) => {
        const p = PALETTE_PRESETS.find((c) => c.id === btn.dataset.preset);
        const isMatch = !!p && p.inkHex.toLowerCase() === settings.inkHex.toLowerCase() && p.paperHex.toLowerCase() === settings.paperHex.toLowerCase();
        btn.classList.toggle("active", isMatch);
      });
      persistSettings();
    }
    function renderSavedPresets() {
      savedPresetListEl.innerHTML = "";
      if (savedPresets.length === 0) {
        const empty = document.createElement("span");
        empty.className = "saved-empty";
        empty.textContent = "No saved presets yet (current settings auto-save)";
        savedPresetListEl.appendChild(empty);
        return;
      }
      for (const preset of savedPresets) {
        const chip = document.createElement("div");
        chip.className = "saved-chip";
        const loadBtn = document.createElement("button");
        loadBtn.type = "button";
        loadBtn.className = "load-btn";
        loadBtn.title = `Load "${preset.name}"`;
        loadBtn.innerHTML = `<span class="swatch-pair"><i style="background:${preset.settings.inkHex}"></i><i style="background:${preset.settings.paperHex}"></i></span>`;
        loadBtn.appendChild(document.createTextNode(preset.name));
        loadBtn.addEventListener("click", async () => {
          settings = sanitizeSettings(preset.settings, DEFAULT_PFP_SETTINGS);
          if (!settings.cutoutEnabled) setCanvasTool("pan");
          syncControlsFromState();
          const item = activeItem();
          if (settings.cutoutEnabled && item && !item.maskCanvas) {
            await ensureAiMask(item);
          }
          if (item) renderer.setMaskSource(item.maskCanvas);
          scheduleRender();
          setStatus(`Loaded preset "${preset.name}"`);
        });
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "del-btn";
        delBtn.title = `Delete "${preset.name}"`;
        delBtn.textContent = "\xD7";
        delBtn.addEventListener("click", () => {
          savedPresets = savedPresets.filter((p) => p.id !== preset.id);
          renderSavedPresets();
          void persistSavedPresets();
          setStatus(`Deleted preset "${preset.name}"`);
        });
        chip.append(loadBtn, delBtn);
        savedPresetListEl.appendChild(chip);
      }
    }
    async function ensureAiMask(item, forceRefresh = false) {
      if (!forceRefresh && item.maskCanvas) return;
      const srcW = item.img.naturalWidth || item.img.width || 512;
      const srcH = item.img.naturalHeight || item.img.height || 512;
      if (!cutoutSupported) {
        if (!item.maskCanvas) {
          item.maskCanvas = makeMaskCanvasFromImage(srcW, srcH, null);
        }
        return;
      }
      setStatus(`Running anime AI cutout on ${item.name}...`, 0);
      try {
        let res;
        if (item.serverImageName) {
          res = await fetch(`/api/cutout?image=${encodeURIComponent(item.serverImageName)}`, {
            cache: "no-store"
          });
        } else if (item.file) {
          res = await fetch("/api/cutout", {
            method: "POST",
            headers: { "Content-Type": item.file.type || "application/octet-stream" },
            body: item.file
          });
        } else {
          item.maskCanvas = makeMaskCanvasFromImage(srcW, srcH, null);
          return;
        }
        if (!res.ok) {
          throw new Error(`Cutout API returned ${res.status}`);
        }
        const maskBlob = await res.blob();
        const maskUrl = URL.createObjectURL(maskBlob);
        try {
          const maskImg = await loadImageElement(maskUrl);
          item.aiMaskImg = maskImg;
          item.maskCanvas = makeMaskCanvasFromImage(srcW, srcH, maskImg);
        } finally {
          URL.revokeObjectURL(maskUrl);
        }
        if (activeItem()?.id === item.id) {
          renderer.setMaskSource(item.maskCanvas);
          scheduleRender();
        }
        setStatus(`Anime cutout ready for ${item.name}`);
      } catch (err) {
        if (!item.maskCanvas) {
          item.maskCanvas = makeMaskCanvasFromImage(srcW, srcH, null);
        }
        setStatus(err instanceof Error ? err.message : "Cutout failed", 4e3);
      }
    }
    function renderFilmstrip() {
      filmstrip.innerHTML = "";
      images.forEach((item, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = idx === activeIndex ? "thumb active" : "thumb";
        btn.title = item.name;
        const thumbImg = document.createElement("img");
        thumbImg.src = item.url;
        thumbImg.alt = item.name;
        const label = document.createElement("span");
        label.textContent = item.name;
        btn.append(thumbImg, label);
        btn.addEventListener("click", () => {
          void selectImage(idx);
        });
        filmstrip.appendChild(btn);
      });
    }
    async function selectImage(index) {
      if (index < 0 || index >= images.length) return;
      activeIndex = index;
      const item = images[index];
      renderer.setImage(item.id, item.img, item.maskCanvas);
      renderFilmstrip();
      syncControlsFromState();
      scheduleRender();
      if (settings.cutoutEnabled && !item.maskCanvas) {
        await ensureAiMask(item);
      }
    }
    async function addFiles(fileList) {
      const valid = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
      if (valid.length === 0) return;
      let firstAdded = -1;
      for (const file of valid) {
        const url = URL.createObjectURL(file);
        try {
          const img = await loadImageElement(url);
          const idx = images.length;
          images.push({
            id: `file-${Date.now()}-${Math.random().toString(36).slice(2)}`,
            name: file.name,
            url,
            img,
            crop: { ...DEFAULT_CROP },
            serverImageName: null,
            file,
            maskCanvas: null,
            aiMaskImg: null
          });
          if (firstAdded === -1) firstAdded = idx;
        } catch {
          URL.revokeObjectURL(url);
        }
      }
      if (firstAdded !== -1) {
        await selectImage(firstAdded);
        setStatus(`Loaded ${valid.length} image${valid.length === 1 ? "" : "s"}`);
      }
    }
    async function loadServerImages() {
      if (window.location.protocol === "file:") return;
      try {
        const res = await fetch("/api/images", { cache: "no-store" });
        if (!res.ok) return;
        const payload = await res.json();
        serverAvailable = true;
        cutoutSupported = Boolean(payload.cutoutSupported);
        exportAllBtn.textContent = "Export All \u2192 pfp/out/";
        try {
          const pRes = await fetch("/api/presets", { cache: "no-store" });
          if (pRes.ok) {
            const pData = await pRes.json();
            if (Array.isArray(pData.presets) && pData.presets.length > 0) {
              savedPresets = pData.presets.filter(
                (p) => !!p && typeof p === "object" && typeof p.id === "string"
              ).map((p) => ({
                id: String(p.id),
                name: String(p.name || "Preset").trim().slice(0, 32) || "Preset",
                settings: sanitizeSettings(p.settings, DEFAULT_PFP_SETTINGS)
              }));
              renderSavedPresets();
              try {
                localStorage.setItem(LS_PRESETS_KEY, JSON.stringify(savedPresets));
              } catch {
              }
            }
          }
        } catch {
        }
        const names = Array.isArray(payload.images) ? payload.images : [];
        for (const name of names) {
          const url = `/images/${encodeURIComponent(name)}`;
          try {
            const img = await loadImageElement(url);
            images.push({
              id: `srv-${name}`,
              name,
              url,
              img,
              crop: { ...DEFAULT_CROP },
              serverImageName: name,
              file: null,
              maskCanvas: null,
              aiMaskImg: null
            });
          } catch {
          }
        }
        if (images.length > 0) {
          await selectImage(0);
          setStatus(`Loaded ${images.length} images from pfp/images/`);
        }
      } catch {
        serverAvailable = false;
        cutoutSupported = false;
      }
    }
    for (const preset of PALETTE_PRESETS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-btn";
      btn.dataset.preset = preset.id;
      const bgChip = preset.bgHex ? `<i style="background:${preset.bgHex}"></i>` : `<i style="background:${preset.paperHex}"></i>`;
      btn.innerHTML = `<span class="swatch-pair"><i style="background:${preset.inkHex}"></i>${bgChip}<i style="background:${preset.accentHex}"></i></span>${preset.name}`;
      btn.addEventListener("click", () => {
        settings = applyPalettePreset(settings, preset);
        syncControlsFromState();
        scheduleRender();
      });
      presetsEl.appendChild(btn);
    }
    const saveNamedPreset = () => {
      const rawName = presetNameInput.value.trim();
      const name = rawName || `Saved ${savedPresets.length + 1}`;
      const existingIdx = savedPresets.findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
      const entry = {
        id: existingIdx >= 0 ? savedPresets[existingIdx].id : `p-${Date.now()}`,
        name: name.slice(0, 32),
        settings: { ...settings }
      };
      if (existingIdx >= 0) {
        savedPresets[existingIdx] = entry;
      } else {
        savedPresets.push(entry);
      }
      presetNameInput.value = "";
      renderSavedPresets();
      void persistSavedPresets();
      setStatus(
        serverAvailable ? `Saved "${entry.name}" to pfp/presets.json` : `Saved "${entry.name}"`
      );
    };
    savePresetBtn.addEventListener("click", saveNamedPreset);
    presetNameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        saveNamedPreset();
      }
    });
    for (const chip of HUE_CHIPS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "hue-chip";
      btn.innerHTML = `<i style="background:${chip.color}"></i>${chip.label}`;
      btn.addEventListener("click", () => {
        settings.accentHueDeg = chip.deg;
        settings.accentHex = chip.color;
        syncControlsFromState();
        scheduleRender();
      });
      hueChipsEl.appendChild(btn);
    }
    inkInput.addEventListener("input", () => {
      settings.inkHex = inkInput.value;
      syncControlsFromState();
      scheduleRender();
    });
    paperInput.addEventListener("input", () => {
      settings.paperHex = paperInput.value;
      syncControlsFromState();
      scheduleRender();
    });
    swapColorsBtn.addEventListener("click", () => {
      const tmp = settings.inkHex;
      settings.inkHex = settings.paperHex;
      settings.paperHex = tmp;
      syncControlsFromState();
      scheduleRender();
    });
    cutoutEnabledInput.addEventListener("change", async () => {
      settings.cutoutEnabled = cutoutEnabledInput.checked;
      if (!settings.cutoutEnabled) setCanvasTool("pan");
      syncControlsFromState();
      const item = activeItem();
      if (settings.cutoutEnabled && item) {
        await ensureAiMask(item);
        renderer.setMaskSource(item.maskCanvas);
      }
      scheduleRender();
    });
    cutoutThreshInput.addEventListener("input", () => {
      settings.cutoutThreshold = Number(cutoutThreshInput.value);
      syncControlsFromState();
      scheduleRender();
    });
    cutoutSoftInput.addEventListener("input", () => {
      settings.cutoutSoftness = Number(cutoutSoftInput.value);
      syncControlsFromState();
      scheduleRender();
    });
    customBgInput.addEventListener("change", () => {
      settings.useCustomBg = customBgInput.checked;
      syncControlsFromState();
      scheduleRender();
    });
    bgColorInput.addEventListener("input", () => {
      settings.bgHex = bgColorInput.value;
      persistSettings();
      scheduleRender();
    });
    brushSizeInput.addEventListener("input", () => {
      brushRadiusPx = Number(brushSizeInput.value);
      syncControlsFromState();
    });
    toolPanBtn.addEventListener("click", () => setCanvasTool("pan"));
    toolEraseBtn.addEventListener("click", () => setCanvasTool("erase-bg"));
    toolKeepBtn.addEventListener("click", () => setCanvasTool("keep-fg"));
    resetMaskBtn.addEventListener("click", async () => {
      const item = activeItem();
      if (!item) return;
      if (item.aiMaskImg) {
        const srcW = item.img.naturalWidth || item.img.width || 512;
        const srcH = item.img.naturalHeight || item.img.height || 512;
        item.maskCanvas = makeMaskCanvasFromImage(srcW, srcH, item.aiMaskImg);
        renderer.setMaskSource(item.maskCanvas);
        scheduleRender();
        setStatus("Restored AI cutout mask");
      } else {
        await ensureAiMask(item, true);
      }
    });
    accentEnabledInput.addEventListener("change", () => {
      settings.accentEnabled = accentEnabledInput.checked;
      syncControlsFromState();
      scheduleRender();
    });
    accentColorInput.addEventListener("input", () => {
      settings.accentHex = accentColorInput.value;
      persistSettings();
      scheduleRender();
    });
    accentHueInput.addEventListener("input", () => {
      settings.accentHueDeg = Number(accentHueInput.value);
      syncControlsFromState();
      scheduleRender();
    });
    accentThreshInput.addEventListener("input", () => {
      settings.accentThreshold = Number(accentThreshInput.value);
      syncControlsFromState();
      scheduleRender();
    });
    ditherSelect.addEventListener("change", () => {
      settings.ditherMode = ditherSelect.value;
      persistSettings();
      scheduleRender();
    });
    pixelWidthInput.addEventListener("input", () => {
      settings.pixelWidth = Number(pixelWidthInput.value);
      syncControlsFromState();
      scheduleRender();
    });
    lineartInput.addEventListener("input", () => {
      settings.lineartBoost = Number(lineartInput.value);
      syncControlsFromState();
      scheduleRender();
    });
    autoExposeInput.addEventListener("change", () => {
      settings.autoExpose = autoExposeInput.checked;
      persistSettings();
      scheduleRender();
    });
    exposureInput.addEventListener("input", () => {
      settings.exposure = Number(exposureInput.value);
      syncControlsFromState();
      scheduleRender();
    });
    shadowClipInput.addEventListener("input", () => {
      settings.shadowClip = Math.min(Number(shadowClipInput.value), settings.highlightClip - 0.05);
      syncControlsFromState();
      scheduleRender();
    });
    highlightClipInput.addEventListener("input", () => {
      settings.highlightClip = Math.max(Number(highlightClipInput.value), settings.shadowClip + 0.05);
      syncControlsFromState();
      scheduleRender();
    });
    contrastInput.addEventListener("input", () => {
      settings.contrast = Number(contrastInput.value);
      syncControlsFromState();
      scheduleRender();
    });
    sharpenInput.addEventListener("input", () => {
      settings.sharpen = Number(sharpenInput.value);
      syncControlsFromState();
      scheduleRender();
    });
    paperGrainInput.addEventListener("input", () => {
      settings.paperGrain = Number(paperGrainInput.value);
      syncControlsFromState();
      scheduleRender();
    });
    aspectSelect.addEventListener("change", () => {
      settings.aspectMode = aspectSelect.value;
      persistSettings();
      scheduleRender();
    });
    circlePreviewInput.addEventListener("change", () => {
      settings.circlePreview = circlePreviewInput.checked;
      persistSettings();
      scheduleRender();
    });
    zoomInput.addEventListener("input", () => {
      const item = activeItem();
      if (!item) return;
      item.crop.zoom = clamp(Number(zoomInput.value), 1, 4);
      syncControlsFromState();
      scheduleRender();
    });
    resetCropBtn.addEventListener("click", () => {
      const item = activeItem();
      if (!item) return;
      item.crop = { ...DEFAULT_CROP };
      syncControlsFromState();
      scheduleRender();
    });
    exportSizeSelect.addEventListener("change", () => {
      settings.exportSize = Number(exportSizeSelect.value);
      persistSettings();
      scheduleRender();
    });
    resetSettingsBtn.addEventListener("click", () => {
      settings = { ...DEFAULT_PFP_SETTINGS };
      setCanvasTool("pan");
      syncControlsFromState();
      scheduleRender();
      setStatus("Reset settings to defaults");
    });
    let pointerDown = false;
    let lastX = 0;
    let lastY = 0;
    function paintMaskAtPointer(clientX, clientY) {
      const item = activeItem();
      if (!item || !settings.cutoutEnabled) return;
      if (!item.maskCanvas) {
        const srcW = item.img.naturalWidth || item.img.width || 512;
        const srcH = item.img.naturalHeight || item.img.height || 512;
        item.maskCanvas = makeMaskCanvasFromImage(srcW, srcH, null);
      }
      const rect = canvas.getBoundingClientRect();
      const nx = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      const ny = clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
      const cropUv = renderer.getCropUvRect(settings, item.crop);
      const srcU = cropUv.u0 + nx * (cropUv.u1 - cropUv.u0);
      const srcV = cropUv.v1 - ny * (cropUv.v1 - cropUv.v0);
      const mx = srcU * item.maskCanvas.width;
      const my = (1 - srcV) * item.maskCanvas.height;
      const radiusMask = brushRadiusPx / Math.max(1, rect.width) * (cropUv.u1 - cropUv.u0) * item.maskCanvas.width;
      const ctx = item.maskCanvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = activeTool === "erase-bg" ? "#000000" : "#ffffff";
      ctx.beginPath();
      ctx.arc(mx, my, Math.max(2, radiusMask), 0, Math.PI * 2);
      ctx.fill();
      renderer.setMaskSource(item.maskCanvas);
      scheduleRender();
    }
    canvas.addEventListener("pointerdown", (e) => {
      if (!activeItem()) return;
      pointerDown = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
      if (activeTool !== "pan") {
        paintMaskAtPointer(e.clientX, e.clientY);
      }
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!pointerDown) return;
      const item = activeItem();
      if (!item) return;
      if (activeTool !== "pan") {
        paintMaskAtPointer(e.clientX, e.clientY);
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const dx = (e.clientX - lastX) / Math.max(1, rect.width);
      const dy = (e.clientY - lastY) / Math.max(1, rect.height);
      lastX = e.clientX;
      lastY = e.clientY;
      const gain = 2 / Math.max(1, item.crop.zoom * 0.65);
      item.crop.panX = clamp(item.crop.panX - dx * gain, -1, 1);
      item.crop.panY = clamp(item.crop.panY - dy * gain, -1, 1);
      scheduleRender();
    });
    const endPointer = () => {
      pointerDown = false;
    };
    canvas.addEventListener("pointerup", endPointer);
    canvas.addEventListener("pointercancel", endPointer);
    canvas.addEventListener("dblclick", () => {
      if (activeTool !== "pan") return;
      const item = activeItem();
      if (!item) return;
      item.crop = { ...DEFAULT_CROP };
      syncControlsFromState();
      scheduleRender();
    });
    canvas.addEventListener(
      "wheel",
      (e) => {
        const item = activeItem();
        if (!item) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.08 : 1 / 1.08;
        item.crop.zoom = clamp(item.crop.zoom * factor, 1, 4);
        syncControlsFromState();
        scheduleRender();
      },
      { passive: false }
    );
    const setCompare = (on) => {
      if (compareRaw === on) return;
      compareRaw = on;
      compareBtn.classList.toggle("active", on);
      scheduleRender();
    };
    compareBtn.addEventListener("pointerdown", () => setCompare(true));
    compareBtn.addEventListener("pointerup", () => setCompare(false));
    compareBtn.addEventListener("pointerleave", () => setCompare(false));
    window.addEventListener("keydown", (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.code === "Space") {
        e.preventDefault();
        setCompare(true);
      } else if (e.key === "ArrowLeft" && images.length > 1) {
        void selectImage((activeIndex - 1 + images.length) % images.length);
      } else if (e.key === "ArrowRight" && images.length > 1) {
        void selectImage((activeIndex + 1) % images.length);
      }
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") setCompare(false);
    });
    addImagesBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => {
      if (fileInput.files) {
        void addFiles(fileInput.files);
        fileInput.value = "";
      }
    });
    window.addEventListener("dragover", (e) => {
      e.preventDefault();
      stage.classList.add("drag-over");
    });
    window.addEventListener("dragleave", (e) => {
      if (e.relatedTarget === null) stage.classList.remove("drag-over");
    });
    window.addEventListener("drop", (e) => {
      e.preventDefault();
      stage.classList.remove("drag-over");
      if (e.dataTransfer?.files) {
        void addFiles(e.dataTransfer.files);
      }
    });
    exportBtn.addEventListener("click", async () => {
      const item = activeItem();
      if (!item) return;
      exportBtn.disabled = true;
      try {
        if (settings.cutoutEnabled && !item.maskCanvas) {
          await ensureAiMask(item);
        }
        renderer.setImage(item.id, item.img, item.maskCanvas);
        const { blob, width, height } = await renderer.exportPngBlob(settings, item.crop);
        const outName = `${baseNameNoExt(item.name)}_${settings.ditherMode}_${width}x${height}.png`;
        downloadBlob(blob, outName);
        setStatus(`Downloaded ${outName}`);
      } catch (err) {
        setStatus(err instanceof Error ? err.message : "Export failed", 4e3);
      } finally {
        exportBtn.disabled = false;
      }
    });
    exportAllBtn.addEventListener("click", async () => {
      if (images.length === 0) return;
      exportAllBtn.disabled = true;
      exportBtn.disabled = true;
      const savedActive = activeIndex;
      let savedCount = 0;
      try {
        for (let i = 0; i < images.length; i++) {
          const item = images[i];
          if (settings.cutoutEnabled && !item.maskCanvas) {
            await ensureAiMask(item);
          }
          renderer.setImage(item.id, item.img, item.maskCanvas);
          const { blob, width, height } = await renderer.exportPngBlob(settings, item.crop);
          const outName = `${baseNameNoExt(item.name)}_${settings.ditherMode}_${width}x${height}.png`;
          if (serverAvailable) {
            const res = await fetch(`/api/export?name=${encodeURIComponent(outName)}`, {
              method: "POST",
              headers: { "Content-Type": "image/png" },
              body: blob
            });
            if (!res.ok) throw new Error(`Server save failed for ${outName}`);
          } else {
            downloadBlob(blob, outName);
          }
          savedCount++;
        }
        setStatus(
          serverAvailable ? `Saved ${savedCount} crisp PNGs to pfp/out/` : `Downloaded ${savedCount} crisp PNGs`,
          4e3
        );
      } catch (err) {
        setStatus(err instanceof Error ? err.message : "Batch export failed", 4e3);
      } finally {
        if (savedActive >= 0 && savedActive < images.length) {
          renderer.setImage(
            images[savedActive].id,
            images[savedActive].img,
            images[savedActive].maskCanvas
          );
          scheduleRender();
        }
        exportAllBtn.disabled = false;
        exportBtn.disabled = false;
      }
    });
    window.addEventListener("resize", () => scheduleRender());
    setCanvasTool("pan");
    renderSavedPresets();
    syncControlsFromState();
    void loadServerImages();
    scheduleRender();
  }
  main();
})();
