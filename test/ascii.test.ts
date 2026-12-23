import {
  chromaBrightness,
  computeCoverRect,
  computeExposure,
  computeHudDimAlpha,
  computeGrid,
  easeInOutCubic,
  formatCaptionSuffix,
  formatClock,
  formatClock24,
  formatTextProgressBar,
  getClockDigits,
  hexToRgb01,
  parseWeColor,
  pickAmbientColors,
  pickEvenRamp,
  sliceTypewriter,
} from '../src/ascii/math';
import { RAMP_CANDIDATES, RAMP_LEVELS, TRANSITION_DURATIONS_MS } from '../src/ascii/config';
import type { AsciiRampStyle, TransitionStyle } from '../src/ascii/config';
import { createAudioAnalyzer, EQ_BAR_COUNT, resolveAudioSignals } from '../src/audio';
import { createMouseTracker } from '../src/mouse';
import {
  clearTrackState,
  createInitialState,
  getLivePosition,
  resetTimeline,
  syncTimelineAudio,
} from '../src/state';

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

// pickEvenRamp
{
  const glyphs = [0, 0.02, 0.05, 0.1, 0.15, 0.2, 0.3, 0.45, 0.6, 0.8].map((ink, i) => ({
    ch: String.fromCharCode(97 + i),
    ink,
  }));
  const ramp = pickEvenRamp(glyphs, 5);
  check(ramp.length === 5, 'ramp has the requested length');
  check(ramp[0].ink === 0, 'ramp starts with the emptiest glyph');
  check(ramp[4].ink === 0.8, 'ramp ends with the densest glyph');
  check(new Set(ramp.map((g) => g.ch)).size === 5, 'ramp has no duplicates');
  check(ramp.every((g, i) => i === 0 || g.ink >= ramp[i - 1].ink), 'ramp is ascending');
  check(pickEvenRamp(glyphs, 50).length === glyphs.length, 'short input is returned as is');
}

// computeGrid & computeCoverRect
{
  const cases: Array<[string, number, number]> = [
    ['square 1:1', 300, 300],
    ['wide 16:9', 640, 360],
    ['tall 9:16', 360, 640],
  ];
  for (const [name, w, h] of cases) {
    const { cols, rows } = computeGrid(w, h, 6, 10, 1144, 756);
    check(cols * 6 <= 1144 && rows * 10 <= 756, `${name} fits the box`);
    const frameAspect = (cols * 6) / (rows * 10);
    check(Math.abs(frameAspect - w / h) / (w / h) < 0.03, `${name} keeps aspect ratio`);
  }
  const rectFull = computeCoverRect(1920, 1080, 300, 300, 5, 10, 0.84, 0, 32);
  check(rectFull.x === Math.round((1920 - rectFull.width) / 2), 'cover rect centers horizontally');
  check(rectFull.width + rectFull.x * 2 <= 1922, 'cover rect fits inside 1920');

  const rectDock = computeCoverRect(1920, 1080, 300, 300, 5, 10, 0.84, 388, 32);
  check(rectDock.x + rectDock.width <= 1920 - 388, 'cover rect clears right debug dock');
}

// chromaBrightness & computeExposure
{
  check(chromaBrightness(0, 0, 0, 0.35) === 0, 'black stays black');
  check(Math.abs(chromaBrightness(1, 1, 1, 0.35) - 1) < 1e-9, 'white stays white');
  const red = chromaBrightness(0.8, 0, 0, 0.35);
  check(red > 0.2126 * 0.8 * 1.5, 'saturated red is lifted above plain luma');

  const ramp = (n: number, from: number, to: number): number[] =>
    Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));
  const dark = computeExposure(ramp(1000, 0, 0.15));
  check(dark.low <= 0.01 && Math.abs(dark.high - 0.3) < 1e-9, 'dark cover exposure lifts');
  const black = computeExposure(new Float32Array(500));
  check(black.low === 0 && Math.abs(black.high - 0.3) < 1e-9, 'pure black safe');
}

