import {
  AudioFrame,
  createAudioAnalyzer,
  ResolvedAudioSignals,
  resolveAudioSignals,
} from '../audio';
import { bindMouseListeners, createMouseTracker, MouseFrame } from '../mouse';
import { buildAtlas, GlyphAtlas } from './atlas';
import {
  AsciiSettings,
  BACKGROUND_RGB,
  DEFAULT_ASCII_SETTINGS,
  EXPOSURE_SAMPLE_SIZE,
  IdleMode,
  TRANSITION_DURATIONS_MS,
  TransitionStyle,
  TUNING,
  TYPEWRITER_DURATION_MS,
} from './config';
import { createHudOverlay, HudState } from './hudOverlay';
import {
  chromaBrightness,
  computeCoverRect,
  computeExposure,
  computeHudDimAlpha,
  CoverRect,
  easeInOutCubic,
  Exposure,
  formatClock,
  getClockDigits,
  Grid,
  hexToRgb01,
  pickAmbientColors,
  Rgb01,
} from './math';
import { BLOOM_FRAGMENT_SHADER, COMPOSITE_FRAGMENT_SHADER } from './postShaders';
import { FRAGMENT_SHADER, VERTEX_SHADER } from './shaders';

const VIEWPORT_FILL = 0.84;
const CAPTION_RESERVED_CSS_PX = 34;
const IDLE_FAST_FRAME_MS = 33; // ~30 fps for animated Torus / Scope / Static / VHS idle
const IDLE_PROMPT_FRAME_MS = 250; // 4 Hz for standby Terminal Prompt without VHS

export interface AsciiRenderer {
  setImage(img: HTMLImageElement): void;
  setPalette(dominant: string | null, palette: string[], fallbacks?: string[]): void;
  setHud(hud: Omit<HudState, 'swatches' | 'accent'>): void;
  setAudioSamples(bins: ArrayLike<number>): void;
  setPlaybackState(playing: boolean, paused: boolean): void;
  updateSettings(patch: Partial<AsciiSettings>): void;
  resize(): void;
  clear(): void;
}

const NOOP_RENDERER: AsciiRenderer = {
  setImage() {},
  setPalette() {},
  setHud() {},
  setAudioSamples() {},
  setPlaybackState() {},
  updateSettings() {},
  resize() {},
  clear() {},
};

const IDENTITY_EXPOSURE: Exposure = { low: 0, high: 1 };
const DEFAULT_ACCENT: Rgb01 = [0.42, 0.56, 0.85];

const TRANS_MODE_ID: Record<TransitionStyle, number> = {
  none: 0,
  scanline: 1,
  beam: 3,
  signal: 4,
};

const IDLE_MODE_ID: Record<IdleMode, number> = {
  off: 0,
  prompt: 1,
  torus: 2,
  scope: 3,
  static: 4,
};

const ASCII_UNIFORMS = [
  'u_image', 'u_prevImage', 'u_atlas', 'u_resolution',
  'u_coverOrigin', 'u_coverSize', 'u_hasImage', 'u_coverAlpha',
  'u_grid', 'u_imageSize', 'u_expLow', 'u_expHigh',
  'u_prevOrigin', 'u_prevSize', 'u_hasPrev', 'u_prevAlpha',
  'u_prevGrid', 'u_prevImageSize', 'u_prevExpLow', 'u_prevExpHigh',
  'u_cell', 'u_glyphCount', 'u_edgeIndices', 'u_contrast', 'u_blackFloor', 'u_sharpen',
  'u_chromaWeight', 'u_saturation',
  'u_transMode', 'u_transProgress', 'u_transKind', 'u_transSeed',
  'u_idleMode', 'u_idleTime', 'u_idleAlpha', 'u_idleCenterX', 'u_idleColor',
  'u_clockDigits', 'u_clockMeta',
  'u_washA', 'u_washB', 'u_washC', 'u_washStrength', 'u_bg',
  'u_audioBass', 'u_audioMid', 'u_audioTreble', 'u_audioBeat', 'u_audioStrength', 'u_audioTime',
  'u_mousePx', 'u_mouseActive',
] as const;

const BLOOM_UNIFORMS = ['u_tex', 'u_hud', 'u_outSize', 'u_dir', 'u_extract'] as const;

const COMP_UNIFORMS = [
  'u_ascii', 'u_hud', 'u_bloom', 'u_resolution', 'u_time', 'u_bloomStrength',
  'u_fisheye', 'u_vhs', 'u_bg', 'u_audioBass', 'u_audioEnergy',
  'u_audioBeat', 'u_audioStrength', 'u_mouse',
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
  prevImageTex: WebGLTexture;
  atlasTex: WebGLTexture;
  hudTex: WebGLTexture;
  ascii: ProgramBundle<(typeof ASCII_UNIFORMS)[number]>;
  bloom: ProgramBundle<(typeof BLOOM_UNIFORMS)[number]>;
  comp: ProgramBundle<(typeof COMP_UNIFORMS)[number]>;
  fboScene: RenderTarget;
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

function initBlankTexture(gl: WebGL2RenderingContext, tex: WebGLTexture): void {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([0, 0, 0, 0])
  );
}

