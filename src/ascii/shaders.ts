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
uniform float u_contrast;
uniform float u_blackFloor;
uniform float u_sharpen;
uniform float u_chromaWeight;
uniform float u_saturation;

uniform int u_transMode;        // 0=none, 1=scanline, 2=decode, 3=beam, 4=signal
uniform float u_transProgress;  // 0..1
uniform int u_transKind;        // 0=switch, 1=enter, 2=exit
uniform float u_transSeed;

uniform int u_idleMode;         // 0=off, 1=prompt, 2=matrix, 3=waves
uniform float u_idleTime;
uniform float u_idleAlpha;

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
uniform float u_mouseActive;    // 0..1 scaled by mouseReactivity
uniform float u_mouseSpeed;     // smoothed cursor speed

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

vec2 cursorRepelDelta(vec2 cellCenterPx) {
  if (u_mouseActive <= 0.001) return vec2(0.0);
  float r = mouseRadiusPx();
  vec2 diff = cellCenterPx - u_mousePx;
  float dist = length(diff);
  if (dist >= r || dist < 0.5) return vec2(0.0);
  float falloff = smoothstep(r, 0.0, dist);
  float pushCells = (1.8 + min(1.4, u_mouseSpeed * 0.6)) * u_mouseActive;
  vec2 dir = diff / dist;
  return dir * (falloff * falloff * pushCells);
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

vec3 evalIdle(ivec2 px, vec2 uv, vec3 baseBg) {
  if (u_idleMode <= 1 || u_idleAlpha <= 0.001) return baseBg;

  ivec2 cell = px / u_cell;
  ivec2 inCell = px - cell * u_cell;
  vec2 cellCenterPx = (vec2(cell) + 0.5) * vec2(u_cell);
  vec2 repel = cursorRepelDelta(cellCenterPx);
  float spot = mouseSpotAt(cellCenterPx);
  float audioBoost = u_audioBass * u_audioStrength;

  if (u_idleMode == 2) {
    // Matrix Rain: two falling phosphor green glyph streams per column using active atlas.
    float totalRows = max(1.0, u_resolution.y / float(u_cell.y));
    vec2 sampleCell = vec2(cell) - repel;
    float colIdx = round(sampleCell.x);
    float row = totalRows - 1.0 - sampleCell.y;
    float span = totalRows + 28.0;

    float bestIntensity = 0.0;
    float bestHead = 0.0;
    float bestHash = 0.0;

    for (int s = 0; s < 2; s++) {
      float fs = float(s);
      float colSeed = hash12(vec2(colIdx, 7.31 + fs * 19.7));
      float speed = (4.2 + colSeed * 6.8) * (s == 0 ? 1.0 : 0.72);
      float offset = hash12(vec2(colIdx + fs * 31.0, 2.17)) * span;
      float head = mod(u_idleTime * speed + offset, span) - 4.0;
      float len = 10.0 + hash12(vec2(colIdx, 3.1 + fs * 11.3)) * 16.0;
      float dist = head - row;

      if (dist >= 0.0 && dist < len) {
        float tail = pow(1.0 - dist / len, 1.85);
        float isHead = step(dist, 1.15);
        float streamWeight = s == 0 ? 0.68 : 0.36;
        float strength = tail * streamWeight + isHead * (0.34 + audioBoost * 0.25);
        if (strength > bestIntensity) {
          bestIntensity = strength;
          bestHead = isHead;
          float phase = floor(u_idleTime * (1.6 + colSeed * 2.2) + hash12(vec2(colIdx, floor(row))) * 11.0);
          bestHash = hash12(vec2(colIdx + phase * 0.37, floor(row) + fs * 5.0));
        }
      }
    }

    if (bestIntensity <= 0.001) return baseBg;

    int gIdx = clamp(
      1 + int(floor(bestHash * float(max(1, u_glyphCount - 1)))),
      0,
      max(0, u_glyphCount - 1)
    );
    float cov = texelFetch(
      u_atlas,
      ivec2(gIdx * u_cell.x + inCell.x, u_cell.y - 1 - inCell.y),
      0
    ).a;

    vec3 tailGreen = vec3(0.09, 0.84, 0.36);
    vec3 headWhiteGreen = vec3(0.82, 1.0, 0.88);
    vec3 ink = applySat(mix(tailGreen, headWhiteGreen, min(1.0, bestHead + spot * 0.55)));
    ink = clamp(ink * (1.0 + spot * 0.38 + audioBoost * 0.22), 0.0, 1.0);
    return mix(baseBg, ink, clamp(cov * (bestIntensity + spot * 0.2) * u_idleAlpha, 0.0, 1.0));
  }

  // u_idleMode == 3: ASCII Waves — slow drifting cool phosphor white-blue contour waves.
  vec2 gp = ((vec2(cell) - repel) * vec2(u_cell)) / u_resolution;
  float aspect = u_resolution.x / max(1.0, u_resolution.y);
  vec2 ap = (gp - 0.5) * vec2(aspect, 1.0);

  float w1 = sin(ap.x * 5.0 + u_idleTime * 0.42 + cos(ap.y * 3.2 - u_idleTime * 0.25));
  float w2 = cos(ap.y * 6.0 - u_idleTime * 0.34 + sin(ap.x * 3.9 + u_idleTime * 0.20));
  float w3 = sin((ap.x + ap.y) * 3.6 + u_idleTime * 0.29);
  float field = clamp((w1 + w2 * 0.85 + w3 * 0.65) * 0.22 + 0.42 + audioBoost * 0.14, 0.0, 1.0);
  float rad = 1.0 - smoothstep(0.22, 1.08, length(ap)) * 0.48;
  float amp = clamp(smoothstep(0.16, 0.88, field) * rad + spot * 0.14, 0.0, 1.0);

  if (amp <= 0.01) return baseBg;

  float bayer = (BAYER[(cell.y & 3) * 4 + (cell.x & 3)] + 0.5) / 16.0;
  float steps = float(max(1, u_glyphCount - 1));
  int idx = clamp(int(floor(amp * steps + 0.5 + (bayer - 0.5) * 0.5)), 0, max(0, u_glyphCount - 1));
  float cov = texelFetch(
    u_atlas,
    ivec2(idx * u_cell.x + inCell.x, u_cell.y - 1 - inCell.y),
    0
  ).a;

  vec3 waveInk = applySat(mix(vec3(0.16, 0.36, 0.74), vec3(0.76, 0.90, 1.0), amp));
  waveInk = clamp(waveInk * (1.0 + spot * 0.38 + audioBoost * 0.22), 0.0, 1.0);
  return mix(baseBg, waveInk, clamp(cov * (0.24 + 0.42 * amp) * u_idleAlpha, 0.0, 1.0));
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
  vec2 repel = cursorRepelDelta(cellCenterPx);
  float spot = mouseSpotAt(cellCenterPx);
  vec2 cellTop = vec2(float(cell.x), grid.y - 1.0 - float(cell.y));
  cellTop = clamp(cellTop + vec2(-repel.x, repel.y), vec2(0.0), max(vec2(0.0), grid - 1.0));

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

  // 2. Glyph Decode: clean per-cell cyan scramble wave locking into destination.
  if (u_transMode == 2) {
    vec2 gCell = floor(gl_FragCoord.xy / vec2(u_cell));
    float normY = clamp((float(maxY) - gl_FragCoord.y) / max(1.0, float(maxY - minY)), 0.0, 1.0);
    float delay = hash12(gCell + u_transSeed) * 0.56 + normY * 0.18;
    float localP = clamp((u_transProgress - delay) / 0.26, 0.0, 1.0);
    float scramble = sin(localP * 3.14159);
    float tick = floor(u_transProgress * 22.0);

    vec4 src = u_hasPrev == 1
      ? evalCover(
          px, u_prevImage, u_prevOrigin, u_prevSize, u_prevGrid, u_prevImageSize,
          u_prevExpLow, u_prevExpHigh, u_prevAlpha, scramble * 0.95, tick
        )
      : vec4(0.0);

    vec4 dst = u_hasImage == 1
      ? evalCover(
          px, u_image, u_coverOrigin, u_coverSize, u_grid, u_imageSize,
          u_expLow, u_expHigh, u_coverAlpha, scramble * 0.95, tick
        )
      : vec4(0.0);

    float k = smoothstep(0.2, 0.8, localP);
    vec3 srcCol = mix(backdrop, src.rgb, src.a);
    vec3 dstCol = mix(backdrop, dst.rgb, dst.a);
    vec3 col = mix(srcCol, dstCol, k);
    float activeInk = max(src.a, dst.a);
    col += applySat(vec3(0.72, 0.92, 1.0)) * scramble * activeInk * 0.20;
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