// hexToRgb01 & pickAmbientColors
{
  const c = hexToRgb01('#ff8000');
  check(!!c && c[0] === 1 && Math.abs(c[1] - 128 / 255) < 1e-9, 'parses #rrggbb');
  check(hexToRgb01('bad') === null, 'rejects invalid hex');

  const [a, b, d] = pickAmbientColors('#050505', ['#e25298', '#3078d2', '#ffaa22', '#101010']);
  check(Math.max(...a) > 0.2 && Math.max(...b) > 0.2 && Math.max(...d) > 0.2, 'skips near-black');
  // Pink (#e25298) vs Blue (#3078d2) or Amber (#ffaa22) should all be distinct
  check(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 0.3, 'ambient colors are distinct');

  const fallback = pickAmbientColors(null, [], []);
  check(fallback.length === 3 && fallback[0][2] > fallback[0][0], 'empty palette uses slate fallback');
}

// clearTrackState
{
  const s = createInitialState();
  s.status.enabled = true;
  s.playback.state = 'stopped';
  s.properties.title = 'Lovers Rock';
  s.thumbnail.src = 'data:image/png;base64,AAA';
  s.timeline.duration = 200;
  s.local.naturalWidth = 300;
  s.local.colorThiefDominant = '#ff0088';
  clearTrackState(s);
  check(s.status.enabled === true, 'clearTrackState preserves status.enabled');
  check(s.properties.title === '', 'clearTrackState clears title');
  check(s.thumbnail.src === '', 'clearTrackState clears thumbnail');
  check(s.timeline.duration === 0, 'clearTrackState clears duration');
  check(s.local.colorThiefDominant === null, 'clearTrackState clears ColorThief');
}

// formatTextProgressBar & ramp definitions
{
  const half = formatTextProgressBar(0.5, 12);
  check(half.filled === '######' && half.empty === '      ', '50% fills 6 of 12 slots');
  const clampedLow = formatTextProgressBar(-0.2, 12);
  check(clampedLow.filled === '' && clampedLow.empty.length === 12, 'clamps negative ratio to 0');
  const clampedHigh = formatTextProgressBar(1.8, 12);
  check(clampedHigh.filled === '#'.repeat(12) && clampedHigh.empty === '', 'clamps >1 ratio to full');
  const nanBar = formatTextProgressBar(Number.NaN, 12);
  check(nanBar.filled === '' && nanBar.empty.length === 12, 'NaN ratio renders empty bar');

  const expectedRamps: AsciiRampStyle[] = [
    'code',
    'classic',
    'detailed',
    'minimal',
    'blocks',
    'katakana',
    'binary',
  ];
  for (const style of expectedRamps) {
    const unique = new Set(RAMP_CANDIDATES[style]);
    check(unique.has(' '), `${style} ramp includes space for empty dark cells`);
    check(unique.size >= RAMP_LEVELS[style], `${style} has enough unique glyphs for its level count`);
  }
  check(
    new Set(RAMP_CANDIDATES.classic).size === 41 && RAMP_LEVELS.classic === 41,
    'classic keeps all 41 smooth-letter glyphs'
  );
  check(
    new Set(RAMP_CANDIDATES.detailed).size === 70 && RAMP_LEVELS.detailed === 70,
    'detailed keeps all 70 Paul Bourke glyphs'
  );
  for (const edgeCh of ['-', '|', '/', '\\']) {
    check(RAMP_CANDIDATES.detailed.includes(edgeCh), `detailed ramp includes Sobel glyph ${edgeCh}`);
  }
}

