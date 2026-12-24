import {
  chromaBrightness,
  computeCropUvRect,
  computeExportScale,
  computeExposure,
  computeLogicalSize,
  hexToRgb01,
  runAtkinsonDither,
} from './core';
import type { CropUvRect, Exposure } from './core';
import {
  DISPLAY_FRAGMENT_SHADER,
  DITHER_FRAGMENT_SHADER,
  FULLSCREEN_VERTEX_SHADER,
  PREPROCESS_FRAGMENT_SHADER,
} from './shaders';
import type { CropState, PfpSettings } from './types';

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Could not allocate shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function linkProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const program = gl.createProgram();
  if (!program) throw new Error('Could not allocate program');
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) || 'Unknown program link error';
    gl.deleteProgram(program);
    throw new Error(info);
  }
  return program;
}

function createTexture(
  gl: WebGL2RenderingContext,
  filter: number,
  wrap = gl.CLAMP_TO_EDGE
): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('Could not allocate texture');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  return tex;
}

function flipRowsRgba(src: Uint8Array, width: number, height: number): Uint8Array {
  const rowBytes = width * 4;
  const dst = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    const srcOff = (height - 1 - y) * rowBytes;
    const dstOff = y * rowBytes;
    dst.set(src.subarray(srcOff, srcOff + rowBytes), dstOff);
  }
  return dst;
}

