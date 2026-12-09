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