// easeInOutCubic, sliceTypewriter, formatClock24
{
  check(easeInOutCubic(0) === 0 && easeInOutCubic(1) === 1, 'easing hits 0 and 1 endpoints');
  check(easeInOutCubic(0.5) === 0.5, 'easing passes cleanly through 0.5');
  check(easeInOutCubic(0.75) > easeInOutCubic(0.25), 'easing increases monotonically');

  const s0 = sliceTypewriter('Lovers Rock', 'TV Girl', 0);
  check(s0.titleShown === 'L' && s0.artistShown === '' && s0.showCursor, 'typewriter starts at 1st char with cursor');

  const sMid = sliceTypewriter('Lovers Rock', 'TV Girl', 0.72);
  check(sMid.titleShown === 'Lovers Rock' && sMid.artistShown.startsWith(' · ') && sMid.showCursor, 'typewriter reveals artist after title');

  const sDone = sliceTypewriter('Lovers Rock', 'TV Girl', 1);
  check(sDone.titleShown === 'Lovers Rock' && sDone.artistShown === ' · TV Girl' && !sDone.showCursor, 'typewriter hides cursor at 1.0');

  const sSolo = sliceTypewriter('Untitled', '', 1);
  check(sSolo.titleShown === 'Untitled' && sSolo.artistShown === '' && !sSolo.showCursor, 'typewriter handles empty artist');

  check(formatCaptionSuffix('Lovers Rock', 'TV Girl', 'French Exit', false) === ' · TV Girl', 'hides album when toggle off');
  check(formatCaptionSuffix('Lovers Rock', 'TV Girl', 'French Exit', true) === ' · TV Girl [French Exit]', 'formats bracketed album when toggle on');
  check(formatCaptionSuffix('French Exit', 'TV Girl', 'French Exit', true) === ' · TV Girl', 'hides duplicate album matching title');
  check(formatCaptionSuffix('Lovers Rock', 'TV Girl', '', true) === ' · TV Girl', 'hides empty album');
  check(formatCaptionSuffix('Lovers Rock', '', 'French Exit', true) === ' [French Exit]', 'handles missing artist with album');
  const sAlb = sliceTypewriter('Lovers Rock', 'TV Girl', 1, ' · TV Girl [French Exit]');
  check(sAlb.artistShown === ' · TV Girl [French Exit]', 'typewriter respects suffix override');

  const wc = parseWeColor('0.42 0.72 1');
  check(!!wc && Math.abs(wc[0] - 0.42) < 1e-9 && wc[2] === 1, 'parses WE rgb string');
  const clamped = parseWeColor('-0.5 2 0.5');
  check(!!clamped && clamped[0] === 0 && clamped[1] === 1 && clamped[2] === 0.5, 'clamps WE rgb string');
  check(parseWeColor('bad') === null && parseWeColor(42) === null, 'rejects invalid WE color');

  const d = new Date(2026, 0, 1, 1, 5, 9);
  check(formatClock24(d) === '01:05:09', 'formatClock24 zero-pads HH:MM:SS');
  check(formatClock(new Date(2026, 0, 1, 18, 24, 5), '12h') === '06:24:05 PM', 'formatClock 12h formats PM');
  check(formatClock(new Date(2026, 0, 1, 18, 24, 5), '24h') === '18:24:05', 'formatClock 24h formats 24h');

  const midNight = getClockDigits(new Date(2026, 0, 1, 0, 5, 0), '12h');
  check(midNight.d0 === 1 && midNight.d1 === 2 && midNight.d2 === 0 && midNight.d3 === 5 && midNight.meridiem === 0 && midNight.colonOn, 'midnight maps to 12:05 AM');
  const noon = getClockDigits(new Date(2026, 0, 1, 12, 0, 1), '12h');
  check(noon.d0 === 1 && noon.d1 === 2 && noon.d2 === 0 && noon.d3 === 0 && noon.meridiem === 1 && !noon.colonOn, 'noon maps to 12:00 PM');
  const evening24 = getClockDigits(new Date(2026, 0, 1, 18, 24, 2), '24h');
  check(evening24.d0 === 1 && evening24.d1 === 8 && evening24.d2 === 2 && evening24.d3 === 4 && evening24.meridiem === -1 && evening24.colonOn, '18:24 in 24h mode hides meridiem');

  // computeHudDimAlpha & TRANSITION_DURATIONS_MS
  check(Math.abs(computeHudDimAlpha(1.0) - 1.0) < 1e-9, 'playing coverAlpha maps to 1.0 HUD');
  check(Math.abs(computeHudDimAlpha(0.45) - 0.52) < 1e-9, 'paused coverAlpha maps to 0.52 HUD');
  const midHud = computeHudDimAlpha(0.725);
  check(midHud > 0.7 && midHud < 0.82, 'mid coverAlpha maps smoothly between 0.52 and 1.0');

  const activeTransitions: Array<Exclude<TransitionStyle, 'none'>> = [
    'scanline',
    'beam',
    'signal',
  ];
  for (const mode of activeTransitions) {
    const durs = TRANSITION_DURATIONS_MS[mode];
    check(
      durs.switch >= 1000 && durs.enter > 0 && durs.exit > 0,
      `${mode} defines tuned switch, enter, and exit durations`
    );
  }
}

