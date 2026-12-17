import {
  chromaBrightness,
  computeCoverRect,
  computeExposure,
  computeGrid,
  hexToRgb01,
  pickAmbientColors,
  pickEvenRamp,
} from '../src/ascii/math';
import { clearTrackState, createInitialState } from '../src/state';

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

console.log('ALL HELPER TESTS PASSED');
