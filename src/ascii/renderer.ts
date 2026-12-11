import { buildAtlas, GlyphAtlas } from './atlas';
import {
  AsciiSettings,
  BACKGROUND_RGB,
  DEFAULT_ASCII_SETTINGS,
  EXPOSURE_SAMPLE_SIZE,
  TUNING,
} from './config';
import { chromaBrightness, computeExposure, computeGrid, Exposure, Grid } from './math';
import { BLOOM_FRAGMENT_SHADER, COMPOSITE_FRAGMENT_SHADER } from './postShaders';
import { FRAGMENT_SHADER, VERTEX_SHADER } from './shaders';

export interface MaxBox {
  width: number;
  height: number;
}

export interface AsciiRendererOptions {
  /** Largest CSS-pixel box the ASCII canvas may fill. */
  getMaxBox: () => MaxBox;
  onGridChange?: (grid: Grid | null) => void;
  onExposureChange?: (exposure: Exposure | null) => void;
}

export interface AsciiRenderer {
  setImage(img: HTMLImageElement): void;
  setPlaying(playing: boolean): void;
  updateSettings(patch: Partial<AsciiSettings>): void;
  resize(): void;
  clear(): void;
}

const NOOP_RENDERER: AsciiRenderer = {
  setImage() {},
  setPlaying() {},
  updateSettings() {},
  resize() {},
  clear() {},
};

const IDENTITY_EXPOSURE: Exposure = { low: 0, high: 1 };

const ASCII_UNIFORMS = [
  'u_image', 'u_atlas', 'u_cell', 'u_grid', 'u_imageSize', 'u_glyphCount',
  'u_expLow', 'u_expHigh', 'u_contrast', 'u_blackFloor', 'u_sharpen', 'u_chromaWeight',
  'u_saturation', 'u_bg',
] as const;

const BLOOM_UNIFORMS = ['u_tex', 'u_outSize', 'u_dir', 'u_extract'] as const;

const COMP_UNIFORMS = [
  'u_ascii', 'u_bloom', 'u_resolution', 'u_time', 'u_bloomStrength', 'u_fisheye',
  'u_vhs', 'u_bg', 'u_audioBass', 'u_audioEnergy', 'u_mouse',
] as const;

interface ProgramBundle<K extends string> {
  program: WebGLProgram;
  uniforms: Record<K, WebGLUniformLocation | null>;
}

interface RenderTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  width: number;
  height: number;
}