// createAudioAnalyzer
{
  const az = createAudioAnalyzer();
  const silent = az.step(0.016);
  check(!silent.active && silent.energy === 0 && silent.bars.length === EQ_BAR_COUNT, 'silence stays inactive with 32 bars');

  az.ingest([Number.NaN, -1, Number.POSITIVE_INFINITY]);
  const bad = az.step(0.016);
  check(Number.isFinite(bad.bass) && bad.bass === 0 && bad.bars.every((v) => v >= 0 && v <= 1), 'guards invalid audio bins');

  const bassBins = new Array<number>(128).fill(0);
  for (let i = 0; i <= 5; i++) {
    bassBins[i] = 0.8;
    bassBins[i + 64] = 0.8;
  }
  az.ingest(bassBins);
  let bassFrame = az.step(0.05);
  for (let k = 0; k < 4; k++) {
    az.ingest(bassBins);
    bassFrame = az.step(0.05);
  }
  check(bassFrame.active && bassFrame.bass > 0.5 && bassFrame.bass > bassFrame.treble, 'bass-only signal drives bass over treble');
  check(bassFrame.beat > 0.1, 'sudden bass jump triggers beat detector');

  // Auto-gain bounds loud signals to [0..1]
  const loud = new Array<number>(128).fill(1.9);
  az.ingest(loud);
  const loudFrame = az.step(0.05);
  check(loudFrame.bass <= 1 && loudFrame.energy <= 1 && loudFrame.bars.every((v) => v <= 1), 'auto-gain clamps loud audio to 0..1');

  // Silence timeout cleanly decays back to inactive
  let decay = loudFrame;
  for (let k = 0; k < 60; k++) decay = az.step(0.05);
  check(!decay.active && decay.energy === 0, 'audio decays cleanly to silence');

  // Quiet background music (~0.025) auto-gains strongly
  const azQuiet = createAudioAnalyzer();
  const quietMusic = new Array<number>(128).fill(0);
  for (let i = 0; i <= 5; i++) {
    quietMusic[i] = 0.025;
    quietMusic[i + 64] = 0.025;
  }
  let quietFrame = azQuiet.step(0.05);
  for (let k = 0; k < 8; k++) {
    azQuiet.ingest(quietMusic);
    quietFrame = azQuiet.step(0.05);
  }
  check(quietFrame.active && quietFrame.bass > 0.75, 'quiet low-volume music still drives high bass sensitivity');

  // Spectral flux + Punchy Transients: sustained pink-tilted wall settles to 40% floor, EQ stays lively
  const azFlux = createAudioAnalyzer();
  const wallBins = new Array<number>(128).fill(0);
  for (let i = 0; i <= 5; i++) {
    wallBins[i] = 0.9;
    wallBins[i + 64] = 0.9;
  }
  for (let i = 6; i <= 22; i++) {
    wallBins[i] = 0.5;
    wallBins[i + 64] = 0.5;
  }
  for (let i = 23; i <= 52; i++) {
    wallBins[i] = 0.3;
    wallBins[i + 64] = 0.3;
  }
  let wallFrame = azFlux.step(0.05);
  for (let k = 0; k < 45; k++) {
    azFlux.ingest(wallBins);
    wallFrame = azFlux.step(0.05);
  }
  const wallLegacy = resolveAudioSignals(wallFrame, false);
  const wallPunchy = resolveAudioSignals(wallFrame, true);
  check(wallLegacy.bass > 0.9, 'sustained wall keeps legacy level near max');
  check(
    wallFrame.fluxBass < 0.05 && wallPunchy.bass < 0.45 && wallPunchy.bass > 0.35,
    'sustained wall settles punchy shader bass near 40% floor'
  );
  check(wallPunchy.miniEq[0] >= 0.7, 'punchy mode keeps 4-bar equalizer active on held tones');

  // Kick over sustained bass bed spikes fluxBass and beat cleanly
  const kickBins = new Array<number>(128).fill(0.45);
  const azKick = createAudioAnalyzer();
  for (let k = 0; k < 40; k++) {
    azKick.ingest(kickBins);
    azKick.step(0.05);
  }
  for (let i = 0; i <= 5; i++) {
    kickBins[i] = 1.4;
    kickBins[i + 64] = 1.4;
  }
  let kickFrame = azKick.step(0.05);
  for (let k = 0; k < 3; k++) {
    azKick.ingest(kickBins);
    kickFrame = azKick.step(0.05);
  }
  const kickPunchy = resolveAudioSignals(kickFrame, true);
  check(kickFrame.fluxBass > 0.25 && kickPunchy.bass > 0.55 && kickPunchy.beat > 0.25, 'kick spike drives fluxBass and punchy beat');

  // Constant-loudness mid melody shift (move active energy from lower mid bins to upper mid bins)
  const azShift = createAudioAnalyzer();
  const makeMidBins = (activeStart: number, activeCount: number): number[] => {
    const arr = new Array<number>(128).fill(0.05);
    for (let i = activeStart; i < activeStart + activeCount; i++) {
      arr[i] = 0.85;
      arr[i + 64] = 0.85;
    }
    return arr;
  };
  const chordA = makeMidBins(6, 4);
  const chordB = makeMidBins(14, 4);
  for (let k = 0; k < 40; k++) {
    azShift.ingest(chordA);
    azShift.step(0.05);
  }
  let shiftFrame = azShift.step(0.05);
  for (let k = 0; k < 3; k++) {
    azShift.ingest(chordB);
    shiftFrame = azShift.step(0.05);
  }
  const shiftLegacy = resolveAudioSignals(shiftFrame, false);
  const shiftPunchy = resolveAudioSignals(shiftFrame, true);
  check(
    shiftFrame.fluxMid > 0.25 && shiftPunchy.mid > shiftLegacy.mid * 0.65,
    'constant-loudness chord shift triggers per-bin fluxMid transient'
  );
}

