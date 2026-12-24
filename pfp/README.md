# PFP Dither Studio

Standalone TypeScript and WebGL2 studio for crisp Bayer, Atkinson, 45-degree halftone, and flat pixel profile pictures. It lives entirely inside `pfp/` and shares the exposure, brightness, and unsharp-mask math from the parent ASCII Media wallpaper.

## Showcase

| Input (`pfp/images/`) | Bayer 4x4 + Cutout (`pfp/out/`) | Halftone / Atkinson + Texture (`pfp/out/`) |
|---|---|---|
| <img src="images/IMG_0581.jpg" width="210" alt="IMG_0581 input" /> | <img src="out/IMG_0581_bayer4_1120x1120.png" width="210" alt="IMG_0581 Bayer 4x4" /> | <img src="out/IMG_0581_halftone_896x896.png" width="210" alt="IMG_0581 Halftone" /> |
| <img src="images/IMG_0583.jpg" width="210" alt="IMG_0583 input" /> | <img src="out/IMG_0583_bayer4_960x960.png" width="210" alt="IMG_0583 Cutout Bayer 4x4" /> | <img src="out/IMG_0583_bayer4_1040x1040.png" width="210" alt="IMG_0583 Bayer 4x4 Red Accent" /> |
| <img src="images/IMG_0584.jpg" width="210" alt="IMG_0584 input" /> | <img src="out/IMG_0584_bayer4_960x960.png" width="210" alt="IMG_0584 Cutout Bayer 4x4" /> | <img src="out/IMG_0584_halftone_840x840.png" width="210" alt="IMG_0584 Halftone Print" /> |
| <img src="images/IMG_0580.jpg" width="210" alt="IMG_0580 input" /> | <img src="out/IMG_0580_bayer4_960x960.png" width="210" alt="IMG_0580 Cutout Bayer 4x4" /> | <img src="out/IMG_0580_atkinson_dark_960x960.png" width="210" alt="IMG_0580 Atkinson Dark" /> |

## Features

- **6 render modes**: `Bayer 4x4`, `Bayer 2x2`, `Bayer 8x8`, `Atkinson`, `45° Halftone` (4x supersampled comic dots), and `Flat Pixel`.
- **8 palette presets**: `Reference Navy`, `Ink & Paper`, `Midnight Invert`, `Crimson Manga`, `Pocket LCD`, `Tangerine`, `Halftone Crimson`, and `Cobalt Print`. Clicking a palette changes colors only and keeps your sliders, algorithm, and cutout state.
- **3rd Accent Color**: optional HSV hue and saturation gate that isolates vivid features (such as red horns or gold eyes) into a 3-color ramp.
- **Local AI anime background cutout**: uses `isnet-anime.onnx` via `cutout.py` with disk caching in `pfp/.cache/` and an OpenCV GrabCut fallback, plus `Erase BG` and `Keep FG` canvas brushes and custom solid background colors.
- **Anime detail controls**: 5-tap sub-cell minimum luma and dark-valley `Lineart Boost`, subject-aware auto-exposure, `Black Floor` and `White Ceiling` levels, S-curve contrast, 4-neighbor unsharp mask, and optional `Paper Texture`.
- **Framing and workflow**: 1:1 square or original aspect ratio, per-image drag-to-pan and scroll-to-zoom, circular avatar preview guide, `Space` hold-to-compare original, and `ArrowLeft`/`ArrowRight` filmstrip switching.
- **Saveable settings**: current sliders auto-save in `localStorage`, and named presets save to `pfp/presets.json`.
- **Clean PNG export**: exact integer nearest-neighbor scaling (`~512`, `~1024`, or `~2048` px), single download, or batch `Export All -> pfp/out/`.

## Quick Start

1. Install root JS dev dependencies once (TypeScript and esbuild live in the parent repo):

```bash
npm install
```

2. Optional Python packages for local anime AI cutout (recommended):

```bash
pip install onnxruntime pillow numpy
```

On the first cutout run, `cutout.py` downloads `isnet-anime.onnx` (168 MB) into `pfp/.cache/` once and caches generated alpha masks on disk. If `onnxruntime` is not installed, `cutout.py` falls back to OpenCV GrabCut when `opencv-python` is present.

3. Drop source images into `pfp/images/` (or drag them onto the browser window) and start the studio:

```bash
cd pfp
npm start
```

4. Open `http://127.0.0.1:4173`.

## Scripts

Run inside `pfp/`:

```bash
npm run build      # Typecheck and bundle pfp/app.js
npm test           # Run unit tests in pfp/test/pfp.test.ts
npm start          # Build and start local server on http://127.0.0.1:4173
```

## Directory Layout

| Path | Role |
|---|---|
| `images/` | Input portraits and screenshots auto-loaded by `server.mjs` |
| `out/` | Exported PNG outputs from `Export All` and sample renders |
| `src/` | TypeScript types, pure math, GLSL ES 3.00 shaders, WebGL2 renderer, and UI |
| `test/pfp.test.ts` | Unit tests for crop math, scaling, Atkinson diffusion, and preset helpers |
| `cutout.py` | Local `isnet-anime.onnx` segmentation helper with disk cache and GrabCut fallback |
| `server.mjs` | Zero-dependency local HTTP server (`/api/images`, `/api/cutout`, `/api/presets`, `/api/export`) |
| `presets.json` | User-saved named presets |
| `.cache/` | Gitignored model weights and cached alpha masks |
