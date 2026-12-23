// GLSL ES 3.00 shaders (Pass 1: full-screen CRT wash, idle animations, centered ASCII + transitions).

export const VERTEX_SHADER = `#version 300 es
// Full-screen triangle from gl_VertexID, so no vertex buffer is needed.
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const FRAGMENT_SHADER = `#version 300 es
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
uniform ivec4 u_edgeIndices;    // atlas indices for Sobel [-, |, /, \], or -1 when off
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
uniform vec3 u_idleColor;       // user-picked phosphor tint for idle modes
uniform ivec4 u_clockDigits;    // HHMM digits for ingrained static clock
uniform ivec2 u_clockMeta;      // x = meridiem (-1=24h, 0=AM, 1=PM), y = colonOn (0/1)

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

// Exact texel-center NEAREST lookup (avoids ANGLE D3D11 texelFetch flicker on small atlases).
float sampleAtlas(int idx, ivec2 inCell) {
  vec2 atlasSize = vec2(float(max(1, u_glyphCount * u_cell.x)), float(max(1, u_cell.y)));
  vec2 uv = (vec2(float(idx * u_cell.x + inCell.x), float(u_cell.y - 1 - inCell.y)) + 0.5) / atlasSize;
  return textureLod(u_atlas, uv, 0.0).a;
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
  if (spot > 0.001) {
    vec3 halo = mix(vec3(0.05, 0.08, 0.13), u_washA * 0.14, clamp(u_washStrength, 0.0, 1.0));
    bgOut = clamp(bgOut + applySat(halo) * spot * 0.55, 0.0, 1.0);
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

float sdRoundBox(vec2 p, vec2 c, vec2 b, float r) {
  vec2 q = abs(p - c) - b + r;
  return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

float digitSixSdf(vec2 p, float w, float h, float t, float r, float midH, float rMid) {
  float botLoop = abs(sdRoundBox(p, vec2(0.0, -midH + t * 0.5), vec2(w - t, midH - t * 0.5), max(0.0, rMid - t))) - t;
  float outer = abs(sdRoundBox(p, vec2(0.0), vec2(w - t, h - t), max(0.0, r - t))) - t;
  float cut = max(outer, -sdRoundBox(p, vec2(w * 0.55, midH * 0.45), vec2(w * 0.75, midH * 0.48), 0.0));
  return min(botLoop, cut);
}

// Ultra-condensed tall rounded-pill digit SDF in isotropic units (w = half-width, h = half-height).
// Produces bold narrow lockscreen-style tall digits (~1:4 aspect) with true circular corner arcs.
float condensedDigitSdf(vec2 p, int d, float w, float h, float t) {
  float r = min(w * 0.72, h * 0.28);
  float midH = h * 0.50;
  float rMid = min(w * 0.68, midH * 0.55);
  float xL = -w + t;
  float xR =  w - t;
  float yT =  h - t;
  float yB = -h + t;

  if (d == 0) {
    return abs(sdRoundBox(p, vec2(0.0), vec2(w - t, h - t), max(0.0, r - t))) - t;
  }
  if (d == 1) {
    float stem = sdRoundBox(p, vec2(w * 0.12, 0.0), vec2(t, h), t * 0.55);
    float serif = sdRoundBox(p, vec2(-w * 0.24, h - t * 1.1), vec2(w * 0.36, t * 0.9), t * 0.45);
    return min(stem, serif);
  }
  if (d == 8) {
    float topLoop = abs(sdRoundBox(p, vec2(0.0,  midH - t * 0.5), vec2(w - t, midH - t * 0.5), max(0.0, rMid - t))) - t;
    float botLoop = abs(sdRoundBox(p, vec2(0.0, -midH + t * 0.5), vec2(w - t, midH - t * 0.5), max(0.0, rMid - t))) - t;
    return min(topLoop, botLoop);
  }
  if (d == 6) {
    return digitSixSdf(p, w, h, t, r, midH, rMid);
  }
  if (d == 9) {
    return digitSixSdf(-p, w, h, t, r, midH, rMid);
  }
  if (d == 4) {
    float rightStem = sdRoundBox(p, vec2(xR * 0.78, 0.0), vec2(t, h), t * 0.5);
    float leftStem  = sdRoundBox(p, vec2(xL,  h * 0.38), vec2(t, h * 0.62), t * 0.5);
    float bar       = sdRoundBox(p, vec2(0.0, -h * 0.16), vec2(w, t * 0.92), t * 0.45);
    return min(min(rightStem, leftStem), bar);
  }
  if (d == 7) {
    float topBar    = sdRoundBox(p, vec2(0.0, yT), vec2(w, t * 0.95), t * 0.45);
    float rightStem = sdRoundBox(p, vec2(xR, 0.0), vec2(t, h), t * 0.5);
    return min(topBar, rightStem);
  }
  if (d == 2) {
    float topArch = abs(sdRoundBox(p, vec2(0.0,  midH - t * 0.5), vec2(w - t, midH - t * 0.5), max(0.0, rMid - t))) - t;
    topArch = max(topArch, -sdRoundBox(p, vec2(-w * 0.65, midH * 0.32), vec2(w * 0.72, midH * 0.42), 0.0));
    float leftStem = sdRoundBox(p, vec2(xL, -midH + t * 0.5), vec2(t, midH - t * 0.5), t * 0.45);
    float botBar   = sdRoundBox(p, vec2(0.0, yB), vec2(w, t * 0.95), t * 0.45);
    return min(min(topArch, leftStem), botBar);
  }
  if (d == 3) {
    float topLoop = abs(sdRoundBox(p, vec2(0.0,  midH - t * 0.5), vec2(w - t, midH - t * 0.5), max(0.0, rMid - t))) - t;
    float botLoop = abs(sdRoundBox(p, vec2(0.0, -midH + t * 0.5), vec2(w - t, midH - t * 0.5), max(0.0, rMid - t))) - t;
    float loops = min(topLoop, botLoop);
    float cut = min(
      sdRoundBox(p, vec2(-w * 0.62,  midH * 0.42), vec2(w * 0.72, midH * 0.36), 0.0),
      sdRoundBox(p, vec2(-w * 0.62, -midH * 0.42), vec2(w * 0.72, midH * 0.36), 0.0)
    );
    return max(loops, -cut);
  }
  // d == 5
  float topBar   = sdRoundBox(p, vec2(0.0, yT), vec2(w, t * 0.95), t * 0.45);
  float leftStem = sdRoundBox(p, vec2(xL,  midH - t * 0.4), vec2(t, midH - t * 0.4), t * 0.45);
  float botLoop  = abs(sdRoundBox(p, vec2(0.0, -midH + t * 0.5), vec2(w - t, midH - t * 0.5), max(0.0, rMid - t))) - t;
  botLoop = max(botLoop, -sdRoundBox(p, vec2(-w * 0.65, -midH * 0.38), vec2(w * 0.72, midH * 0.36), 0.0));
  return min(min(topBar, leftStem), botLoop);
}

float letterApSdf(vec2 p, bool isP, float w, float h, float t) {
  float midH = h * 0.52;
  float rMid = min(w * 0.65, midH * 0.55);
  float topLoop = abs(sdRoundBox(p, vec2(0.0, midH - t * 0.5), vec2(w - t, midH - t * 0.5), max(0.0, rMid - t))) - t;
  float leftStem = sdRoundBox(p, vec2(-w + t, 0.0), vec2(t, h), t * 0.45);
  if (isP) return min(topLoop, leftStem);
  float rightStem = sdRoundBox(p, vec2(w - t, 0.0), vec2(t, h), t * 0.45);
  return min(min(topLoop, leftStem), rightStem);
}

float letterMSdf(vec2 p, float w, float h, float t) {
  float l = sdRoundBox(p, vec2(-w + t, 0.0), vec2(t, h), t * 0.45);
  float r = sdRoundBox(p, vec2( w - t, 0.0), vec2(t, h), t * 0.45);
  float m = sdRoundBox(p, vec2(0.0, h * 0.36), vec2(t * 0.85, h * 0.55), t * 0.4);
  float top = sdRoundBox(p, vec2(0.0, h - t), vec2(w, t * 0.9), t * 0.45);
  return min(min(l, r), min(m, top));
}

// Returns vec2(coreMask, haloMask) for a narrow, ultra-tall, bold-stroked clock ingrained in CRT static.
vec2 evalStandbyClock(vec2 gp, float aspect) {
  vec2 p = (gp - vec2(u_idleCenterX, 0.5)) * vec2(aspect, 1.0);
  // Narrow ultra-tall proportions (~1:4.2 per digit, bold rounded pill stems like lockscreen posters)
  float w = 0.068;
  float h = 0.285;
  float t = 0.0185;
  float gap = 0.028;
  float colHalf = 0.032;

  float x0 = -(colHalf + gap + w * 3.0 + gap);
  float x1 = -(colHalf + gap + w);
  float x2 =  (colHalf + gap + w);
  float x3 =  (colHalf + gap + w * 3.0 + gap);

  float dCore = 1e5;
  int dArr[4] = int[4](u_clockDigits.x, u_clockDigits.y, u_clockDigits.z, u_clockDigits.w);
  float xs[4] = float[4](x0, x1, x2, x3);
  for (int i = 0; i < 4; i++) {
    vec2 lp = p - vec2(xs[i], 0.0);
    if (abs(lp.x) < w + 0.045 && abs(lp.y) < h + 0.045) {
      int digit = clamp(dArr[i], 0, 9);
      dCore = min(dCore, condensedDigitSdf(lp, digit, w, h, t));
    }
  }

  // Round circular colon dots between hours and minutes
  float dotR = 0.0165;
  float dColon = min(
    length(p - vec2(0.0,  0.088)) - dotR,
    length(p - vec2(0.0, -0.088)) - dotR
  );
  float colonCore = smoothstep(0.008, -0.003, dColon) * (u_clockMeta.y == 1 ? 1.0 : 0.42);
  float colonHalo = smoothstep(0.042, -0.004, dColon) * (u_clockMeta.y == 1 ? 0.55 : 0.22);

  // Compact tall AM / PM tucked cleanly beside the lower-right of the last minute digit
  float apCore = 0.0;
  float apHalo = 0.0;
  if (u_clockMeta.x >= 0) {
    float aw = 0.017;
    float ah = 0.056;
    float at = 0.0052;
    float apBaseX = x3 + w + 0.042;
    float apBaseY = -h + ah;
    vec2 lpA = p - vec2(apBaseX, apBaseY);
    vec2 lpM = p - vec2(apBaseX + aw * 2.55, apBaseY);
    float dAp = 1e5;
    if (abs(lpA.x) < aw + 0.025 && abs(lpA.y) < ah + 0.025) {
      dAp = min(dAp, letterApSdf(lpA, u_clockMeta.x == 1, aw, ah, at));
    }
    if (abs(lpM.x) < aw + 0.025 && abs(lpM.y) < ah + 0.025) {
      dAp = min(dAp, letterMSdf(lpM, aw, ah, at));
    }
    apCore = smoothstep(0.005, -0.002, dAp) * 0.72;
    apHalo = smoothstep(0.026, -0.003, dAp) * 0.30;
  }

  float digCore = smoothstep(0.007, -0.003, dCore);
  float digHalo = smoothstep(0.042, -0.004, dCore);
  return vec2(max(max(digCore, colonCore), apCore), max(max(digHalo, colonHalo), apHalo));
}

vec3 evalIdle(ivec2 px, vec2 uv, vec3 baseBg) {
  if (u_idleMode <= 1 || u_idleAlpha <= 0.001) return baseBg;

  ivec2 cell = px / u_cell;
  ivec2 inCell = px - cell * u_cell;
  vec2 cellCenterPx = (vec2(cell) + 0.5) * vec2(u_cell);
  float spot = mouseSpotAt(cellCenterPx);
  float audioBoost = u_audioBass * u_audioStrength;
  float aspect = u_resolution.x / max(1.0, u_resolution.y);
  vec2 gp = cellCenterPx / u_resolution;
  vec3 idleHi = mix(u_idleColor, vec3(1.0), 0.55);
  vec3 idleLo = u_idleColor * 0.42;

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
    float cov = sampleAtlas(idx, inCell);

    vec3 ink = applySat(mix(idleLo, idleHi, lit));
    ink = clamp(ink * (1.0 + spot * 0.35 + audioBoost * 0.2), 0.0, 1.0);
    return mix(baseBg, ink, clamp(cov * (0.45 + 0.55 * lit) * u_idleAlpha, 0.0, 1.0));
  }

  // Mode 3: ASCII Oscilloscope — horizontal dual-trace phosphor carrier wave + graticule.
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
    float cov = sampleAtlas(idx, inCell);

    vec3 ink = signal > 0.01
      ? applySat(mix(idleLo, idleHi, trace1))
      : applySat(mix(vec3(0.20, 0.24, 0.32), u_idleColor * 0.48, 0.55));
    ink = clamp(ink * (1.0 + spot * 0.36 + audioBoost * 0.22), 0.0, 1.0);
    float alpha = signal > 0.01 ? (0.38 + 0.62 * signal) : 0.24;
    return mix(baseBg, ink, clamp(cov * alpha * u_idleAlpha, 0.0, 1.0));
  }

  // Mode 4: CRT Standby Static — moody ASCII snow with giant tall 12-hour clock ingrained in static.
  float tick = floor(u_idleTime * 18.0);
  float snow = hash12(vec2(cell) + tick * 1.37);
  float bar = smoothstep(0.92, 1.0, sin(uv.y * 5.0 - u_idleTime * 0.85));
  vec2 clk = evalStandbyClock(gp, aspect);
  float clkCore = clk.x;
  float clkHalo = clk.y;

  float bgGrain = clamp(snow * 0.62 + bar * 0.24 + spot * 0.16, 0.0, 1.0);
  float clkGrain = clamp(0.28 + snow * 0.42 + bar * 0.16 + spot * 0.16 + audioBoost * 0.10, 0.0, 1.0);
  float grainVal = mix(bgGrain, clkGrain, clkCore);
  grainVal = clamp(grainVal + clkHalo * 0.05 * (1.0 - clkCore), 0.0, 1.0);
  if (grainVal < 0.34) return baseBg;

  float steps = float(max(1, u_glyphCount - 1));
  int idx = clamp(1 + int(floor((grainVal - 0.34) / 0.66 * steps)), 1, max(1, u_glyphCount - 1));
  float cov = sampleAtlas(idx, inCell);
  vec3 snowBase = mix(vec3(0.20, 0.23, 0.30), u_idleColor * 0.48, 0.36);
  vec3 snowPeak = mix(vec3(0.46, 0.52, 0.62), idleHi, 0.50);
  vec3 snowInk = applySat(mix(snowBase, snowPeak, clamp(bar * 0.75 + spot * 0.45 + clkCore * 0.36 + clkHalo * 0.10, 0.0, 1.0)));
  snowInk = clamp(snowInk * (1.0 + clkCore * (0.08 + audioBoost * 0.14) + spot * 0.26), 0.0, 1.0);
  float snowAlpha = (0.14 + 0.18 * grainVal + bar * 0.10 + spot * 0.16 + clkCore * 0.18 + clkHalo * 0.04) * u_idleAlpha;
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
  vec3 cR = sampleCell(tex, cellTop + vec2( 1.0, 0.0), grid, lod);
  vec3 cL = sampleCell(tex, cellTop + vec2(-1.0, 0.0), grid, lod);
  vec3 cD = sampleCell(tex, cellTop + vec2( 0.0, 1.0), grid, lod);
  vec3 cU = sampleCell(tex, cellTop + vec2( 0.0,-1.0), grid, lod);
  vec3 blur = 0.25 * (cR + cL + cD + cU);
  c = clamp(c + (c - blur) * u_sharpen, 0.0, 1.0);

  float l = clamp((brightness(c) - expLow) / max(0.05, expHigh - expLow), 0.0, 1.0);
  l = clamp((l - u_blackFloor) / (1.0 - u_blackFloor), 0.0, 1.0);
  if (l > 0.0) {
    float a = pow(max(1e-5, l), u_contrast);
    float b = pow(max(1e-5, 1.0 - l), u_contrast);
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

  if (u_edgeIndices.x >= 0 && l > 0.04) {
    float span = max(0.05, expHigh - expLow);
    float tl = clamp((brightness(sampleCell(tex, cellTop + vec2(-1.0, -1.0), grid, lod)) - expLow) / span, 0.0, 1.0);
    float tr = clamp((brightness(sampleCell(tex, cellTop + vec2( 1.0, -1.0), grid, lod)) - expLow) / span, 0.0, 1.0);
    float bl = clamp((brightness(sampleCell(tex, cellTop + vec2(-1.0,  1.0), grid, lod)) - expLow) / span, 0.0, 1.0);
    float br = clamp((brightness(sampleCell(tex, cellTop + vec2( 1.0,  1.0), grid, lod)) - expLow) / span, 0.0, 1.0);
    float ml = clamp((brightness(cL) - expLow) / span, 0.0, 1.0);
    float mr = clamp((brightness(cR) - expLow) / span, 0.0, 1.0);
    float mt = clamp((brightness(cU) - expLow) / span, 0.0, 1.0);
    float mb = clamp((brightness(cD) - expLow) / span, 0.0, 1.0);
    float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
    float gy = (bl + 2.0 * mb + br) - (tl + 2.0 * mt + tr);
    if (gx * gx + gy * gy > 1.32) {
      float ax = abs(gx);
      float ay = abs(gy);
      if (ay > ax * 2.4142) {
        idx = u_edgeIndices.x;
      } else if (ax > ay * 2.4142) {
        idx = u_edgeIndices.y;
      } else if (gx * gy > 0.0) {
        idx = u_edgeIndices.z;
      } else {
        idx = u_edgeIndices.w;
      }
    }
  }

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

  float coverage = sampleAtlas(idx, inCell);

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

  return vec4(ink, coverage * alphaScale);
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
        : floor((1.0 - pow(max(1e-5, 1.0 - s), 2.2)) * 18.0);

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
      float coverage = sampleAtlas(idx, inCell);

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
