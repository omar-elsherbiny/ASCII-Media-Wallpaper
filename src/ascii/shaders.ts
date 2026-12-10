// GLSL ES 3.00 shaders. One fragment per physical pixel, one glyph lookup per cell.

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
