import { applyPalettePreset, clamp, sanitizeSettings } from './core';
import { PfpRenderer } from './renderer';
import { DEFAULT_CROP, DEFAULT_PFP_SETTINGS, PALETTE_PRESETS } from './types';
import type {
  AspectMode,
  CanvasTool,
  CropState,
  DitherMode,
  PfpSettings,
  SavedPreset,
} from './types';

const LS_SETTINGS_KEY = 'pfp-studio:settings:v1';
const LS_PRESETS_KEY = 'pfp-studio:saved:v1';

interface LoadedImage {
  id: string;
  name: string;
  url: string;
  img: HTMLImageElement;
  crop: CropState;
  serverImageName: string | null;
  file: File | null;
  maskCanvas: HTMLCanvasElement | null;
  aiMaskImg: HTMLImageElement | null;
}

const HUE_CHIPS: readonly { label: string; deg: number; color: string }[] = [
  { label: 'Red', deg: 0, color: '#e6192e' },
  { label: 'Gold', deg: 44, color: '#f5a623' },
  { label: 'Green', deg: 125, color: '#22c55e' },
  { label: 'Cyan', deg: 200, color: '#06b6d4' },
  { label: 'Pink', deg: 325, color: '#ec4899' },
];

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}

function baseNameNoExt(filename: string): string {
  return filename.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]+/g, '_') || 'pfp';
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function makeMaskCanvasFromImage(
  srcW: number,
  srcH: number,
  aiMask: HTMLImageElement | null
): HTMLCanvasElement {
  const maxSide = 512;
  const scale = Math.min(1, maxSide / Math.max(1, srcW, srcH));
  const w = Math.max(32, Math.round(srcW * scale));
  const h = Math.max(32, Math.round(srcH * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  if (aiMask) {
    ctx.drawImage(aiMask, 0, 0, w, h);
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }
  return c;
}

function main(): void {
  const canvas = byId<HTMLCanvasElement>('preview-canvas');
  const stage = byId<HTMLDivElement>('stage');
  const emptyState = byId<HTMLDivElement>('empty-state');
  const statusEl = byId<HTMLSpanElement>('status-pill');
  const metaEl = byId<HTMLSpanElement>('meta-pill');
  const filmstrip = byId<HTMLDivElement>('filmstrip');
  const fileInput = byId<HTMLInputElement>('file-input');

  const presetsEl = byId<HTMLDivElement>('preset-list');
  const presetNameInput = byId<HTMLInputElement>('preset-name');
  const savePresetBtn = byId<HTMLButtonElement>('save-preset-btn');
  const savedPresetListEl = byId<HTMLDivElement>('saved-preset-list');
  const inkInput = byId<HTMLInputElement>('ink-color');
  const paperInput = byId<HTMLInputElement>('paper-color');
  const swapColorsBtn = byId<HTMLButtonElement>('swap-colors');

  const cutoutEnabledInput = byId<HTMLInputElement>('cutout-enabled');
  const cutoutBody = byId<HTMLDivElement>('cutout-body');
  const cutoutThreshInput = byId<HTMLInputElement>('cutout-thresh');
  const cutoutThreshVal = byId<HTMLSpanElement>('cutout-thresh-val');
  const cutoutSoftInput = byId<HTMLInputElement>('cutout-soft');
  const cutoutSoftVal = byId<HTMLSpanElement>('cutout-soft-val');
  const customBgInput = byId<HTMLInputElement>('use-custom-bg');
  const bgColorInput = byId<HTMLInputElement>('bg-color');
  const brushSizeInput = byId<HTMLInputElement>('brush-size');
  const brushSizeVal = byId<HTMLSpanElement>('brush-size-val');
  const toolPanBtn = byId<HTMLButtonElement>('tool-pan');
  const toolEraseBtn = byId<HTMLButtonElement>('tool-erase');
  const toolKeepBtn = byId<HTMLButtonElement>('tool-keep');
  const resetMaskBtn = byId<HTMLButtonElement>('reset-mask');

  const accentEnabledInput = byId<HTMLInputElement>('accent-enabled');
  const accentBody = byId<HTMLDivElement>('accent-body');
  const accentColorInput = byId<HTMLInputElement>('accent-color');
  const hueChipsEl = byId<HTMLDivElement>('hue-chips');
  const accentHueInput = byId<HTMLInputElement>('accent-hue');
  const accentHueVal = byId<HTMLSpanElement>('accent-hue-val');
  const accentThreshInput = byId<HTMLInputElement>('accent-thresh');
  const accentThreshVal = byId<HTMLSpanElement>('accent-thresh-val');

  const ditherSelect = byId<HTMLSelectElement>('dither-mode');
  const pixelWidthInput = byId<HTMLInputElement>('pixel-width');
  const pixelWidthVal = byId<HTMLSpanElement>('pixel-width-val');
  const lineartInput = byId<HTMLInputElement>('lineart-boost');
  const lineartVal = byId<HTMLSpanElement>('lineart-boost-val');
  const autoExposeInput = byId<HTMLInputElement>('auto-expose');
  const exposureInput = byId<HTMLInputElement>('exposure');
  const exposureVal = byId<HTMLSpanElement>('exposure-val');
  const shadowClipInput = byId<HTMLInputElement>('shadow-clip');
  const shadowClipVal = byId<HTMLSpanElement>('shadow-clip-val');
  const highlightClipInput = byId<HTMLInputElement>('highlight-clip');
  const highlightClipVal = byId<HTMLSpanElement>('highlight-clip-val');
  const contrastInput = byId<HTMLInputElement>('contrast');
  const contrastVal = byId<HTMLSpanElement>('contrast-val');
  const sharpenInput = byId<HTMLInputElement>('sharpen');
  const sharpenVal = byId<HTMLSpanElement>('sharpen-val');
  const paperGrainInput = byId<HTMLInputElement>('paper-grain');
  const paperGrainVal = byId<HTMLSpanElement>('paper-grain-val');

  const aspectSelect = byId<HTMLSelectElement>('aspect-mode');
  const circlePreviewInput = byId<HTMLInputElement>('circle-preview');
  const zoomInput = byId<HTMLInputElement>('zoom');
  const zoomVal = byId<HTMLSpanElement>('zoom-val');
  const resetCropBtn = byId<HTMLButtonElement>('reset-crop');
  const exportSizeSelect = byId<HTMLSelectElement>('export-size');

  const compareBtn = byId<HTMLButtonElement>('compare-btn');
  const addImagesBtn = byId<HTMLButtonElement>('add-images-btn');
  const exportBtn = byId<HTMLButtonElement>('export-btn');
  const exportAllBtn = byId<HTMLButtonElement>('export-all-btn');
  const resetSettingsBtn = byId<HTMLButtonElement>('reset-settings-btn');

  let renderer: PfpRenderer;
  try {
    renderer = new PfpRenderer(canvas);
  } catch (err) {
    statusEl.textContent = err instanceof Error ? err.message : 'WebGL2 init failed';
    return;
  }

  function loadLocalSettings(): PfpSettings {
    try {
      const raw = localStorage.getItem(LS_SETTINGS_KEY);
      if (!raw) return { ...DEFAULT_PFP_SETTINGS };
      return sanitizeSettings(JSON.parse(raw), DEFAULT_PFP_SETTINGS);
    } catch {
      return { ...DEFAULT_PFP_SETTINGS };
    }
  }

  function loadLocalSavedPresets(): SavedPreset[] {
    try {
      const raw = localStorage.getItem(LS_PRESETS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string')
        .map((p) => ({
          id: p.id,
          name: p.name.trim().slice(0, 32) || 'Preset',
          settings: sanitizeSettings(p.settings, DEFAULT_PFP_SETTINGS),
        }));
    } catch {
      return [];
    }
  }

  let settings: PfpSettings = loadLocalSettings();
  let savedPresets: SavedPreset[] = loadLocalSavedPresets();
  let activeTool: CanvasTool = 'pan';
  let brushRadiusPx = 22;
  const images: LoadedImage[] = [];
  let activeIndex = -1;
  let compareRaw = false;
  let serverAvailable = false;
  let cutoutSupported = false;
  let rafId = 0;
  let toastTimer = 0;

  function persistSettings(): void {
    try {
      localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
  }

  async function persistSavedPresets(): Promise<void> {
    try {
      localStorage.setItem(LS_PRESETS_KEY, JSON.stringify(savedPresets));
    } catch {
      // Ignore storage quota errors
    }
    if (!serverAvailable) return;
    try {
      await fetch('/api/presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presets: savedPresets }),
      });
    } catch {
      // Ignore offline server write errors
    }
  }

  function setStatus(msg: string, durationMs = 2800): void {
    statusEl.textContent = msg;
    statusEl.classList.add('visible');
    if (toastTimer) window.clearTimeout(toastTimer);
    if (durationMs > 0) {
      toastTimer = window.setTimeout(() => {
        statusEl.classList.remove('visible');
      }, durationMs);
    }
  }

  function activeItem(): LoadedImage | null {
    return activeIndex >= 0 && activeIndex < images.length ? images[activeIndex] : null;
  }

  function scheduleRender(): void {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      const item = activeItem();
      if (!item) {
        emptyState.hidden = false;
        canvas.hidden = true;
        metaEl.textContent = 'No image loaded';
        return;
      }
      emptyState.hidden = true;
      canvas.hidden = false;
      const info = renderer.render(settings, item.crop, compareRaw);
      const tag = compareRaw ? 'ORIGINAL' : settings.ditherMode.toUpperCase();
      metaEl.textContent = `${item.name} · ${info.logicalW}×${info.logicalH} px · Export ${info.exportW}×${info.exportH} · ${tag}`;
    });
  }

  function setCanvasTool(tool: CanvasTool): void {
    activeTool = tool;
    toolPanBtn.classList.toggle('active', tool === 'pan');
    toolEraseBtn.classList.toggle('active', tool === 'erase-bg');
    toolKeepBtn.classList.toggle('active', tool === 'keep-fg');
    canvas.style.cursor = tool === 'pan' ? 'grab' : 'crosshair';
  }

  function syncControlsFromState(): void {
    inkInput.value = settings.inkHex;
    paperInput.value = settings.paperHex;

    cutoutEnabledInput.checked = settings.cutoutEnabled;
    cutoutBody.hidden = !settings.cutoutEnabled;
    cutoutThreshInput.value = String(settings.cutoutThreshold);
    cutoutThreshVal.textContent = settings.cutoutThreshold.toFixed(2);
    cutoutSoftInput.value = String(settings.cutoutSoftness);
    cutoutSoftVal.textContent = settings.cutoutSoftness.toFixed(2);
    customBgInput.checked = settings.useCustomBg;
    bgColorInput.value = settings.bgHex;
    bgColorInput.disabled = !settings.useCustomBg;
    brushSizeInput.value = String(brushRadiusPx);
    brushSizeVal.textContent = `${brushRadiusPx} px`;

    accentEnabledInput.checked = settings.accentEnabled;
    accentBody.hidden = !settings.accentEnabled;
    accentColorInput.value = settings.accentHex;
    accentHueInput.value = String(settings.accentHueDeg);
    accentHueVal.textContent = `${Math.round(settings.accentHueDeg)}°`;
    accentThreshInput.value = String(settings.accentThreshold);
    accentThreshVal.textContent = settings.accentThreshold.toFixed(2);

    ditherSelect.value = settings.ditherMode;
    pixelWidthInput.value = String(settings.pixelWidth);
    pixelWidthVal.textContent = `${settings.pixelWidth} px`;
    lineartInput.value = String(settings.lineartBoost);
    lineartVal.textContent = settings.lineartBoost.toFixed(2);
    autoExposeInput.checked = settings.autoExpose;
    exposureInput.value = String(settings.exposure);
    exposureVal.textContent =
      settings.exposure >= 0 ? `+${settings.exposure.toFixed(2)}` : settings.exposure.toFixed(2);
    shadowClipInput.value = String(settings.shadowClip);
    shadowClipVal.textContent = settings.shadowClip.toFixed(2);
    highlightClipInput.value = String(settings.highlightClip);
    highlightClipVal.textContent = settings.highlightClip.toFixed(2);
    contrastInput.value = String(settings.contrast);
    contrastVal.textContent = settings.contrast.toFixed(2);
    sharpenInput.value = String(settings.sharpen);
    sharpenVal.textContent = settings.sharpen.toFixed(2);
    paperGrainInput.value = String(settings.paperGrain);
    paperGrainVal.textContent = settings.paperGrain.toFixed(2);

    aspectSelect.value = settings.aspectMode;
    circlePreviewInput.checked = settings.circlePreview;
    exportSizeSelect.value = String(settings.exportSize);

    const item = activeItem();
    const z = item ? item.crop.zoom : 1;
    zoomInput.value = String(z);
    zoomVal.textContent = `${z.toFixed(2)}×`;

    presetsEl.querySelectorAll<HTMLButtonElement>('button[data-preset]').forEach((btn) => {
      const p = PALETTE_PRESETS.find((c) => c.id === btn.dataset.preset);
      const isMatch =
        !!p &&
        p.inkHex.toLowerCase() === settings.inkHex.toLowerCase() &&
        p.paperHex.toLowerCase() === settings.paperHex.toLowerCase();
      btn.classList.toggle('active', isMatch);
    });
    persistSettings();
  }

  function renderSavedPresets(): void {
    savedPresetListEl.innerHTML = '';
    if (savedPresets.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'saved-empty';
      empty.textContent = 'No saved presets yet (current settings auto-save)';
      savedPresetListEl.appendChild(empty);
      return;
    }

    for (const preset of savedPresets) {
      const chip = document.createElement('div');
      chip.className = 'saved-chip';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'load-btn';
      loadBtn.title = `Load "${preset.name}"`;
      loadBtn.innerHTML = `<span class="swatch-pair"><i style="background:${preset.settings.inkHex}"></i><i style="background:${preset.settings.paperHex}"></i></span>`;
      loadBtn.appendChild(document.createTextNode(preset.name));
      loadBtn.addEventListener('click', async () => {
        settings = sanitizeSettings(preset.settings, DEFAULT_PFP_SETTINGS);
        if (!settings.cutoutEnabled) setCanvasTool('pan');
        syncControlsFromState();
        const item = activeItem();
        if (settings.cutoutEnabled && item && !item.maskCanvas) {
          await ensureAiMask(item);
        }
        if (item) renderer.setMaskSource(item.maskCanvas);
        scheduleRender();
        setStatus(`Loaded preset "${preset.name}"`);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'del-btn';
      delBtn.title = `Delete "${preset.name}"`;
      delBtn.textContent = '×';
      delBtn.addEventListener('click', () => {
        savedPresets = savedPresets.filter((p) => p.id !== preset.id);
        renderSavedPresets();
        void persistSavedPresets();
        setStatus(`Deleted preset "${preset.name}"`);
      });

      chip.append(loadBtn, delBtn);
      savedPresetListEl.appendChild(chip);
    }
  }

  async function ensureAiMask(item: LoadedImage, forceRefresh = false): Promise<void> {
    if (!forceRefresh && item.maskCanvas) return;

    const srcW = item.img.naturalWidth || item.img.width || 512;
    const srcH = item.img.naturalHeight || item.img.height || 512;

    if (!cutoutSupported) {
      if (!item.maskCanvas) {
        item.maskCanvas = makeMaskCanvasFromImage(srcW, srcH, null);
      }
      return;
    }

    setStatus(`Running anime AI cutout on ${item.name}...`, 0);
    try {
      let res: Response;
      if (item.serverImageName) {
        res = await fetch(`/api/cutout?image=${encodeURIComponent(item.serverImageName)}`, {
          cache: 'no-store',
        });
      } else if (item.file) {
        res = await fetch('/api/cutout', {
          method: 'POST',
          headers: { 'Content-Type': item.file.type || 'application/octet-stream' },
          body: item.file,
        });
      } else {
        item.maskCanvas = makeMaskCanvasFromImage(srcW, srcH, null);
        return;
      }

      if (!res.ok) {
        throw new Error(`Cutout API returned ${res.status}`);
      }
      const maskBlob = await res.blob();
      const maskUrl = URL.createObjectURL(maskBlob);
      try {
        const maskImg = await loadImageElement(maskUrl);
        item.aiMaskImg = maskImg;
        item.maskCanvas = makeMaskCanvasFromImage(srcW, srcH, maskImg);
      } finally {
        URL.revokeObjectURL(maskUrl);
      }

      if (activeItem()?.id === item.id) {
        renderer.setMaskSource(item.maskCanvas);
        scheduleRender();
      }
      setStatus(`Anime cutout ready for ${item.name}`);
    } catch (err) {
      if (!item.maskCanvas) {
        item.maskCanvas = makeMaskCanvasFromImage(srcW, srcH, null);
      }
      setStatus(err instanceof Error ? err.message : 'Cutout failed', 4000);
    }
  }

  function renderFilmstrip(): void {
    filmstrip.innerHTML = '';
    images.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = idx === activeIndex ? 'thumb active' : 'thumb';
      btn.title = item.name;
      const thumbImg = document.createElement('img');
      thumbImg.src = item.url;
      thumbImg.alt = item.name;
      const label = document.createElement('span');
      label.textContent = item.name;
      btn.append(thumbImg, label);
      btn.addEventListener('click', () => {
        void selectImage(idx);
      });
      filmstrip.appendChild(btn);
    });
  }

  async function selectImage(index: number): Promise<void> {
    if (index < 0 || index >= images.length) return;
    activeIndex = index;
    const item = images[index];
    renderer.setImage(item.id, item.img, item.maskCanvas);
    renderFilmstrip();
    syncControlsFromState();
    scheduleRender();
    if (settings.cutoutEnabled && !item.maskCanvas) {
      await ensureAiMask(item);
    }
  }

  async function addFiles(fileList: FileList | File[]): Promise<void> {
    const valid = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (valid.length === 0) return;

    let firstAdded = -1;
    for (const file of valid) {
      const url = URL.createObjectURL(file);
      try {
        const img = await loadImageElement(url);
        const idx = images.length;
        images.push({
          id: `file-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          name: file.name,
          url,
          img,
          crop: { ...DEFAULT_CROP },
          serverImageName: null,
          file,
          maskCanvas: null,
          aiMaskImg: null,
        });
        if (firstAdded === -1) firstAdded = idx;
      } catch {
        URL.revokeObjectURL(url);
      }
    }

    if (firstAdded !== -1) {
      await selectImage(firstAdded);
      setStatus(`Loaded ${valid.length} image${valid.length === 1 ? '' : 's'}`);
    }
  }

  async function loadServerImages(): Promise<void> {
    if (window.location.protocol === 'file:') return;
    try {
      const res = await fetch('/api/images', { cache: 'no-store' });
      if (!res.ok) return;
      const payload = (await res.json()) as { images?: string[]; cutoutSupported?: boolean };
      serverAvailable = true;
      cutoutSupported = Boolean(payload.cutoutSupported);
      exportAllBtn.textContent = 'Export All → pfp/out/';

      // Load disk-saved presets from pfp/presets.json when available.
      try {
        const pRes = await fetch('/api/presets', { cache: 'no-store' });
        if (pRes.ok) {
          const pData = (await pRes.json()) as { presets?: unknown[] };
          if (Array.isArray(pData.presets) && pData.presets.length > 0) {
            savedPresets = pData.presets
              .filter(
                (p): p is Record<string, unknown> =>
                  !!p && typeof p === 'object' && typeof (p as Record<string, unknown>).id === 'string'
              )
              .map((p) => ({
                id: String(p.id),
                name: String(p.name || 'Preset').trim().slice(0, 32) || 'Preset',
                settings: sanitizeSettings(p.settings, DEFAULT_PFP_SETTINGS),
              }));
            renderSavedPresets();
            try {
              localStorage.setItem(LS_PRESETS_KEY, JSON.stringify(savedPresets));
            } catch {
              // Ignore
            }
          }
        }
      } catch {
        // Ignore optional server preset load failure
      }
      const names = Array.isArray(payload.images) ? payload.images : [];
      for (const name of names) {
        const url = `/images/${encodeURIComponent(name)}`;
        try {
          const img = await loadImageElement(url);
          images.push({
            id: `srv-${name}`,
            name,
            url,
            img,
            crop: { ...DEFAULT_CROP },
            serverImageName: name,
            file: null,
            maskCanvas: null,
            aiMaskImg: null,
          });
        } catch {
          // Skip unreadable image file
        }
      }
      if (images.length > 0) {
        await selectImage(0);
        setStatus(`Loaded ${images.length} images from pfp/images/`);
      }
    } catch {
      serverAvailable = false;
      cutoutSupported = false;
    }
  }

  // Build palette preset buttons (all past + current palettes; never resets other settings).
  for (const preset of PALETTE_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn';
    btn.dataset.preset = preset.id;
    const bgChip = preset.bgHex
      ? `<i style="background:${preset.bgHex}"></i>`
      : `<i style="background:${preset.paperHex}"></i>`;
    btn.innerHTML = `<span class="swatch-pair"><i style="background:${preset.inkHex}"></i>${bgChip}<i style="background:${preset.accentHex}"></i></span>${preset.name}`;
    btn.addEventListener('click', () => {
      settings = applyPalettePreset(settings, preset);
      syncControlsFromState();
      scheduleRender();
    });
    presetsEl.appendChild(btn);
  }

  // Save current full settings as a named preset
  const saveNamedPreset = (): void => {
    const rawName = presetNameInput.value.trim();
    const name = rawName || `Saved ${savedPresets.length + 1}`;
    const existingIdx = savedPresets.findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
    const entry: SavedPreset = {
      id: existingIdx >= 0 ? savedPresets[existingIdx].id : `p-${Date.now()}`,
      name: name.slice(0, 32),
      settings: { ...settings },
    };
    if (existingIdx >= 0) {
      savedPresets[existingIdx] = entry;
    } else {
      savedPresets.push(entry);
    }
    presetNameInput.value = '';
    renderSavedPresets();
    void persistSavedPresets();
    setStatus(
      serverAvailable ? `Saved "${entry.name}" to pfp/presets.json` : `Saved "${entry.name}"`
    );
  };
  savePresetBtn.addEventListener('click', saveNamedPreset);
  presetNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveNamedPreset();
    }
  });

  // Build accent hue chips
  for (const chip of HUE_CHIPS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hue-chip';
    btn.innerHTML = `<i style="background:${chip.color}"></i>${chip.label}`;
    btn.addEventListener('click', () => {
      settings.accentHueDeg = chip.deg;
      settings.accentHex = chip.color;
      syncControlsFromState();
      scheduleRender();
    });
    hueChipsEl.appendChild(btn);
  }

  // Palette bindings
  inkInput.addEventListener('input', () => {
    settings.inkHex = inkInput.value;
    syncControlsFromState();
    scheduleRender();
  });
  paperInput.addEventListener('input', () => {
    settings.paperHex = paperInput.value;
    syncControlsFromState();
    scheduleRender();
  });
  swapColorsBtn.addEventListener('click', () => {
    const tmp = settings.inkHex;
    settings.inkHex = settings.paperHex;
    settings.paperHex = tmp;
    syncControlsFromState();
    scheduleRender();
  });

  // Cutout bindings
  cutoutEnabledInput.addEventListener('change', async () => {
    settings.cutoutEnabled = cutoutEnabledInput.checked;
    if (!settings.cutoutEnabled) setCanvasTool('pan');
    syncControlsFromState();
    const item = activeItem();
    if (settings.cutoutEnabled && item) {
      await ensureAiMask(item);
      renderer.setMaskSource(item.maskCanvas);
    }
    scheduleRender();
  });
  cutoutThreshInput.addEventListener('input', () => {
    settings.cutoutThreshold = Number(cutoutThreshInput.value);
    syncControlsFromState();
    scheduleRender();
  });
  cutoutSoftInput.addEventListener('input', () => {
    settings.cutoutSoftness = Number(cutoutSoftInput.value);
    syncControlsFromState();
    scheduleRender();
  });
  customBgInput.addEventListener('change', () => {
    settings.useCustomBg = customBgInput.checked;
    syncControlsFromState();
    scheduleRender();
  });
  bgColorInput.addEventListener('input', () => {
    settings.bgHex = bgColorInput.value;
    persistSettings();
    scheduleRender();
  });
  brushSizeInput.addEventListener('input', () => {
    brushRadiusPx = Number(brushSizeInput.value);
    syncControlsFromState();
  });
  toolPanBtn.addEventListener('click', () => setCanvasTool('pan'));
  toolEraseBtn.addEventListener('click', () => setCanvasTool('erase-bg'));
  toolKeepBtn.addEventListener('click', () => setCanvasTool('keep-fg'));
  resetMaskBtn.addEventListener('click', async () => {
    const item = activeItem();
    if (!item) return;
    if (item.aiMaskImg) {
      const srcW = item.img.naturalWidth || item.img.width || 512;
      const srcH = item.img.naturalHeight || item.img.height || 512;
      item.maskCanvas = makeMaskCanvasFromImage(srcW, srcH, item.aiMaskImg);
      renderer.setMaskSource(item.maskCanvas);
      scheduleRender();
      setStatus('Restored AI cutout mask');
    } else {
      await ensureAiMask(item, true);
    }
  });

  // Accent bindings
  accentEnabledInput.addEventListener('change', () => {
    settings.accentEnabled = accentEnabledInput.checked;
    syncControlsFromState();
    scheduleRender();
  });
  accentColorInput.addEventListener('input', () => {
    settings.accentHex = accentColorInput.value;
    persistSettings();
    scheduleRender();
  });
  accentHueInput.addEventListener('input', () => {
    settings.accentHueDeg = Number(accentHueInput.value);
    syncControlsFromState();
    scheduleRender();
  });
  accentThreshInput.addEventListener('input', () => {
    settings.accentThreshold = Number(accentThreshInput.value);
    syncControlsFromState();
    scheduleRender();
  });

  // Dither & Levels bindings
  ditherSelect.addEventListener('change', () => {
    settings.ditherMode = ditherSelect.value as DitherMode;
    persistSettings();
    scheduleRender();
  });
  pixelWidthInput.addEventListener('input', () => {
    settings.pixelWidth = Number(pixelWidthInput.value);
    syncControlsFromState();
    scheduleRender();
  });
  lineartInput.addEventListener('input', () => {
    settings.lineartBoost = Number(lineartInput.value);
    syncControlsFromState();
    scheduleRender();
  });
  autoExposeInput.addEventListener('change', () => {
    settings.autoExpose = autoExposeInput.checked;
    persistSettings();
    scheduleRender();
  });
  exposureInput.addEventListener('input', () => {
    settings.exposure = Number(exposureInput.value);
    syncControlsFromState();
    scheduleRender();
  });
  shadowClipInput.addEventListener('input', () => {
    settings.shadowClip = Math.min(Number(shadowClipInput.value), settings.highlightClip - 0.05);
    syncControlsFromState();
    scheduleRender();
  });
  highlightClipInput.addEventListener('input', () => {
    settings.highlightClip = Math.max(Number(highlightClipInput.value), settings.shadowClip + 0.05);
    syncControlsFromState();
    scheduleRender();
  });
  contrastInput.addEventListener('input', () => {
    settings.contrast = Number(contrastInput.value);
    syncControlsFromState();
    scheduleRender();
  });
  sharpenInput.addEventListener('input', () => {
    settings.sharpen = Number(sharpenInput.value);
    syncControlsFromState();
    scheduleRender();
  });
  paperGrainInput.addEventListener('input', () => {
    settings.paperGrain = Number(paperGrainInput.value);
    syncControlsFromState();
    scheduleRender();
  });

  // Frame & Export bindings
  aspectSelect.addEventListener('change', () => {
    settings.aspectMode = aspectSelect.value as AspectMode;
    persistSettings();
    scheduleRender();
  });
  circlePreviewInput.addEventListener('change', () => {
    settings.circlePreview = circlePreviewInput.checked;
    persistSettings();
    scheduleRender();
  });
  zoomInput.addEventListener('input', () => {
    const item = activeItem();
    if (!item) return;
    item.crop.zoom = clamp(Number(zoomInput.value), 1, 4);
    syncControlsFromState();
    scheduleRender();
  });
  resetCropBtn.addEventListener('click', () => {
    const item = activeItem();
    if (!item) return;
    item.crop = { ...DEFAULT_CROP };
    syncControlsFromState();
    scheduleRender();
  });
  exportSizeSelect.addEventListener('change', () => {
    settings.exportSize = Number(exportSizeSelect.value);
    persistSettings();
    scheduleRender();
  });
  resetSettingsBtn.addEventListener('click', () => {
    settings = { ...DEFAULT_PFP_SETTINGS };
    setCanvasTool('pan');
    syncControlsFromState();
    scheduleRender();
    setStatus('Reset settings to defaults');
  });

  // Canvas pointer handling: Pan OR Paint cutout mask
  let pointerDown = false;
  let lastX = 0;
  let lastY = 0;

  function paintMaskAtPointer(clientX: number, clientY: number): void {
    const item = activeItem();
    if (!item || !settings.cutoutEnabled) return;
    if (!item.maskCanvas) {
      const srcW = item.img.naturalWidth || item.img.width || 512;
      const srcH = item.img.naturalHeight || item.img.height || 512;
      item.maskCanvas = makeMaskCanvasFromImage(srcW, srcH, null);
    }

    const rect = canvas.getBoundingClientRect();
    const nx = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const ny = clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    // WebGL v is bottom-up: ny=0 (top) -> v=v1, ny=1 (bottom) -> v=v0
    const cropUv = renderer.getCropUvRect(settings, item.crop);
    const srcU = cropUv.u0 + nx * (cropUv.u1 - cropUv.u0);
    const srcV = cropUv.v1 - ny * (cropUv.v1 - cropUv.v0);

    const mx = srcU * item.maskCanvas.width;
    const my = (1 - srcV) * item.maskCanvas.height;
    const radiusMask =
      (brushRadiusPx / Math.max(1, rect.width)) *
      (cropUv.u1 - cropUv.u0) *
      item.maskCanvas.width;

    const ctx = item.maskCanvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = activeTool === 'erase-bg' ? '#000000' : '#ffffff';
    ctx.beginPath();
    ctx.arc(mx, my, Math.max(2, radiusMask), 0, Math.PI * 2);
    ctx.fill();

    renderer.setMaskSource(item.maskCanvas);
    scheduleRender();
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!activeItem()) return;
    pointerDown = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    if (activeTool !== 'pan') {
      paintMaskAtPointer(e.clientX, e.clientY);
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointerDown) return;
    const item = activeItem();
    if (!item) return;

    if (activeTool !== 'pan') {
      paintMaskAtPointer(e.clientX, e.clientY);
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const dx = (e.clientX - lastX) / Math.max(1, rect.width);
    const dy = (e.clientY - lastY) / Math.max(1, rect.height);
    lastX = e.clientX;
    lastY = e.clientY;
    const gain = 2.0 / Math.max(1, item.crop.zoom * 0.65);
    item.crop.panX = clamp(item.crop.panX - dx * gain, -1, 1);
    item.crop.panY = clamp(item.crop.panY - dy * gain, -1, 1);
    scheduleRender();
  });
  const endPointer = (): void => {
    pointerDown = false;
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('dblclick', () => {
    if (activeTool !== 'pan') return;
    const item = activeItem();
    if (!item) return;
    item.crop = { ...DEFAULT_CROP };
    syncControlsFromState();
    scheduleRender();
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      const item = activeItem();
      if (!item) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.08 : 1 / 1.08;
      item.crop.zoom = clamp(item.crop.zoom * factor, 1, 4);
      syncControlsFromState();
      scheduleRender();
    },
    { passive: false }
  );

  // Hold-to-compare original (button or Spacebar)
  const setCompare = (on: boolean): void => {
    if (compareRaw === on) return;
    compareRaw = on;
    compareBtn.classList.toggle('active', on);
    scheduleRender();
  };
  compareBtn.addEventListener('pointerdown', () => setCompare(true));
  compareBtn.addEventListener('pointerup', () => setCompare(false));
  compareBtn.addEventListener('pointerleave', () => setCompare(false));

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.code === 'Space') {
      e.preventDefault();
      setCompare(true);
    } else if (e.key === 'ArrowLeft' && images.length > 1) {
      void selectImage((activeIndex - 1 + images.length) % images.length);
    } else if (e.key === 'ArrowRight' && images.length > 1) {
      void selectImage((activeIndex + 1) % images.length);
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') setCompare(false);
  });

  // File picker & drag-and-drop
  addImagesBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    if (fileInput.files) {
      void addFiles(fileInput.files);
      fileInput.value = '';
    }
  });

  window.addEventListener('dragover', (e) => {
    e.preventDefault();
    stage.classList.add('drag-over');
  });
  window.addEventListener('dragleave', (e) => {
    if (e.relatedTarget === null) stage.classList.remove('drag-over');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    stage.classList.remove('drag-over');
    if (e.dataTransfer?.files) {
      void addFiles(e.dataTransfer.files);
    }
  });

  // Export single PNG
  exportBtn.addEventListener('click', async () => {
    const item = activeItem();
    if (!item) return;
    exportBtn.disabled = true;
    try {
      if (settings.cutoutEnabled && !item.maskCanvas) {
        await ensureAiMask(item);
      }
      renderer.setImage(item.id, item.img, item.maskCanvas);
      const { blob, width, height } = await renderer.exportPngBlob(settings, item.crop);
      const outName = `${baseNameNoExt(item.name)}_${settings.ditherMode}_${width}x${height}.png`;
      downloadBlob(blob, outName);
      setStatus(`Downloaded ${outName}`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Export failed', 4000);
    } finally {
      exportBtn.disabled = false;
    }
  });

  // Export all loaded images
  exportAllBtn.addEventListener('click', async () => {
    if (images.length === 0) return;
    exportAllBtn.disabled = true;
    exportBtn.disabled = true;
    const savedActive = activeIndex;
    let savedCount = 0;

    try {
      for (let i = 0; i < images.length; i++) {
        const item = images[i];
        if (settings.cutoutEnabled && !item.maskCanvas) {
          await ensureAiMask(item);
        }
        renderer.setImage(item.id, item.img, item.maskCanvas);
        const { blob, width, height } = await renderer.exportPngBlob(settings, item.crop);
        const outName = `${baseNameNoExt(item.name)}_${settings.ditherMode}_${width}x${height}.png`;

        if (serverAvailable) {
          const res = await fetch(`/api/export?name=${encodeURIComponent(outName)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'image/png' },
            body: blob,
          });
          if (!res.ok) throw new Error(`Server save failed for ${outName}`);
        } else {
          downloadBlob(blob, outName);
        }
        savedCount++;
      }
      setStatus(
        serverAvailable
          ? `Saved ${savedCount} crisp PNGs to pfp/out/`
          : `Downloaded ${savedCount} crisp PNGs`,
        4000
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Batch export failed', 4000);
    } finally {
      if (savedActive >= 0 && savedActive < images.length) {
        renderer.setImage(
          images[savedActive].id,
          images[savedActive].img,
          images[savedActive].maskCanvas
        );
        scheduleRender();
      }
      exportAllBtn.disabled = false;
      exportBtn.disabled = false;
    }
  });

  window.addEventListener('resize', () => scheduleRender());

  setCanvasTool('pan');
  renderSavedPresets();
  syncControlsFromState();
  void loadServerImages();
  scheduleRender();
}

main();
