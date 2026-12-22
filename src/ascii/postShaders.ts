// GLSL ES 3.00 post-processing shaders (Pass 2: separable phosphor bloom; Pass 3: full-screen CRT).
// Reuses VERTEX_SHADER from ./shaders.

export const BLOOM_FRAGMENT_SHADER = `#version 300 es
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

export const COMPOSITE_FRAGMENT_SHADER = `#version 300 es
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

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  vec2 centered = uv * 2.0 - 1.0;
  float r2 = dot(centered, centered);

  // 1. Subtle CRT barrel fisheye + micro bass kick breathe across the entire display
  float k = u_fisheye * 0.14 + u_audioBeat * 0.018 * u_audioStrength;
  float breathe = 1.0 - u_audioBeat * 0.008 * u_audioStrength;
  vec2 fishUv = centered * breathe * ((1.0 + k * r2) / (1.0 + k * 0.45)) * 0.5 + 0.5;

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
  float vig = mix(1.0, pow(max(1e-5, clamp(vigCurve, 0.0, 1.0)), 0.35), vigAmount);
  col *= vig;

  col = mix(u_bg, max(col, vec3(0.0)), inside);
  outColor = vec4(col, 1.0);
}
`;