interface GlResources {
  vao: WebGLVertexArrayObject;
  imageTex: WebGLTexture;
  atlasTex: WebGLTexture;
  ascii: ProgramBundle<(typeof ASCII_UNIFORMS)[number]>;
  bloom: ProgramBundle<(typeof BLOOM_UNIFORMS)[number]>;
  comp: ProgramBundle<(typeof COMP_UNIFORMS)[number]>;
  fboAscii: RenderTarget;
  fboBloomA: RenderTarget;
  fboBloomB: RenderTarget;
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

function linkProgram<K extends string>(
  gl: WebGL2RenderingContext,
  vert: WebGLShader,
  fragSource: string,
  uniformNames: readonly K[]
): ProgramBundle<K> {
  const program = gl.createProgram();
  if (!program) throw new Error('Could not create program');
  const frag = compile(gl, gl.FRAGMENT_SHADER, fragSource);
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Program link failed: ${gl.getProgramInfoLog(program)}`);
  }

  const uniforms = {} as Record<K, WebGLUniformLocation | null>;
  for (const name of uniformNames) {
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
}

function createTarget(gl: WebGL2RenderingContext): RenderTarget {
  const fbo = gl.createFramebuffer();
  const tex = gl.createTexture();
  if (!fbo || !tex) throw new Error('Could not create framebuffer');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return { fbo, tex, width: 0, height: 0 };
}

function sizeTarget(gl: WebGL2RenderingContext, target: RenderTarget, w: number, h: number): void {
  if (target.width === w && target.height === h) return;
  target.width = w;
  target.height = h;
  gl.bindTexture(gl.TEXTURE_2D, target.tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.tex, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error('Framebuffer incomplete');
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

function createGlResources(gl: WebGL2RenderingContext): GlResources {
  const vert = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const ascii = linkProgram(gl, vert, FRAGMENT_SHADER, ASCII_UNIFORMS);
  const bloom = linkProgram(gl, vert, BLOOM_FRAGMENT_SHADER, BLOOM_UNIFORMS);
  const comp = linkProgram(gl, vert, COMPOSITE_FRAGMENT_SHADER, COMP_UNIFORMS);
  gl.deleteShader(vert);

  const vao = gl.createVertexArray();
  const imageTex = gl.createTexture();
  const atlasTex = gl.createTexture();
  if (!vao || !imageTex || !atlasTex) throw new Error('Could not create GL objects');

  return {
    vao,
    imageTex,
    atlasTex,
    ascii,
    bloom,
    comp,
    fboAscii: createTarget(gl),
    fboBloomA: createTarget(gl),
    fboBloomB: createTarget(gl),
  };
}

/** Measure the brightness range a cover uses, from a tiny downscaled copy (well under 1 ms). */
function measureExposure(img: HTMLImageElement): Exposure {
  try {
    const size = EXPOSURE_SAMPLE_SIZE;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return IDENTITY_EXPOSURE;

    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    const values = new Float32Array(size * size);
    for (let i = 0; i < values.length; i++) {
      values[i] = chromaBrightness(
        data[i * 4] / 255,
        data[i * 4 + 1] / 255,
        data[i * 4 + 2] / 255,
        TUNING.chromaWeight
      );
    }
    return computeExposure(values);
  } catch (error) {
    console.error('[ascii] could not measure exposure:', error);
    return IDENTITY_EXPOSURE;
  }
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

  let image: HTMLImageElement | null = null;
  let imageW = 0;
  let imageH = 0;
  let exposure: Exposure = IDENTITY_EXPOSURE;
  let atlas: GlyphAtlas | null = null;
  let atlasStale = true;
  let grid: Grid | null = null;

  let asciiDirty = true;
  let bloomDirty = true;
  let playing = false;
  let rafId: number | null = null;
  let drawQueued = false;
  let lastTimeSec = 0;
  const startMs = performance.now();

  function dpr(): number {
    return window.devicePixelRatio || 1;
  }

  function ensureAtlas(): GlyphAtlas {
    const cellH = Math.max(6, Math.round(settings.cellSize * dpr()));
    if (!atlas || atlas.cellH !== cellH || atlas.rampStyle !== settings.rampStyle) {
      atlas = buildAtlas(cellH, settings.rampStyle);
      atlasStale = true;
      asciiDirty = true;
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

  function layout(a: GlyphAtlas): { grid: Grid; width: number; height: number } {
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
      asciiDirty = true;
    }
    canvas.style.width = `${w / ratio}px`;
    canvas.style.height = `${h / ratio}px`;

    sizeTarget(gl, res.fboAscii, w, h);
    const bw = Math.max(1, w >> 1);
    const bh = Math.max(1, h >> 1);
    sizeTarget(gl, res.fboBloomA, bw, bh);
    sizeTarget(gl, res.fboBloomB, bw, bh);

    if (!grid || grid.cols !== next.cols || grid.rows !== next.rows) {
      grid = next;
      options.onGridChange?.(next);
    }
    return { grid: next, width: w, height: h };
  }

  function renderAsciiPass(a: GlyphAtlas, g: Grid, w: number, h: number): void {
    const u = res.ascii.uniforms;
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.fboAscii.fbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(res.ascii.program);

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
    gl.uniform1f(u.u_expLow, exposure.low);
    gl.uniform1f(u.u_expHigh, exposure.high);
    gl.uniform1f(u.u_contrast, TUNING.contrast);
    gl.uniform1f(u.u_blackFloor, TUNING.blackFloor);
    gl.uniform1f(u.u_sharpen, TUNING.sharpen);
    gl.uniform1f(u.u_chromaWeight, TUNING.chromaWeight);
    gl.uniform1f(u.u_saturation, settings.saturation);
    gl.uniform3f(u.u_bg, ...BACKGROUND_RGB);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    asciiDirty = false;
    bloomDirty = true;
  }

  function runBloomStep(
    srcTex: WebGLTexture,
    dst: RenderTarget,
    dx: number,
    dy: number,
    extract: boolean
  ): void {
    const u = res.bloom.uniforms;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
    gl.viewport(0, 0, dst.width, dst.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.uniform1i(u.u_tex, 0);
    gl.uniform2f(u.u_outSize, dst.width, dst.height);
    gl.uniform2f(u.u_dir, dx, dy);
    gl.uniform1i(u.u_extract, extract ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function renderBloomPass(): void {
    const bw = res.fboBloomA.width;
    const bh = res.fboBloomA.height;
    gl.useProgram(res.bloom.program);
    // Two separable passes (narrow then wide) give a soft phosphor halo at half resolution.
    runBloomStep(res.fboAscii.tex, res.fboBloomA, 1.25 / bw, 0, true);
    runBloomStep(res.fboBloomA.tex, res.fboBloomB, 0, 1.25 / bh, false);
    runBloomStep(res.fboBloomB.tex, res.fboBloomA, 2.5 / bw, 0, false);
    runBloomStep(res.fboBloomA.tex, res.fboBloomB, 0, 2.5 / bh, false);
    bloomDirty = false;
  }

  function renderCompositePass(w: number, h: number, timeSec: number): void {
    const u = res.comp.uniforms;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(res.comp.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, res.fboAscii.tex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, res.fboBloomB.tex);

    gl.uniform1i(u.u_ascii, 0);
    gl.uniform1i(u.u_bloom, 1);
    gl.uniform2f(u.u_resolution, w, h);
    gl.uniform1f(u.u_time, timeSec);
    gl.uniform1f(u.u_bloomStrength, settings.bloom);
    gl.uniform1f(u.u_fisheye, settings.fisheye);
    gl.uniform1f(u.u_vhs, settings.vhs);
    gl.uniform3f(u.u_bg, ...BACKGROUND_RGB);
    gl.uniform1f(u.u_audioBass, 0);
    gl.uniform1f(u.u_audioEnergy, 0);
    gl.uniform2f(u.u_mouse, 0, 0);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function drawFrame(now: number): void {
    if (!image || gl.isContextLost()) return;
    if (playing) {
      lastTimeSec = ((now - startMs) / 1000) % 3600;
    }

    gl.bindVertexArray(res.vao);
    const a = ensureAtlas();
    const { grid: g, width: w, height: h } = layout(a);

    if (asciiDirty) renderAsciiPass(a, g, w, h);
    if (bloomDirty && settings.bloom > 0) renderBloomPass();
    renderCompositePass(w, h, lastTimeSec);
  }

  function shouldAnimate(): boolean {
    return Boolean(image) && playing && settings.vhs > 0;
  }

  function stopLoop(): void {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function syncLoop(): void {
    if (!shouldAnimate()) {
      stopLoop();
      return;
    }
    if (rafId !== null) return;

    const tick = (now: number): void => {
      drawFrame(now);
      if (shouldAnimate()) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };
    rafId = requestAnimationFrame(tick);
  }

  function scheduleDraw(): void {
    if (!image) return;
    if (shouldAnimate()) {
      syncLoop();
      return;
    }
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame((now) => {
      drawQueued = false;
      drawFrame(now);
    });
  }

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    stopLoop();
  });

  canvas.addEventListener('webglcontextrestored', () => {
    try {
      res = createGlResources(gl);
    } catch (error) {
      console.error('[ascii] could not restore the GL context:', error);
      mount.dataset.status = 'unavailable';
      return;
    }
    atlasStale = true;
    asciiDirty = true;
    bloomDirty = true;
    uploadImage();
    scheduleDraw();
  });

  return {
    setImage(img) {
      if (img.naturalWidth === 0 || img.naturalHeight === 0) return;
      image = img;
      exposure = measureExposure(img);
      options.onExposureChange?.(exposure);
      uploadImage();
      asciiDirty = true;
      bloomDirty = true;
      mount.dataset.hasImage = 'true';
      scheduleDraw();
    },

    setPlaying(nextPlaying) {
      if (playing === nextPlaying) return;
      playing = nextPlaying;
      syncLoop();
    },

    updateSettings(patch) {
      const asciiChanged =
        (patch.cellSize !== undefined && patch.cellSize !== settings.cellSize) ||
        (patch.saturation !== undefined && patch.saturation !== settings.saturation) ||
        (patch.rampStyle !== undefined && patch.rampStyle !== settings.rampStyle);
      const bloomTurnedOn = settings.bloom === 0 && (patch.bloom ?? 0) > 0;

      Object.assign(settings, patch);
      if (asciiChanged) asciiDirty = true;
      if (asciiChanged || bloomTurnedOn) bloomDirty = true;
      syncLoop();
      scheduleDraw();
    },

    resize() {
      scheduleDraw();
    },

    clear() {
      image = null;
      grid = null;
      stopLoop();
      mount.dataset.hasImage = 'false';
      options.onGridChange?.(null);
      options.onExposureChange?.(null);
    },
  };
}
