// Pure Wallpaper Engine 128-bin audio analyzer with auto-gain, smoothing, beat, and 32 EQ bars.

export const EQ_BAR_COUNT = 32;

export interface AudioFrame {
  bass: number;
  mid: number;
  treble: number;
  energy: number;
  beat: number;
  treblePeak: number;
  active: boolean;
  bars: readonly number[];
}

export interface AudioAnalyzer {
  ingest(rawBins: ArrayLike<number>): void;
  step(dtSec: number): AudioFrame;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

function safeBin(raw: ArrayLike<number>, idx: number): number {
  if (idx < 0 || idx >= raw.length) return 0;
  const v = Number(raw[idx]);
  return Number.isFinite(v) ? Math.min(2.0, Math.max(0, v)) : 0;
}

function smoothEnv(cur: number, dst: number, attackK: number, releaseK: number): number {
  return cur + (dst - cur) * (dst > cur ? attackK : releaseK);
}

// Precompute log-spaced mono bin ranges (0..55) for 32 crisp equalizer columns.
const BAR_RANGES: Array<[number, number]> = Array.from({ length: EQ_BAR_COUNT }, (_, i) => {
  const start = Math.floor(Math.pow(i / EQ_BAR_COUNT, 1.55) * 55);
  const next = Math.floor(Math.pow((i + 1) / EQ_BAR_COUNT, 1.55) * 55);
  return [start, Math.max(start, next - 1)];
});

const GAIN_FLOOR = 0.025;
const SILENCE_FLOOR = 0.0006;

export function createAudioAnalyzer(): AudioAnalyzer {
  let rawBass = 0;
  let rawMid = 0;
  let rawTreble = 0;
  const rawBars = new Float32Array(EQ_BAR_COUNT);

  let gainPeak = GAIN_FLOOR;
  let bass = 0;
  let mid = 0;
  let treble = 0;
  let slowBass = 0;
  let slowTreble = 0;
  let beat = 0;
  let treblePeak = 0;
  const bars = new Array<number>(EQ_BAR_COUNT).fill(0);
  let ageSinceIngest = 99;

  const mono = new Float32Array(64);

  function ingest(rawBins: ArrayLike<number>): void {
    const len = rawBins?.length ?? 0;
    if (len === 0) return;
    ageSinceIngest = 0;

    if (len >= 128) {
      for (let i = 0; i < 64; i++) {
        mono[i] = 0.5 * (safeBin(rawBins, i) + safeBin(rawBins, i + 64));
      }
    } else {
      for (let i = 0; i < 64; i++) {
        mono[i] = i < len ? safeBin(rawBins, i) : 0;
      }
    }

    let sumBass = 0;
    for (let i = 0; i <= 5; i++) sumBass += mono[i];
    rawBass = sumBass / 6;

    let sumMid = 0;
    for (let i = 6; i <= 22; i++) sumMid += mono[i];
    rawMid = (sumMid / 17) * 1.15;

    let sumTreble = 0;
    for (let i = 23; i <= 52; i++) sumTreble += mono[i];
    rawTreble = (sumTreble / 30) * 1.45;

    for (let b = 0; b < EQ_BAR_COUNT; b++) {
      const [lo, hi] = BAR_RANGES[b];
      let sum = 0;
      for (let k = lo; k <= hi; k++) sum += mono[k];
      const tilt = 1.0 + (b / (EQ_BAR_COUNT - 1)) * 0.65;
      rawBars[b] = (sum / (hi - lo + 1)) * tilt;
    }
  }

  function step(dtSec: number): AudioFrame {
    const dt = Math.min(0.1, Math.max(0.001, dtSec));
    ageSinceIngest += dt;

    // If Wallpaper Engine stops sending samples for >0.25s, fade cleanly to silence.
    if (ageSinceIngest > 0.25) {
      rawBass = 0;
      rawMid = 0;
      rawTreble = 0;
      rawBars.fill(0);
    }

    const rawPeak = Math.max(rawBass, rawMid, rawTreble);
    const quietGate = rawPeak < SILENCE_FLOOR ? 0 : 1;
    // Exponential decay toward low GAIN_FLOOR keeps quiet music lively while loud music stays bounded.
    gainPeak = Math.max(GAIN_FLOOR, gainPeak * Math.exp(-dt * 1.4), rawPeak);

    const nBass = clamp01((rawBass * quietGate) / gainPeak);
    const nMid = clamp01((rawMid * quietGate) / gainPeak);
    const nTreble = clamp01((rawTreble * quietGate) / gainPeak);

    const attackK = 1 - Math.exp(-dt * 26);
    const releaseK = 1 - Math.exp(-dt * 7.5);
    const slowK = 1 - Math.exp(-dt * 2.2);

    bass = smoothEnv(bass, nBass, attackK, releaseK);
    mid = smoothEnv(mid, nMid, attackK, releaseK);
    treble = smoothEnv(treble, nTreble, attackK, releaseK);

    slowBass += (bass - slowBass) * slowK;
    slowTreble += (treble - slowTreble) * slowK;

    const rawBeat = clamp01((bass - slowBass) * 3.4);
    const rawTreblePeak = clamp01((treble - slowTreble) * 3.6);
    beat = smoothEnv(beat, rawBeat, attackK, 1 - Math.exp(-dt * 11));
    treblePeak = smoothEnv(treblePeak, rawTreblePeak, attackK, 1 - Math.exp(-dt * 13));

    let maxBar = 0;
    for (let b = 0; b < EQ_BAR_COUNT; b++) {
      const target = clamp01((rawBars[b] * quietGate) / gainPeak);
      bars[b] = smoothEnv(bars[b], target, attackK, releaseK);
      if (bars[b] < 0.004) bars[b] = 0;
      if (bars[b] > maxBar) maxBar = bars[b];
    }

    if (bass < 0.004) bass = 0;
    if (mid < 0.004) mid = 0;
    if (treble < 0.004) treble = 0;
    if (beat < 0.004) beat = 0;
    if (treblePeak < 0.004) treblePeak = 0;

    const energy = clamp01(bass * 0.45 + mid * 0.35 + treble * 0.2);
    const active = energy > 0.012 || maxBar > 0.015;

    return { bass, mid, treble, energy, beat, treblePeak, active, bars };
  }

  return { ingest, step };
}

export function registerAudioListener(onSamples: (bins: ArrayLike<number>) => void): void {
  window.wallpaperRegisterAudioListener?.((audioArray) => {
    if (audioArray && typeof audioArray.length === 'number') {
      onSamples(audioArray);
    }
  });
}
