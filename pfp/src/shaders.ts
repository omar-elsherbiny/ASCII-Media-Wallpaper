// GLSL ES 3.00 shaders for the PFP Dither Studio.

export const FULLSCREEN_VERTEX_SHADER = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

// Pass 1: Crop, sub-cell anime lineart boost, 4-neighbor unsharp mask, auto-exposure,
// shadow/highlight levels clip, S-curve contrast, AI cutout mask, and 3rd-accent match.
// Output: R = tone (0..1), G = accentMask (0..1), B = bgMask (0 = subject, 1 = cutout BG), A = 1.
export const PREPROCESS_FRAGMENT_SHADER = `#version 300 es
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

// Pass 2: Ordered Bayer (2x2, 4x4, 8x8), Flat Posterized Pixel, or 45-degree Comic Halftone.
export const DITHER_FRAGMENT_SHADER = `#version 300 es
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

// Pass 3: Nearest-neighbor preview blit (or original compare) + optional tactile paper grain + circle guide.
export const DISPLAY_FRAGMENT_SHADER = `#version 300 es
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