// createMouseTracker
{
  const mt = createMouseTracker();
  const initial = mt.step(0, 0.016);
  check(initial.active === 0, 'mouse starts inactive');

  mt.onMove(0.8, 0.3, 100);
  const first = mt.step(116, 0.016);
  check(first.active > 0 && Math.abs(first.x - 0.8) < 0.01 && Math.abs(first.y - 0.3) < 0.01, 'first move snaps position and activates');

  mt.onMove(0.2, 0.7, 200);
  const moved = mt.step(216, 0.016);
  check(moved.x < 0.8 && moved.x > 0.2 && moved.speed > 0, 'mouse damps position and tracks speed');

  // Hold past 1200ms -> fades back to rest
  let rested = moved;
  for (let k = 0; k < 50; k++) {
    rested = mt.step(1600 + k * 50, 0.05);
  }
  check(rested.active === 0, 'parked mouse fades back to 0');

  mt.onMove(0.5, 0.5, 5000);
  mt.step(5016, 0.016);
  mt.onLeave();
  let left = mt.step(5032, 0.05);
  for (let k = 0; k < 50; k++) left = mt.step(5080 + k * 50, 0.05);
  check(left.active === 0, 'mouseleave fades mouse cleanly to 0');
}

// Hybrid Smart Clock (anti-wander buffering & track reset)
{
  const s = createInitialState();
  s.playback.state = 'playing';
  s.timeline.duration = 200;
  s.timeline.position = 40;
  s.timeline.updatedAt = 1000;
  s.timeline.lastAudioAt = 1000;

  // Unconnected audio never freezes playback (e.g. WE without audio listener)
  check(getLivePosition(s, 5000) === 44, 'unconnected audio advances normally');

  // Audio active at t=3000 -> advances cleanly to 42s
  syncTimelineAudio(s, true, 3000);
  check(getLivePosition(s, 3000) === 42, 'live audio advances clock accurately');

  // Audio stops at t=3000; silence observed at 4000ms (<1.5s grace) -> still extrapolating
  syncTimelineAudio(s, false, 4000);
  check(!s.timeline.audioStalled, 'silence under 1.5s stays within grace window');

  // Past 1.5s silence (t=4600ms) -> snaps back to lastAudioAt (42s), zero +1.6s overshoot!
  const changed = syncTimelineAudio(s, false, 4600);
  check(changed && s.timeline.audioStalled, 'silence >1.5s triggers audioStalled');
  check(getLivePosition(s, 10000) === 42, 'frozen clock stays pinned during long buffer');

  // Audio resumes at t=10000 -> re-anchors at 42s and ticks from there without jumping to 49s
  const resumed = syncTimelineAudio(s, true, 10000);
  check(resumed && !s.timeline.audioStalled, 'audio resume unfreezes timeline');
  check(getLivePosition(s, 12000) === 44, 'resumed clock continues smoothly from frozen pos');

  // Repeated OS position sets stalled = true cleanly
  s.timeline.stalled = true;
  check(getLivePosition(s, 20000) === 42, 'OS-stalled timeline refuses to extrapolate');

  resetTimeline(s);
  check(s.timeline.duration === 0 && s.timeline.position === 0 && !s.timeline.stalled, 'resetTimeline clears stale track time');
}

console.log('ALL HELPER TESTS PASSED');
