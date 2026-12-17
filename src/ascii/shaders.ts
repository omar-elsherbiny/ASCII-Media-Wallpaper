// GLSL ES 3.00 shaders (Pass 1: full-screen CRT ambient phosphor wash + centered ASCII).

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

uniform sampler2D u_image;      // cover, mipmapped, row 0 = top of the image
uniform sampler2D u_atlas;      // glyph strip, alpha = ink, row 0 = top of the glyph
uniform vec2 u_resolution;      // full viewport size in physical pixels
uniform ivec2 u_coverOrigin;    // bottom-left physical pixel of centered ASCII rect
uniform ivec2 u_coverSize;      // width, height of centered ASCII rect in physical pixels
uniform int u_hasImage;
uniform float u_coverAlpha;     // 1.0 playing, 0.45 paused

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
uniform float u_saturation;

uniform vec3 u_washA;           // 3 ColorThief ambient phosphor hues
uniform vec3 u_washB;
uniform vec3 u_washC;
uniform float u_washStrength;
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

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 sampleCell(vec2 cellTop, float lod) {
  vec2 uv = clamp((cellTop + 0.5) / u_grid, vec2(0.0), vec2(1.0));
  return textureLod(u_image, uv, lod).rgb;
}

// Must match chromaBrightness() in src/ascii/math.ts.
float brightness(vec3 c) {
  float luma = dot(c, LUMA);
  return mix(luma, max(max(c.r, c.g), c.b), u_chromaWeight);
}

vec3 computeGlobalWash(vec2 uv, vec2 fragPx) {
  if (u_washStrength <= 0.001) return u_bg;

  vec2 centerUv = u_hasImage == 1
    ? (vec2(u_coverOrigin) + 0.5 * vec2(u_coverSize)) / u_resolution
    : vec2(0.5);
  float aspect = u_resolution.x / max(1.0, u_resolution.y);
  vec2 p = (uv - centerUv) * vec2(aspect, 1.0);

  vec2 dA = p - vec2(-0.22,  0.14);
  vec2 dB = p - vec2( 0.24, -0.16);
  float gA = exp(-dot(dA, dA) * 1.9);
  float gB = exp(-dot(dB, dB) * 2.1);
  float gC = exp(-dot(p, p) * 1.05);

  vec3 washRgb = (u_washA * gA * 0.56 + u_washB * gB * 0.52 + u_washC * gC * 0.40) * u_washStrength;
  washRgb = mix(vec3(dot(washRgb, LUMA)), washRgb, min(u_saturation, 1.35));

  // Subtle 1-LSB dither eliminates 8-bit banding across wide dark gradients.
  float lsbDither = (hash12(fragPx) - 0.5) / 255.0;
  return clamp(u_bg + washRgb * 0.26 + lsbDither, 0.0, 1.0);
}

void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec2 uv = gl_FragCoord.xy / u_resolution;
  vec3 wash = computeGlobalWash(uv, gl_FragCoord.xy);

  if (
    u_hasImage == 0 ||
    px.x < u_coverOrigin.x || px.x >= u_coverOrigin.x + u_coverSize.x ||
    px.y < u_coverOrigin.y || px.y >= u_coverOrigin.y + u_coverSize.y
  ) {
    outColor = vec4(wash, 1.0);
    return;
  }

  ivec2 localPx = px - u_coverOrigin;
  ivec2 cell = localPx / u_cell;            // cell index, bottom-up
  ivec2 inCell = localPx - cell * u_cell;   // pixel inside the cell, bottom-up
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
  // grows with brightness so shadows stay moody and highlights pop against the phosphor screen.
  vec3 ink = clamp(c / max(u_expHigh, 0.25), 0.0, 1.0);
  ink = clamp(mix(vec3(dot(ink, LUMA)), ink, u_saturation), 0.0, 1.0);
  float m = max(max(ink.r, ink.g), ink.b);
  vec3 hue = m > 0.001 ? ink / m : vec3(1.0);
  ink = hue * mix(m, 1.0, LIFT * smoothstep(0.0, 0.85, l));

  outColor = vec4(mix(wash, ink, coverage * u_coverAlpha), 1.0);
}
`;