/** Clear texture units before switching FBOs to prevent ANGLE D3D11 SRV/RTV feedback hazards. */
function unbindTextureUnits(gl: WebGL2RenderingContext): void {
  for (let unit = 0; unit < 4; unit++) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
}

function createGlResources(gl: WebGL2RenderingContext): GlResources {
  const vert = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const ascii = linkProgram(gl, vert, FRAGMENT_SHADER, ASCII_UNIFORMS);
  const bloom = linkProgram(gl, vert, BLOOM_FRAGMENT_SHADER, BLOOM_UNIFORMS);
  const comp = linkProgram(gl, vert, COMPOSITE_FRAGMENT_SHADER, COMP_UNIFORMS);
  gl.deleteShader(vert);

  const vao = gl.createVertexArray();
  const imageTex = gl.createTexture();
  const prevImageTex = gl.createTexture();
  const atlasTex = gl.createTexture();
  const hudTex = gl.createTexture();
  if (!vao || !imageTex || !prevImageTex || !atlasTex || !hudTex) {
    throw new Error('Could not create GL objects');
  }

  initBlankTexture(gl, imageTex);
  initBlankTexture(gl, prevImageTex);
  initBlankTexture(gl, atlasTex);
  initBlankTexture(gl, hudTex);
  gl.bindTexture(gl.TEXTURE_2D, null);

  return {
    vao,
    imageTex,
    prevImageTex,
    atlasTex,
    hudTex,
    ascii,
    bloom,
    comp,
    fboScene: createTarget(gl),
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

function lerpRgb(cur: Rgb01, dst: Rgb01, alpha: number): boolean {
  let moved = false;
  for (let i = 0; i < 3; i++) {
    const diff = dst[i] - cur[i];
    if (Math.abs(diff) > 0.002) {
      cur[i] += diff * alpha;
      moved = true;
    } else {
      cur[i] = dst[i];
    }
  }
  return moved;
}

export function createAsciiRenderer(mount: HTMLElement): AsciiRenderer {
  mount.dataset.hasImage = 'false';

  const canvas = document.createElement('canvas');
  canvas.className = 'crt-canvas';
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

  const hudOverlay = createHudOverlay();
  const settings: AsciiSettings = { ...DEFAULT_ASCII_SETTINGS };

  let image: HTMLImageElement | null = null;
  let imageW = 0;
  let imageH = 0;
  let exposure: Exposure = IDENTITY_EXPOSURE;

  // Outgoing cover snapshot for transitions
  let hasPrev = false;
  let prevW = 0;
  let prevH = 0;
  let prevExposure: Exposure = IDENTITY_EXPOSURE;
  let prevCoverAlpha = 1.0;

  // Transition clock (0 = switch, 1 = enter, 2 = exit)
  let transActive = false;
  let transKind: 0 | 1 | 2 = 0;
  let transMode: TransitionStyle = 'none';
  let transStartMs = 0;
  let transDurationMs = 0;
  let transSeed = 0;

  // Typewriter reveal for track caption
  let captionRevealStartMs = 0;
  let captionTypeActive = false;
  let lastTrackKey = '';

  let atlas: GlyphAtlas | null = null;
  let atlasStale = true;
  let imageStale = false;
  let grid: Grid | null = null;
  let playing = false;
  let paused = false;

  // ColorThief ambient & pause glow state with smooth ~550ms CRT phosphor crossfades
  let currentWash: [Rgb01, Rgb01, Rgb01] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  let targetWash: [Rgb01, Rgb01, Rgb01] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  let currentWashStrength = 0;
  let targetWashStrength = 0;
  let washTransitioning = false;

  let currentCoverAlpha = 1.0;
  let targetCoverAlpha = 1.0;
  let coverAlphaTransitioning = false;

  let paletteSwatches: Rgb01[] = [];
  let hudAccent: Rgb01 = [...DEFAULT_ACCENT];
  let hudState: Omit<HudState, 'swatches' | 'accent'> = {
    hasImage: false,
    playing: false,
    paused: false,
    title: '',
    artist: '',
    albumTitle: '',
    progressPct: 't --.--%',
    clockText: '--:-- / --:--',
    progressRatio: 0,
  };

  let sceneDirty = true;
  let hudTexDirty = true;
  let bloomDirty = true;
  let rafId: number | null = null;
  let drawQueued = false;
  let lastTickMs = performance.now();
  let lastDrawnMs = 0;
  let lastTimeSec = 0;
  let idleTimeSec = 0;
  let audioTimeSec = 0;

  const audioAnalyzer = createAudioAnalyzer();
  const mouseTracker = createMouseTracker();
  let audioFrame: AudioFrame = audioAnalyzer.step(0.016);
  let resolvedAudio: ResolvedAudioSignals = resolveAudioSignals(
    audioFrame,
    settings.audioTransients
  );
  let mouseFrame: MouseFrame = mouseTracker.step(performance.now(), 0.016);
  let audioWakePending = false;
  let mouseWakePending = false;

  function dpr(): number {
    return window.devicePixelRatio || 1;
  }

  function forceIdle(): boolean {
    return settings.alwaysShowIdle && settings.idleMode !== 'off';
  }

  function effectiveImage(): HTMLImageElement | null {
    return forceIdle() ? null : image;
  }

  function washEnabled(): boolean {
    return Boolean(effectiveImage()) && settings.ambientWash > 0;
  }

  function updateWashTarget(): void {
    const nextStrength = washEnabled()
      ? settings.ambientWash * (paused ? 0.55 : 1.0)
      : 0.0;
    if (Math.abs(nextStrength - targetWashStrength) > 0.001) {
      targetWashStrength = nextStrength;
      washTransitioning = true;
    }
  }

  function swapImageHandles(): void {
    const tmp = res.imageTex;
    res.imageTex = res.prevImageTex;
    res.prevImageTex = tmp;
  }

  function snapshotActiveToPrev(): void {
    if (!image) return;
    swapImageHandles();
    hasPrev = true;
    prevW = imageW;
    prevH = imageH;
    prevExposure = exposure;
    prevCoverAlpha = currentCoverAlpha;
  }

  function startTransition(kind: 0 | 1 | 2, now: number): void {
    if (settings.transitionStyle === 'none') {
      transActive = false;
      hasPrev = false;
      return;
    }
    transKind = kind;
    transMode = settings.transitionStyle;
    transStartMs = now;
    const durations = TRANSITION_DURATIONS_MS[transMode];
    transDurationMs = kind === 0 ? durations.switch : kind === 1 ? durations.enter : durations.exit;
    transSeed = ((transSeed + 1.37) % 97.0);
    transActive = true;
    sceneDirty = true;
    bloomDirty = true;
  }

  function ensureAtlas(): GlyphAtlas {
    const cellH = Math.max(6, Math.round(settings.cellSize * dpr()));
    if (!atlas || atlas.cellH !== cellH || atlas.rampStyle !== settings.rampStyle) {
      atlas = buildAtlas(cellH, settings.rampStyle);
      atlasStale = true;
      sceneDirty = true;
    }
    if (atlasStale) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, res.atlasTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas);
      atlasStale = false;
    }
    return atlas;
  }

  function uploadPendingImage(): void {
    if (!imageStale || !image) return;
    imageW = image.naturalWidth;
    imageH = image.naturalHeight;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, res.imageTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    imageStale = false;
  }

  function layout(a: GlyphAtlas): {
    width: number;
    height: number;
    ratio: number;
    rect: CoverRect | null;
    prevRect: CoverRect | null;
  } {
    const ratio = dpr();
    const w = Math.max(1, Math.round(window.innerWidth * ratio));
    const h = Math.max(1, Math.round(window.innerHeight * ratio));

    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      sceneDirty = true;
    }

    sizeTarget(gl, res.fboScene, w, h);
    const bw = Math.max(1, w >> 1);
    const bh = Math.max(1, h >> 1);
    sizeTarget(gl, res.fboBloomA, bw, bh);
    sizeTarget(gl, res.fboBloomB, bw, bh);

    const captionReserve =
      settings.captionStyle !== 'off' ? Math.round(CAPTION_RESERVED_CSS_PX * ratio) : 0;

    const activeImg = effectiveImage();
    const prevRect =
      !forceIdle() && hasPrev && prevW > 0 && prevH > 0
        ? computeCoverRect(
            w,
            h,
            prevW,
            prevH,
            a.cellW,
            a.cellH,
            VIEWPORT_FILL,
            0,
            captionReserve
          )
        : null;

    if (!activeImg) {
      grid = null;
      return { width: w, height: h, ratio, rect: null, prevRect };
    }

    const rect = computeCoverRect(
      w,
      h,
      imageW,
      imageH,
      a.cellW,
      a.cellH,
      VIEWPORT_FILL,
      0,
      captionReserve
    );

    if (!grid || grid.cols !== rect.cols || grid.rows !== rect.rows) {
      grid = { cols: rect.cols, rows: rect.rows };
      sceneDirty = true;
    }

    return { width: w, height: h, ratio, rect, prevRect };
  }

  function syncHudTexture(
    now: number,
    w: number,
    h: number,
    ratio: number,
    rect: CoverRect | null,
    idleAlpha: number
  ): void {
    const activeImg = effectiveImage();
    let captionReveal = 1;
    if (captionTypeActive && activeImg) {
      const elapsed = Math.max(0, now - captionRevealStartMs);
      if (elapsed >= TYPEWRITER_DURATION_MS) {
        captionTypeActive = false;
      } else {
        captionReveal = elapsed / TYPEWRITER_DURATION_MS;
      }
    }

    const cursorOn = (now % 1100) < 700;
    const repainted = hudOverlay.paint(
      w,
      h,
      ratio,
      rect,
      {
        ...hudState,
        hasImage: Boolean(activeImg),
        swatches: paletteSwatches,
        accent: hudAccent,
      },
      {
        captionStyle: settings.captionStyle,
        showCaptionSwatches: settings.showCaptionSwatches,
        showCaptionEq: settings.showCaptionEq,
        saturation: settings.saturation,
        captionReveal,
        hudDimAlpha: computeHudDimAlpha(currentCoverAlpha),
        idleMode: settings.idleMode,
        idleAlpha,
        idleColor: settings.idleColor,
        promptCursorOn: cursorOn,
        clockText: formatClock(new Date(), settings.clockFormat),
        showAlbumTitle: settings.showAlbumTitle,
        miniEq: resolvedAudio.miniEq,
      }
    );
    if (repainted || hudTexDirty) {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, res.hudTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, hudOverlay.canvas);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      hudTexDirty = false;
      bloomDirty = true;
    }
  }

  function renderScenePass(
    a: GlyphAtlas,
    w: number,
    h: number,
    rect: CoverRect | null,
    prevRect: CoverRect | null,
    transProgress: number,
    idleAlpha: number
  ): void {
    const u = res.ascii.uniforms;
    unbindTextureUnits(gl);
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.fboScene.fbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(res.ascii.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, res.imageTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, res.atlasTex);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, res.prevImageTex);

    gl.uniform1i(u.u_image, 0);
    gl.uniform1i(u.u_atlas, 1);
    gl.uniform1i(u.u_prevImage, 3);
    gl.uniform2f(u.u_resolution, w, h);

    if (rect) {
      gl.uniform2i(u.u_coverOrigin, rect.x, h - rect.y - rect.height);
      gl.uniform2i(u.u_coverSize, rect.width, rect.height);
      gl.uniform1i(u.u_hasImage, 1);
    } else {
      gl.uniform2i(u.u_coverOrigin, 0, 0);
      gl.uniform2i(u.u_coverSize, 0, 0);
      gl.uniform1i(u.u_hasImage, 0);
    }
    gl.uniform1f(u.u_coverAlpha, currentCoverAlpha);
    gl.uniform2f(u.u_grid, rect ? rect.cols : 1, rect ? rect.rows : 1);
    gl.uniform2f(u.u_imageSize, Math.max(1, imageW), Math.max(1, imageH));
    gl.uniform1f(u.u_expLow, exposure.low);
    gl.uniform1f(u.u_expHigh, exposure.high);

    if (prevRect && hasPrev) {
      gl.uniform2i(u.u_prevOrigin, prevRect.x, h - prevRect.y - prevRect.height);
      gl.uniform2i(u.u_prevSize, prevRect.width, prevRect.height);
      gl.uniform1i(u.u_hasPrev, 1);
    } else {
      gl.uniform2i(u.u_prevOrigin, 0, 0);
      gl.uniform2i(u.u_prevSize, 0, 0);
      gl.uniform1i(u.u_hasPrev, 0);
    }
    gl.uniform1f(u.u_prevAlpha, prevCoverAlpha);
    gl.uniform2f(u.u_prevGrid, prevRect ? prevRect.cols : 1, prevRect ? prevRect.rows : 1);
    gl.uniform2f(u.u_prevImageSize, Math.max(1, prevW), Math.max(1, prevH));
    gl.uniform1f(u.u_prevExpLow, prevExposure.low);
    gl.uniform1f(u.u_prevExpHigh, prevExposure.high);

    gl.uniform2i(u.u_cell, a.cellW, a.cellH);
    gl.uniform1i(u.u_glyphCount, a.glyphCount);
    gl.uniform4i(
      u.u_edgeIndices,
      a.edgeIndices[0],
      a.edgeIndices[1],
      a.edgeIndices[2],
      a.edgeIndices[3]
    );
    gl.uniform1f(u.u_contrast, TUNING.contrast);
    gl.uniform1f(u.u_blackFloor, TUNING.blackFloor);
    gl.uniform1f(u.u_sharpen, TUNING.sharpen);
    gl.uniform1f(u.u_chromaWeight, TUNING.chromaWeight);
    gl.uniform1f(u.u_saturation, settings.saturation);

    gl.uniform1i(u.u_transMode, !forceIdle() && transActive ? TRANS_MODE_ID[transMode] : 0);
    gl.uniform1f(u.u_transProgress, transProgress);
    gl.uniform1i(u.u_transKind, transKind);
    gl.uniform1f(u.u_transSeed, transSeed);

    gl.uniform1i(u.u_idleMode, IDLE_MODE_ID[settings.idleMode]);
    gl.uniform1f(u.u_idleTime, idleTimeSec);
    gl.uniform1f(u.u_idleAlpha, idleAlpha);
    gl.uniform1f(u.u_idleCenterX, 0.5);
    gl.uniform3f(u.u_idleColor, ...settings.idleColor);
    const clk = getClockDigits(new Date(), settings.clockFormat);
    gl.uniform4i(u.u_clockDigits, clk.d0, clk.d1, clk.d2, clk.d3);
    gl.uniform2i(u.u_clockMeta, clk.meridiem, clk.colonOn ? 1 : 0);

    gl.uniform3f(u.u_washA, ...currentWash[0]);
    gl.uniform3f(u.u_washB, ...currentWash[1]);
    gl.uniform3f(u.u_washC, ...currentWash[2]);
    gl.uniform1f(u.u_washStrength, currentWashStrength);
    gl.uniform3f(u.u_bg, ...BACKGROUND_RGB);

    const effAudio = settings.audioReactivity;
    const effMouse = settings.mouseSpotlight ? mouseFrame.active * 0.75 : 0;
    gl.uniform1f(u.u_audioBass, resolvedAudio.bass);
    gl.uniform1f(u.u_audioMid, resolvedAudio.mid);
    gl.uniform1f(u.u_audioTreble, resolvedAudio.treble);
    gl.uniform1f(u.u_audioBeat, resolvedAudio.beat);
    gl.uniform1f(u.u_audioStrength, effAudio);
    gl.uniform1f(u.u_audioTime, audioTimeSec);
    gl.uniform2f(u.u_mousePx, mouseFrame.x * w, (1 - mouseFrame.y) * h);
    gl.uniform1f(u.u_mouseActive, effMouse);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    sceneDirty = false;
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
    unbindTextureUnits(gl);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
    gl.viewport(0, 0, dst.width, dst.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, res.hudTex);
    gl.uniform1i(u.u_tex, 0);
    gl.uniform1i(u.u_hud, 2);
    gl.uniform2f(u.u_outSize, dst.width, dst.height);
    gl.uniform2f(u.u_dir, dx, dy);
    gl.uniform1i(u.u_extract, extract ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function renderBloomPass(): void {
    const bw = res.fboBloomA.width;
    const bh = res.fboBloomA.height;
    gl.useProgram(res.bloom.program);
    runBloomStep(res.fboScene.tex, res.fboBloomA, 1.25 / bw, 0, true);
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
    gl.bindTexture(gl.TEXTURE_2D, res.fboScene.tex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, res.fboBloomB.tex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, res.hudTex);

    gl.uniform1i(u.u_ascii, 0);
    gl.uniform1i(u.u_bloom, 1);
    gl.uniform1i(u.u_hud, 2);
    gl.uniform2f(u.u_resolution, w, h);
    gl.uniform1f(u.u_time, timeSec);
    gl.uniform1f(u.u_bloomStrength, settings.bloom);
    gl.uniform1f(u.u_fisheye, settings.fisheye);
    gl.uniform1f(u.u_vhs, settings.vhs);
    gl.uniform3f(u.u_bg, ...BACKGROUND_RGB);
    gl.uniform1f(u.u_audioBass, resolvedAudio.bass);
    gl.uniform1f(u.u_audioEnergy, resolvedAudio.energy);
    gl.uniform1f(u.u_audioBeat, resolvedAudio.beat);
    gl.uniform1f(u.u_audioStrength, settings.audioReactivity);
    const spotScale = settings.mouseSpotlight ? mouseFrame.active * 0.75 : 0;
    gl.uniform2f(
      u.u_mouse,
      (mouseFrame.x * 2 - 1) * spotScale,
      ((1 - mouseFrame.y) * 2 - 1) * spotScale
    );

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    unbindTextureUnits(gl);
  }

  function advanceDampers(dtSec: number): void {
    if (!washTransitioning && !coverAlphaTransitioning) return;
    const alpha = 1 - Math.exp(-Math.min(0.1, Math.max(0.001, dtSec)) * 5.5);

    if (washTransitioning) {
      let washMoved = false;
      for (let i = 0; i < 3; i++) {
        if (lerpRgb(currentWash[i], targetWash[i], alpha)) washMoved = true;
      }
      const sDiff = targetWashStrength - currentWashStrength;
      if (Math.abs(sDiff) > 0.002) {
        currentWashStrength += sDiff * alpha;
        washMoved = true;
      } else {
        currentWashStrength = targetWashStrength;
      }
      washTransitioning = washMoved;
    }

    if (coverAlphaTransitioning) {
      const aDiff = targetCoverAlpha - currentCoverAlpha;
      if (Math.abs(aDiff) > 0.002) {
        currentCoverAlpha += aDiff * alpha;
      } else {
        currentCoverAlpha = targetCoverAlpha;
        coverAlphaTransitioning = false;
      }
    }

    sceneDirty = true;
  }

  function advanceTimeAndTransition(now: number): {
    dtSec: number;
    transProgress: number;
    idleAlpha: number;
  } {
    const dtSec = Math.min(0.25, Math.max(0, (now - lastTickMs) / 1000));
    lastTickMs = now;

    const prevAudioActive = audioFrame.active;
    const prevMouseActive = mouseFrame.active > 0;
    audioFrame = audioAnalyzer.step(dtSec);
    resolvedAudio = resolveAudioSignals(audioFrame, settings.audioTransients);
    mouseFrame = mouseTracker.step(now, dtSec);
    if (audioFrame.active) audioWakePending = false;
    if (mouseFrame.active > 0) mouseWakePending = false;

    const liveAudio = audioFrame.active && settings.audioReactivity > 0;
    const liveMouse = mouseFrame.active > 0 && settings.mouseSpotlight;
    if (liveAudio) {
      audioTimeSec = (audioTimeSec + dtSec) % 3600;
    }
    if (liveAudio || liveMouse || prevAudioActive !== audioFrame.active || prevMouseActive !== (mouseFrame.active > 0)) {
      sceneDirty = true;
    }

    const activeImg = effectiveImage();
    if (
      (playing && activeImg && settings.vhs > 0) ||
      (!forceIdle() && transActive) ||
      liveAudio ||
      (!activeImg && settings.idleMode !== 'off' && settings.vhs > 0)
    ) {
      lastTimeSec = (lastTimeSec + dtSec) % 3600;
    }
    if (!activeImg || (!forceIdle() && transActive && (transKind === 1 || transKind === 2))) {
      if (settings.idleMode === 'torus' || settings.idleMode === 'scope' || settings.idleMode === 'static') {
        const speedBoost = 1 + (liveAudio ? resolvedAudio.energy * 1.15 * settings.audioReactivity : 0);
        idleTimeSec = (idleTimeSec + dtSec * speedBoost) % 3600;
        sceneDirty = true;
      }
    }

    let transProgress = 1;
    if (transActive) {
      const raw = (now - transStartMs) / Math.max(1, transDurationMs);
      if (raw >= 1) {
        transActive = false;
        hasPrev = false;
        transProgress = 1;
      } else {
        transProgress = easeInOutCubic(raw);
      }
      sceneDirty = true;
    }

    let idleAlpha = 0;
    if (forceIdle() || (!activeImg && !transActive)) {
      idleAlpha = 1;
    } else if (transActive && transKind === 1) {
      idleAlpha = 1 - transProgress;
    } else if (transActive && transKind === 2) {
      idleAlpha = transProgress;
    }

    return { dtSec, transProgress, idleAlpha };
  }

  function drawFrame(): void {
    if (gl.isContextLost()) return;
    const now = performance.now();
    lastDrawnMs = now;
    const { dtSec, transProgress, idleAlpha } = advanceTimeAndTransition(now);
    advanceDampers(dtSec);

    gl.bindVertexArray(res.vao);
    const a = ensureAtlas();
    uploadPendingImage();
    const { width: w, height: h, ratio, rect, prevRect } = layout(a);

    syncHudTexture(now, w, h, ratio, rect, idleAlpha);
    if (sceneDirty) {
      renderScenePass(a, w, h, rect, prevRect, transProgress, idleAlpha);
    }
    if (bloomDirty && settings.bloom > 0) renderBloomPass();
    renderCompositePass(w, h, lastTimeSec);
  }

  function captionEqActive(): boolean {
    return Boolean(effectiveImage()) && settings.captionStyle !== 'off' && settings.showCaptionEq;
  }

  function shouldAnimate(): boolean {
    const activeImg = effectiveImage();
    if ((!forceIdle() && (transActive || captionTypeActive)) || washTransitioning || coverAlphaTransitioning) {
      return true;
    }
    if (
      (audioFrame.active || audioWakePending) &&
      (settings.audioReactivity > 0 || captionEqActive())
    ) {
      return true;
    }
    if ((mouseFrame.active > 0 || mouseWakePending) && settings.mouseSpotlight) {
      return true;
    }
    if (Boolean(activeImg) && playing && settings.vhs > 0) return true;
    if (!activeImg && settings.idleMode !== 'off') return true;
    return false;
  }

  function getMinFrameGapMs(): number {
    const activeImg = effectiveImage();
    const liveAudio =
      (audioFrame.active || audioWakePending) &&
      (settings.audioReactivity > 0 || captionEqActive());
    const liveMouse = (mouseFrame.active > 0 || mouseWakePending) && settings.mouseSpotlight;
    if (
      (!forceIdle() && (transActive || captionTypeActive)) ||
      washTransitioning ||
      coverAlphaTransitioning ||
      liveAudio ||
      liveMouse ||
      (Boolean(activeImg) && playing)
    ) {
      return 0; // Full 60 fps during transitions, typewriter, fade, live audio/mouse, and playback
    }
    if (!activeImg && settings.idleMode === 'prompt' && settings.vhs <= 0) {
      return IDLE_PROMPT_FRAME_MS;
    }
    if (!activeImg && settings.idleMode !== 'off') {
      return IDLE_FAST_FRAME_MS;
    }
    return 0;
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

    lastTickMs = performance.now();
    const tick = (): void => {
      const now = performance.now();
      const gap = getMinFrameGapMs();
      if (gap === 0 || now - lastDrawnMs >= gap) {
        drawFrame();
      }
      if (shouldAnimate()) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };
    rafId = requestAnimationFrame(tick);
  }

  function scheduleDraw(): void {
    if (shouldAnimate()) {
      syncLoop();
    }
    if (rafId !== null || drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => {
      drawQueued = false;
      if (rafId === null) {
        drawFrame();
      }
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
    hasPrev = false;
    transActive = false;
    atlasStale = true;
    imageStale = Boolean(image);
    hudTexDirty = true;
    sceneDirty = true;
    bloomDirty = true;
    scheduleDraw();
  });

  bindMouseListeners(mouseTracker, () => {
    if (!settings.mouseSpotlight) return;
    mouseWakePending = true;
    sceneDirty = true;
    scheduleDraw();
  });

  return {
    setImage(img) {
      if (img.naturalWidth === 0 || img.naturalHeight === 0) return;
      const hadCover = Boolean(image);
      if (hadCover && !imageStale) {
        snapshotActiveToPrev();
      }
      const kind: 0 | 1 | 2 = hadCover || hasPrev ? 0 : 1;

      if (!hadCover && !hasPrev) {
        currentCoverAlpha = targetCoverAlpha;
        coverAlphaTransitioning = false;
      }

      image = img;
      imageW = img.naturalWidth;
      imageH = img.naturalHeight;
      exposure = measureExposure(img);
      imageStale = true;
      updateWashTarget();

      const now = performance.now();
      startTransition(kind, now);
      if (settings.transitionStyle !== 'none') {
        captionRevealStartMs = now;
        captionTypeActive = true;
      } else {
        captionTypeActive = false;
      }

      sceneDirty = true;
      bloomDirty = true;
      mount.dataset.hasImage = 'true';
      syncLoop();
      scheduleDraw();
    },

    setPalette(dominant, palette, fallbacks = []) {
      targetWash = pickAmbientColors(dominant, palette, fallbacks);
      const allHex = [...(dominant ? [dominant] : []), ...palette, ...fallbacks];
      const swatches: Rgb01[] = [];
      const seen = new Set<string>();
      for (const hex of allHex) {
        const key = hex.trim().toLowerCase();
        if (seen.has(key)) continue;
        const rgb = hexToRgb01(key);
        if (!rgb) continue;
        seen.add(key);
        swatches.push(rgb);
        if (swatches.length === 6) break;
      }
      paletteSwatches = swatches;
      hudAccent = targetWash[0] ? [...targetWash[0]] : [...DEFAULT_ACCENT];
      if (currentWashStrength <= 0.005) {
        currentWash = [[...targetWash[0]], [...targetWash[1]], [...targetWash[2]]];
      }
      if (washEnabled()) {
        washTransitioning = true;
        updateWashTarget();
      }
      syncLoop();
      scheduleDraw();
    },

    setHud(hud) {
      const nextTrackKey = hud.title || hud.artist ? `${hud.title}|${hud.artist}` : '';
      if (nextTrackKey && nextTrackKey !== lastTrackKey) {
        lastTrackKey = nextTrackKey;
        if (settings.transitionStyle !== 'none') {
          captionRevealStartMs = performance.now();
          captionTypeActive = true;
        }
      } else if (!nextTrackKey) {
        lastTrackKey = '';
        captionTypeActive = false;
      }
      hudState = { ...hud };
      syncLoop();
      scheduleDraw();
    },

    setAudioSamples(bins) {
      if (settings.audioReactivity <= 0 && !captionEqActive()) return;
      audioAnalyzer.ingest(bins);
      let hasEnergy = false;
      for (let i = 0; i < bins.length && i < 128; i++) {
        if (Number(bins[i]) > 0.005) {
          hasEnergy = true;
          break;
        }
      }
      if (hasEnergy) {
        audioWakePending = true;
        syncLoop();
        scheduleDraw();
      }
    },

    setPlaybackState(nextPlaying, nextPaused) {
      if (playing === nextPlaying && paused === nextPaused) return;
      playing = nextPlaying;
      paused = nextPaused;
      targetCoverAlpha = nextPaused ? 0.45 : 1.0;
      if (Math.abs(targetCoverAlpha - currentCoverAlpha) > 0.001) {
        coverAlphaTransitioning = true;
      }
      updateWashTarget();
      syncLoop();
      scheduleDraw();
    },

    updateSettings(patch) {
      const sceneChanged =
        (patch.cellSize !== undefined && patch.cellSize !== settings.cellSize) ||
        (patch.saturation !== undefined && patch.saturation !== settings.saturation) ||
        (patch.rampStyle !== undefined && patch.rampStyle !== settings.rampStyle) ||
        (patch.idleMode !== undefined && patch.idleMode !== settings.idleMode) ||
        (patch.alwaysShowIdle !== undefined && patch.alwaysShowIdle !== settings.alwaysShowIdle) ||
        (patch.clockFormat !== undefined && patch.clockFormat !== settings.clockFormat) ||
        (patch.captionStyle !== undefined && patch.captionStyle !== settings.captionStyle) ||
        (patch.showCaptionSwatches !== undefined && patch.showCaptionSwatches !== settings.showCaptionSwatches) ||
        (patch.showCaptionEq !== undefined && patch.showCaptionEq !== settings.showCaptionEq) ||
        (patch.ambientWash !== undefined && patch.ambientWash !== settings.ambientWash) ||
        (patch.audioReactivity !== undefined && patch.audioReactivity !== settings.audioReactivity) ||
        (patch.audioTransients !== undefined && patch.audioTransients !== settings.audioTransients) ||
        (patch.mouseSpotlight !== undefined && patch.mouseSpotlight !== settings.mouseSpotlight) ||
        (patch.showAlbumTitle !== undefined && patch.showAlbumTitle !== settings.showAlbumTitle) ||
        patch.idleColor !== undefined;
      const bloomTurnedOn = settings.bloom === 0 && (patch.bloom ?? 0) > 0;

      Object.assign(settings, patch);
      resolvedAudio = resolveAudioSignals(audioFrame, settings.audioTransients);
      if (settings.transitionStyle === 'none') {
        transActive = false;
        hasPrev = false;
        captionTypeActive = false;
      }
      if (sceneChanged) sceneDirty = true;
      if (sceneChanged || bloomTurnedOn) bloomDirty = true;
      updateWashTarget();
      syncLoop();
      scheduleDraw();
    },

    resize() {
      sceneDirty = true;
      scheduleDraw();
    },

    clear() {
      const hadActiveImage = Boolean(image);
      const now = performance.now();

      if (hadActiveImage && !imageStale && settings.transitionStyle !== 'none') {
        snapshotActiveToPrev();
        currentCoverAlpha = targetCoverAlpha;
        coverAlphaTransitioning = false;
        startTransition(2, now);
      } else if (!hadActiveImage && transActive && transKind === 2) {
        // Already running an exit transition from an earlier stop/disable callback; keep it.
      } else {
        hasPrev = false;
        transActive = false;
        currentWashStrength = 0;
        washTransitioning = false;
        currentCoverAlpha = targetCoverAlpha;
        coverAlphaTransitioning = false;
      }

      image = null;
      imageStale = false;
      grid = null;
      paletteSwatches = [];
      hudAccent = [...DEFAULT_ACCENT];
      lastTrackKey = '';
      captionTypeActive = false;
      hudState = {
        hasImage: false,
        playing: false,
        paused: false,
        title: '',
        artist: '',
        albumTitle: '',
        progressPct: 't --.--%',
        clockText: '--:-- / --:--',
        progressRatio: 0,
      };

      targetWashStrength = 0;
      if (hasPrev && transActive) {
        washTransitioning = true;
      }

      sceneDirty = true;
      bloomDirty = true;
      mount.dataset.hasImage = 'false';
      syncLoop();
      scheduleDraw();
    },
  };
}
