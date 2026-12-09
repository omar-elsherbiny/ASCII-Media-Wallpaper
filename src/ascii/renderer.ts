import { buildAtlas, GlyphAtlas } from './atlas';
import {
  AsciiSettings,
  BACKGROUND_RGB,
  COLOR_MODE_INDEX,
  DEFAULT_ASCII_SETTINGS,
  MAX_PALETTE,
} from './config';
import { buildPalette, computeGrid, Grid, pickDuotone, Rgb01 } from './math';
import { FRAGMENT_SHADER, VERTEX_SHADER } from './shaders';

export interface MaxBox {
  width: number;
  height: number;
}

export interface AsciiRendererOptions {
  /** Largest CSS-pixel box the ASCII canvas may fill. */
  getMaxBox: () => MaxBox;
  onGridChange?: (grid: Grid | null) => void;
}

export interface AsciiRenderer {
  setImage(img: HTMLImageElement): void;
  setPalette(dominant: string | null, palette: string[]): void;
  updateSettings(patch: Partial<AsciiSettings>): void;
  resize(): void;
  clear(): void;
}

const NOOP_RENDERER: AsciiRenderer = {
  setImage() {},
  setPalette() {},
  updateSettings() {},
  resize() {},
  clear() {},
};

const UNIFORM_NAMES = [
  'u_image', 'u_atlas', 'u_cell', 'u_grid', 'u_imageSize', 'u_glyphCount',
  'u_contrast', 'u_blackFloor', 'u_saturation', 'u_sharpen', 'u_colorMode',
  'u_palette', 'u_paletteCount', 'u_duoDark', 'u_duoLight', 'u_bg',
] as const;
type UniformName = (typeof UNIFORM_NAMES)[number];

interface GlResources {
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  imageTex: WebGLTexture;
  atlasTex: WebGLTexture;
  uniforms: Record<UniformName, WebGLUniformLocation | null>;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Could not create shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(`Shader compile failed: ${gl.getShaderInfoLog(shader)}`);
  }
  return shader;
}

