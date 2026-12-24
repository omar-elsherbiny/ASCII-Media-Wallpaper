# ASCII Media

Real-time WebGL2 Wallpaper Engine wallpaper that renders now-playing album art as colored CRT ASCII art.

<p align="center">
  <img src="preview.gif" alt="ASCII Media live preview" width="46%" />
  <img src="preview_tvgirl.gif" alt="ASCII Media TV Girl preview" width="46%" />
</p>

## Features

- **7 ASCII ramps**: `Code`, `Classic`, `Detailed (Edge)` with Sobel directional edges, `Minimal`, `Blocks`, `Katakana`, and `Binary`.
- **3-pass WebGL2 CRT pipeline**:
  - Pass 1 measures cover exposure, applies 4-neighbor unsharp masking, mixes ColorThief ambient phosphor wash, and renders ASCII glyphs with 4x4 Bayer dithering.
  - Pass 2 computes half-resolution separable phosphor bloom over the ASCII scene and HUD.
  - Pass 3 composites subtle barrel fisheye, VHS tape wave, RGB chromatic fringe, film grain, glass sheen, and edge vignette.
- **4 idle screens**: `Terminal Prompt`, `3D ASCII Torus`, `ASCII Oscilloscope`, and `CRT Standby Static` with an ingrained 12-hour or 24-hour clock.
- **3 track transitions**: `Scanline Print`, `CRT Power Beam`, and `Signal Lock`.
- **Audio and mouse reactivity**: bass, mid, and treble response, optional `Punchy Transients` spectral flux mode, and a soft `Mouse Spotlight` halo.
- **In-universe track caption**: progress bar or percentage readout, ColorThief palette swatches, optional 4-band equalizer, and optional album tag.

## Wallpaper Engine Setup

1. Subscribe on Steam Workshop (Workshop ID `3860088406`) or open this folder as a Web wallpaper project in Wallpaper Engine.
2. Turn on **Media Integration** in Wallpaper Engine settings so the wallpaper receives now-playing track info and album covers.
3. Adjust ASCII style, cell size, bloom, fisheye, VHS intensity, transitions, idle screen, and audio reactivity from the wallpaper properties panel.

## Local Development

Requirements: Node.js 18+ and npm.

```bash
npm install
npm run build      # Typecheck with tsc and bundle app.js with esbuild
npm run watch      # Rebuild app.js on file edits
npm run typecheck  # Run strict TypeScript check
npm test           # Run pure math, audio, mouse, and state unit tests
npm run release    # Build and copy runtime files to ../ascii_media_dist
```

Open `index.html` in a browser to preview locally.

## Project Structure

| Path | Role |
|---|---|
| `index.html`, `style.css`, `app.js` | Wallpaper Engine web runtime and bundled script |
| `project.json` | Wallpaper Engine manifest and user properties |
| `src/ascii/` | WebGL2 renderer, GLSL ES 3.00 shaders, glyph atlas, math, and HUD overlay |
| `src/` | Media, audio analyzer, mouse tracker, state, controls, and UI glue |
| `test/ascii.test.ts` | Unit tests for pure helpers |
| `tools/release.mjs` | Packages the 6 runtime files for Steam Workshop updates |
| [`pfp/`](pfp/README.md) | Companion **PFP Dither Studio** subproject |

## Subproject: PFP Dither Studio

This repository also includes [`pfp/`](pfp/README.md), a standalone TypeScript and WebGL2 studio that turns portraits and anime screenshots into crisp 1-bit Bayer, Atkinson, comic halftone, and flat pixel profile pictures with local AI anime background cutout.