export class PfpRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly preProg: WebGLProgram;
  private readonly ditherProg: WebGLProgram;
  private readonly displayProg: WebGLProgram;

  private readonly srcTex: WebGLTexture;
  private readonly fgMaskTex: WebGLTexture;
  private readonly preTex: WebGLTexture;
  private readonly preFbo: WebGLFramebuffer;
  private readonly outTex: WebGLTexture;
  private readonly outFbo: WebGLFramebuffer;
  private readonly atkinsonTex: WebGLTexture;

  private readonly sampleCanvas: HTMLCanvasElement;
  private readonly sampleCtx: CanvasRenderingContext2D;
  private readonly maskSampleCanvas: HTMLCanvasElement;
  private readonly maskSampleCtx: CanvasRenderingContext2D;

  private image: HTMLImageElement | null = null;
  private maskSource: HTMLCanvasElement | null = null;
  private maskVersion = 0;
  private imageId = '';
  private srcW = 1;
  private srcH = 1;
  private preW = 0;
  private preH = 0;
  private outW = 0;
  private outH = 0;

  private cachedExposureKey = '';
  private cachedExposure: Exposure = { low: 0, high: 1 };

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      throw new Error('WebGL2 is not available in this browser');
    }
    this.gl = gl;

    this.preProg = linkProgram(gl, FULLSCREEN_VERTEX_SHADER, PREPROCESS_FRAGMENT_SHADER);
    this.ditherProg = linkProgram(gl, FULLSCREEN_VERTEX_SHADER, DITHER_FRAGMENT_SHADER);
    this.displayProg = linkProgram(gl, FULLSCREEN_VERTEX_SHADER, DISPLAY_FRAGMENT_SHADER);

    this.srcTex = createTexture(gl, gl.LINEAR);
    this.fgMaskTex = createTexture(gl, gl.LINEAR);
    this.preTex = createTexture(gl, gl.NEAREST);
    this.outTex = createTexture(gl, gl.NEAREST);
    this.atkinsonTex = createTexture(gl, gl.NEAREST);

    const preFbo = gl.createFramebuffer();
    const outFbo = gl.createFramebuffer();
    if (!preFbo || !outFbo) throw new Error('Could not allocate framebuffers');
    this.preFbo = preFbo;
    this.outFbo = outFbo;

    this.resetMaskTexture();

    this.sampleCanvas = document.createElement('canvas');
    const ctx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Could not allocate 2D scratch canvas');
    this.sampleCtx = ctx;

    this.maskSampleCanvas = document.createElement('canvas');
    const mctx = this.maskSampleCanvas.getContext('2d', { willReadFrequently: true });
    if (!mctx) throw new Error('Could not allocate mask scratch canvas');
    this.maskSampleCtx = mctx;
  }

  private resetMaskTexture(): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.fgMaskTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([255, 255, 255, 255])
    );
  }

  public setImage(id: string, img: HTMLImageElement, maskCanvas: HTMLCanvasElement | null): void {
    const gl = this.gl;
    this.image = img;
    this.imageId = id;
    this.srcW = img.naturalWidth || img.width || 1;
    this.srcH = img.naturalHeight || img.height || 1;
    this.cachedExposureKey = '';

    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);

    this.setMaskSource(maskCanvas);
  }

  public setMaskSource(maskCanvas: HTMLCanvasElement | null): void {
    this.maskSource = maskCanvas;
    this.maskVersion++;
    this.cachedExposureKey = '';
    if (!maskCanvas) {
      this.resetMaskTexture();
      return;
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.fgMaskTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas);
  }

  public getCropUvRect(settings: PfpSettings, crop: CropState): CropUvRect {
    const { width: logicalW, height: logicalH } = computeLogicalSize(
      this.srcW,
      this.srcH,
      settings.pixelWidth,
      settings.aspectMode
    );
    return computeCropUvRect(this.srcW, this.srcH, logicalW, logicalH, crop);
  }

  private ensurePreSize(width: number, height: number): void {
    if (this.preW === width && this.preH === height) return;
    const gl = this.gl;
    this.preW = width;
    this.preH = height;

    gl.bindTexture(gl.TEXTURE_2D, this.preTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.preFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.preTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private ensureOutSize(width: number, height: number): void {
    if (this.outW === width && this.outH === height) return;
    const gl = this.gl;
    this.outW = width;
    this.outH = height;

    gl.bindTexture(gl.TEXTURE_2D, this.outTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.outFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.outTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private sampleCroppedRgba(
    source: CanvasImageSource,
    srcW: number,
    srcH: number,
    cropUv: CropUvRect,
    w: number,
    h: number,
    canvas: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D
  ): Uint8ClampedArray {
    canvas.width = w;
    canvas.height = h;
    const sx = cropUv.u0 * srcW;
    const sy = (1 - cropUv.v1) * srcH;
    const sw = (cropUv.u1 - cropUv.u0) * srcW;
    const sh = (cropUv.v1 - cropUv.v0) * srcH;
    ctx.imageSmoothingEnabled = true;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  }

  private getExposure(
    cropUv: CropUvRect,
    chromaWeight: number,
    useCutoutMask: boolean,
    cutoutThreshold: number
  ): Exposure {
    const key = `${this.imageId}|${useCutoutMask ? this.maskVersion : -1}|${cutoutThreshold.toFixed(2)}|${cropUv.u0.toFixed(3)},${cropUv.v0.toFixed(3)},${cropUv.u1.toFixed(3)},${cropUv.v1.toFixed(3)}|${chromaWeight.toFixed(2)}`;
    if (key === this.cachedExposureKey) return this.cachedExposure;
    if (!this.image) return { low: 0, high: 1 };

    const side = 96;
    const data = this.sampleCroppedRgba(
      this.image,
      this.srcW,
      this.srcH,
      cropUv,
      side,
      side,
      this.sampleCanvas,
      this.sampleCtx
    );

    let maskData: Uint8ClampedArray | null = null;
    if (useCutoutMask && this.maskSource) {
      maskData = this.sampleCroppedRgba(
        this.maskSource,
        this.maskSource.width,
        this.maskSource.height,
        cropUv,
        side,
        side,
        this.maskSampleCanvas,
        this.maskSampleCtx
      );
    }

    const threshByte = Math.round(cutoutThreshold * 255);
    const fgLuma: number[] = [];
    const allLuma = new Float32Array(side * side);
    for (let i = 0; i < side * side; i++) {
      const o = i * 4;
      const b = chromaBrightness(data[o] / 255, data[o + 1] / 255, data[o + 2] / 255, chromaWeight);
      allLuma[i] = b;
      if (maskData && maskData[o] >= threshByte) {
        fgLuma.push(b);
      }
    }

    // Measure exposure strictly over foreground pixels when cutout is active so dark rooms or bright skies never skew character contrast.
    this.cachedExposure = computeExposure(fgLuma.length >= 64 ? fgLuma : allLuma);
    this.cachedExposureKey = key;
    return this.cachedExposure;
  }

  private renderPipeline(
    settings: PfpSettings,
    crop: CropState,
    readBackQuantized: boolean
  ): {
    logicalW: number;
    logicalH: number;
    renderW: number;
    renderH: number;
    cropUv: CropUvRect;
    tex: WebGLTexture;
    pixels?: Uint8Array;
  } {
    const gl = this.gl;
    const { width: logicalW, height: logicalH } = computeLogicalSize(
      this.srcW,
      this.srcH,
      settings.pixelWidth,
      settings.aspectMode
    );
    const cropUv = computeCropUvRect(this.srcW, this.srcH, logicalW, logicalH, crop);
    const cutoutActive = settings.cutoutEnabled && this.maskSource !== null;

    this.ensurePreSize(logicalW, logicalH);

    const exp = settings.autoExpose
      ? this.getExposure(cropUv, settings.chromaWeight, cutoutActive, settings.cutoutThreshold)
      : { low: 0, high: 1 };

    // Pass 1: Preprocess to preFbo
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.preFbo);
    gl.viewport(0, 0, logicalW, logicalH);
    gl.useProgram(this.preProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(gl.getUniformLocation(this.preProg, 'u_image'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.fgMaskTex);
    gl.uniform1i(gl.getUniformLocation(this.preProg, 'u_fgMask'), 1);

    gl.uniform2f(gl.getUniformLocation(this.preProg, 'u_logicalSize'), logicalW, logicalH);
    gl.uniform2f(gl.getUniformLocation(this.preProg, 'u_srcSize'), this.srcW, this.srcH);
    gl.uniform4f(
      gl.getUniformLocation(this.preProg, 'u_cropUv'),
      cropUv.u0,
      cropUv.v0,
      cropUv.u1,
      cropUv.v1
    );
    gl.uniform1f(gl.getUniformLocation(this.preProg, 'u_expLow'), exp.low);
    gl.uniform1f(gl.getUniformLocation(this.preProg, 'u_expHigh'), exp.high);
    gl.uniform1f(gl.getUniformLocation(this.preProg, 'u_exposure'), settings.exposure);
    gl.uniform1f(gl.getUniformLocation(this.preProg, 'u_shadowClip'), settings.shadowClip);
    gl.uniform1f(gl.getUniformLocation(this.preProg, 'u_highlightClip'), settings.highlightClip);
    gl.uniform1f(gl.getUniformLocation(this.preProg, 'u_contrast'), settings.contrast);
    gl.uniform1f(gl.getUniformLocation(this.preProg, 'u_sharpen'), settings.sharpen);
    gl.uniform1f(gl.getUniformLocation(this.preProg, 'u_lineartBoost'), settings.lineartBoost);
    gl.uniform1f(gl.getUniformLocation(this.preProg, 'u_chromaWeight'), settings.chromaWeight);
    gl.uniform1i(gl.getUniformLocation(this.preProg, 'u_cutoutEnabled'), cutoutActive ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(this.preProg, 'u_cutoutThreshold'), settings.cutoutThreshold);
    gl.uniform1f(gl.getUniformLocation(this.preProg, 'u_cutoutSoftness'), settings.cutoutSoftness);
    gl.uniform1i(
      gl.getUniformLocation(this.preProg, 'u_accentEnabled'),
      settings.accentEnabled ? 1 : 0
    );
    gl.uniform1f(
      gl.getUniformLocation(this.preProg, 'u_accentHue'),
      (((settings.accentHueDeg % 360) + 360) % 360) / 360
    );
    gl.uniform1f(
      gl.getUniformLocation(this.preProg, 'u_accentThreshold'),
      settings.accentThreshold
    );

    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const ink = hexToRgb01(settings.inkHex);
    const paper = hexToRgb01(settings.paperHex);
    const accent = hexToRgb01(settings.accentHex);
    const bg = settings.useCustomBg ? hexToRgb01(settings.bgHex) : paper;

    if (settings.ditherMode === 'atkinson') {
      const preRaw = new Uint8Array(logicalW * logicalH * 4);
      gl.readPixels(0, 0, logicalW, logicalH, gl.RGBA, gl.UNSIGNED_BYTE, preRaw);
      const preTopDown = flipRowsRgba(preRaw, logicalW, logicalH);
      const diffused = runAtkinsonDither(
        preTopDown,
        logicalW,
        logicalH,
        ink,
        paper,
        accent,
        bg,
        settings.accentEnabled
      );

      gl.bindTexture(gl.TEXTURE_2D, this.atkinsonTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        logicalW,
        logicalH,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        diffused
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return {
        logicalW,
        logicalH,
        renderW: logicalW,
        renderH: logicalH,
        cropUv,
        tex: this.atkinsonTex,
        pixels: readBackQuantized ? diffused : undefined,
      };
    }

    // Halftone renders 4x supersampled so 45-degree comic dots are crisp round circles.
    const isHalftone = settings.ditherMode === 'halftone';
    const htScale = isHalftone ? Math.max(2, Math.min(4, Math.floor(1024 / Math.max(logicalW, logicalH)))) : 1;
    const renderW = logicalW * htScale;
    const renderH = logicalH * htScale;
    this.ensureOutSize(renderW, renderH);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.outFbo);
    gl.viewport(0, 0, renderW, renderH);
    gl.useProgram(this.ditherProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.preTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, isHalftone ? gl.LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, isHalftone ? gl.LINEAR : gl.NEAREST);
    gl.uniform1i(gl.getUniformLocation(this.ditherProg, 'u_pre'), 0);
    gl.uniform2f(gl.getUniformLocation(this.ditherProg, 'u_outSize'), renderW, renderH);
    gl.uniform2f(gl.getUniformLocation(this.ditherProg, 'u_logicalSize'), logicalW, logicalH);

    const modeMap: Record<string, number> = {
      bayer2: 0,
      bayer4: 1,
      bayer8: 2,
      halftone: 3,
      flat: 4,
    };
    gl.uniform1i(gl.getUniformLocation(this.ditherProg, 'u_ditherMode'), modeMap[settings.ditherMode] ?? 1);
    gl.uniform1i(
      gl.getUniformLocation(this.ditherProg, 'u_accentEnabled'),
      settings.accentEnabled ? 1 : 0
    );
    gl.uniform3f(gl.getUniformLocation(this.ditherProg, 'u_ink'), ink[0], ink[1], ink[2]);
    gl.uniform3f(gl.getUniformLocation(this.ditherProg, 'u_paper'), paper[0], paper[1], paper[2]);
    gl.uniform3f(gl.getUniformLocation(this.ditherProg, 'u_accent'), accent[0], accent[1], accent[2]);
    gl.uniform3f(gl.getUniformLocation(this.ditherProg, 'u_bg'), bg[0], bg[1], bg[2]);

    gl.drawArrays(gl.TRIANGLES, 0, 3);

    let pixels: Uint8Array | undefined;
    if (readBackQuantized) {
      const raw = new Uint8Array(renderW * renderH * 4);
      gl.readPixels(0, 0, renderW, renderH, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      pixels = flipRowsRgba(raw, renderW, renderH);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { logicalW, logicalH, renderW, renderH, cropUv, tex: this.outTex, pixels };
  }

  public render(
    settings: PfpSettings,
    crop: CropState,
    compareRaw: boolean
  ): { logicalW: number; logicalH: number; exportW: number; exportH: number; scale: number } {
    if (!this.image) {
      return { logicalW: 0, logicalH: 0, exportW: 0, exportH: 0, scale: 1 };
    }

    const gl = this.gl;
    const { logicalW, logicalH, renderW, renderH, cropUv, tex } = this.renderPipeline(
      settings,
      crop,
      false
    );
    const scale = computeExportScale(renderW, renderH, settings.exportSize);

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const stageMax = Math.max(240, Math.min(720, Math.round(this.canvas.parentElement?.clientWidth ?? 640)));
    const stageMaxH = Math.max(240, Math.min(720, Math.round(this.canvas.parentElement?.clientHeight ?? 640)));
    const aspect = logicalW / logicalH;
    let cssW = stageMax;
    let cssH = Math.round(cssW / aspect);
    if (cssH > stageMaxH) {
      cssH = stageMaxH;
      cssW = Math.round(cssH * aspect);
    }
    const physW = Math.max(renderW, Math.round(cssW * dpr));
    const physH = Math.max(renderH, Math.round(cssH * dpr));
    if (this.canvas.width !== physW || this.canvas.height !== physH) {
      this.canvas.width = physW;
      this.canvas.height = physH;
    }
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, physW, physH);
    gl.useProgram(this.displayProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(gl.getUniformLocation(this.displayProg, 'u_tex'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(gl.getUniformLocation(this.displayProg, 'u_raw'), 1);

    gl.uniform2f(gl.getUniformLocation(this.displayProg, 'u_viewport'), physW, physH);
    gl.uniform4f(
      gl.getUniformLocation(this.displayProg, 'u_cropUv'),
      cropUv.u0,
      cropUv.v0,
      cropUv.u1,
      cropUv.v1
    );
    gl.uniform1i(gl.getUniformLocation(this.displayProg, 'u_compareRaw'), compareRaw ? 1 : 0);
    gl.uniform1i(
      gl.getUniformLocation(this.displayProg, 'u_circleMask'),
      settings.circlePreview ? 1 : 0
    );
    gl.uniform1f(gl.getUniformLocation(this.displayProg, 'u_paperGrain'), settings.paperGrain);

    gl.drawArrays(gl.TRIANGLES, 0, 3);

    return {
      logicalW,
      logicalH,
      exportW: renderW * scale,
      exportH: renderH * scale,
      scale,
    };
  }

  /** Export crisp integer-scaled lossless PNG Blob (with optional tactile paper grain). */
  public async exportPngBlob(
    settings: PfpSettings,
    crop: CropState
  ): Promise<{ blob: Blob; width: number; height: number; logicalW: number; logicalH: number }> {
    if (!this.image) throw new Error('No image loaded');
    const needGrainPass = settings.paperGrain > 0.001;
    const { logicalW, logicalH, renderW, renderH, cropUv, tex, pixels } = this.renderPipeline(
      settings,
      crop,
      !needGrainPass
    );

    const scale = computeExportScale(renderW, renderH, settings.exportSize);
    const outW = renderW * scale;
    const outH = renderH * scale;

    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const outCtx = out.getContext('2d');
    if (!outCtx) throw new Error('Could not create export canvas');

    if (needGrainPass) {
      const gl = this.gl;
      const expTex = createTexture(gl, gl.NEAREST);
      gl.bindTexture(gl.TEXTURE_2D, expTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, outW, outH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const expFbo = gl.createFramebuffer();
      if (!expFbo) throw new Error('Could not allocate export FBO');
      gl.bindFramebuffer(gl.FRAMEBUFFER, expFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, expTex, 0);

      gl.viewport(0, 0, outW, outH);
      gl.useProgram(this.displayProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(gl.getUniformLocation(this.displayProg, 'u_tex'), 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.uniform1i(gl.getUniformLocation(this.displayProg, 'u_raw'), 1);
      gl.uniform2f(gl.getUniformLocation(this.displayProg, 'u_viewport'), outW, outH);
      gl.uniform4f(
        gl.getUniformLocation(this.displayProg, 'u_cropUv'),
        cropUv.u0,
        cropUv.v0,
        cropUv.u1,
        cropUv.v1
      );
      gl.uniform1i(gl.getUniformLocation(this.displayProg, 'u_compareRaw'), 0);
      gl.uniform1i(gl.getUniformLocation(this.displayProg, 'u_circleMask'), 0);
      gl.uniform1f(gl.getUniformLocation(this.displayProg, 'u_paperGrain'), settings.paperGrain);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const raw = new Uint8Array(outW * outH * 4);
      gl.readPixels(0, 0, outW, outH, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(expFbo);
      gl.deleteTexture(expTex);

      const topDown = flipRowsRgba(raw, outW, outH);
      outCtx.putImageData(new ImageData(new Uint8ClampedArray(topDown), outW, outH), 0, 0);
    } else {
      if (!pixels) throw new Error('Could not read rendered pixels');
      const small = document.createElement('canvas');
      small.width = renderW;
      small.height = renderH;
      const smallCtx = small.getContext('2d');
      if (!smallCtx) throw new Error('Could not create logical canvas');
      smallCtx.putImageData(new ImageData(new Uint8ClampedArray(pixels), renderW, renderH), 0, 0);
      outCtx.imageSmoothingEnabled = false;
      outCtx.drawImage(small, 0, 0, outW, outH);
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      out.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png');
    });
    return { blob, width: outW, height: outH, logicalW, logicalH };
  }
}