function createGlResources(gl: WebGL2RenderingContext): GlResources {
  const program = gl.createProgram();
  if (!program) throw new Error('Could not create program');
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Program link failed: ${gl.getProgramInfoLog(program)}`);
  }

  const vao = gl.createVertexArray();
  const imageTex = gl.createTexture();
  const atlasTex = gl.createTexture();
  if (!vao || !imageTex || !atlasTex) throw new Error('Could not create GL objects');

  const uniforms = {} as Record<UniformName, WebGLUniformLocation | null>;
  for (const name of UNIFORM_NAMES) uniforms[name] = gl.getUniformLocation(program, name);

  return { program, vao, imageTex, atlasTex, uniforms };
}

export function createAsciiRenderer(
  mount: HTMLElement,
  options: AsciiRendererOptions
): AsciiRenderer {
  mount.dataset.hasImage = 'false';

  const canvas = document.createElement('canvas');
  canvas.className = 'ascii-canvas';
  const glOrNull = canvas.getContext('webgl2', { alpha: false, antialias: false });

  let res: GlResources;
  try {
    if (!glOrNull) throw new Error('WebGL2 is not available');
    res = createGlResources(glOrNull);
  } catch (error) {
    console.error('[ascii] renderer disabled:', error);
    mount.dataset.status = 'unavailable';
    return NOOP_RENDERER;
  }

  const gl: WebGL2RenderingContext = glOrNull;
  mount.appendChild(canvas);

  const settings: AsciiSettings = { ...DEFAULT_ASCII_SETTINGS };
  const paletteData = new Float32Array(MAX_PALETTE * 3);
  let paletteCount = 0;
  let duotone = pickDuotone([]);

  let image: HTMLImageElement | null = null;
  let imageW = 0;
  let imageH = 0;
  let atlas: GlyphAtlas | null = null;
  let atlasStale = true;
  let grid: Grid | null = null;
  let drawQueued = false;

  function dpr(): number {
    return window.devicePixelRatio || 1;
  }

  // The atlas depends only on the physical cell height, so sliders other than cell size reuse it.
  function ensureAtlas(): GlyphAtlas {
    const cellH = Math.max(6, Math.round(settings.cellSize * dpr()));
    if (!atlas || atlas.cellH !== cellH) {
      atlas = buildAtlas(cellH);
      atlasStale = true;
    }
    if (atlasStale) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, res.atlasTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      atlasStale = false;
    }
    return atlas;
  }

  // Uploaded right away because the shared <img> element changes src on the next track.
  function uploadImage(): void {
    if (!image) return;
    imageW = image.naturalWidth;
    imageH = image.naturalHeight;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, res.imageTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // Size the canvas to a whole number of physical-pixel cells so every glyph is pixel-aligned.
  function layout(a: GlyphAtlas): Grid {
    const ratio = dpr();
    const box = options.getMaxBox();
    const next = computeGrid(
      imageW, imageH, a.cellW, a.cellH, box.width * ratio, box.height * ratio
    );
    const w = next.cols * a.cellW;
    const h = next.rows * a.cellH;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    canvas.style.width = `${w / ratio}px`;
    canvas.style.height = `${h / ratio}px`;
    gl.viewport(0, 0, w, h);

    if (!grid || grid.cols !== next.cols || grid.rows !== next.rows) {
      grid = next;
      options.onGridChange?.(next);
    }
    return next;
  }

  function draw(): void {
    drawQueued = false;
    if (!image || gl.isContextLost()) return;

    const a = ensureAtlas();
    const g = layout(a);
    const u = res.uniforms;

    gl.useProgram(res.program);
    gl.bindVertexArray(res.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, res.imageTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, res.atlasTex);

    gl.uniform1i(u.u_image, 0);
    gl.uniform1i(u.u_atlas, 1);
    gl.uniform2i(u.u_cell, a.cellW, a.cellH);
    gl.uniform2f(u.u_grid, g.cols, g.rows);
    gl.uniform2f(u.u_imageSize, imageW, imageH);
    gl.uniform1i(u.u_glyphCount, a.glyphCount);
    gl.uniform1f(u.u_contrast, settings.contrast);
    gl.uniform1f(u.u_blackFloor, settings.blackFloor);
    gl.uniform1f(u.u_saturation, settings.saturation);
    gl.uniform1f(u.u_sharpen, settings.sharpen);
    gl.uniform1i(u.u_colorMode, COLOR_MODE_INDEX[settings.colorMode]);
    gl.uniform3fv(u.u_palette, paletteData);
    gl.uniform1i(u.u_paletteCount, paletteCount);
    gl.uniform3f(u.u_duoDark, ...duotone.dark);
    gl.uniform3f(u.u_duoLight, ...duotone.light);
    gl.uniform3f(u.u_bg, ...BACKGROUND_RGB);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Draws only when something changed, so an idle wallpaper costs no GPU time.
  function scheduleDraw(): void {
    if (drawQueued || !image) return;
    drawQueued = true;
    requestAnimationFrame(draw);
  }

  canvas.addEventListener('webglcontextlost', (event) => event.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => {
    try {
      res = createGlResources(gl);
    } catch (error) {
      console.error('[ascii] could not restore the GL context:', error);
      mount.dataset.status = 'unavailable';
      return;
    }
    atlasStale = true;
    uploadImage();
    scheduleDraw();
  });

  return {
    setImage(img) {
      if (img.naturalWidth === 0 || img.naturalHeight === 0) return;
      image = img;
      uploadImage();
      mount.dataset.hasImage = 'true';
      scheduleDraw();
    },

    setPalette(dominant, palette) {
      const colors: Rgb01[] = buildPalette(dominant, palette, MAX_PALETTE);
      paletteData.fill(0);
      colors.forEach((rgb, i) => paletteData.set(rgb, i * 3));
      paletteCount = colors.length;
      duotone = pickDuotone(colors);
      scheduleDraw();
    },

    updateSettings(patch) {
      Object.assign(settings, patch);
      scheduleDraw();
    },

    resize() {
      scheduleDraw();
    },

    clear() {
      image = null;
      grid = null;
      mount.dataset.hasImage = 'false';
      options.onGridChange?.(null);
    },
  };
}
