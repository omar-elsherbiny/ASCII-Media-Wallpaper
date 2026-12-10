import {
  chromaBrightness,
  computeExposure,
  computeGrid,
  pickEvenRamp,
} from '../src/ascii/math';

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

// computeGrid (cells 6x10 physical px, box 1144x756)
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
  const tiny = computeGrid(300, 300, 6, 10, 1, 1);
  check(tiny.cols === 1 && tiny.rows === 1, 'tiny box clamps to 1x1');
  const sq = computeGrid(300, 300, 6, 10, 1144, 756);
  check(sq.cols === 125 && sq.rows === 75, 'square cover fills the height (125x75)');
}

// chromaBrightness
{
  check(chromaBrightness(0, 0, 0, 0.35) === 0, 'black stays black');
  check(Math.abs(chromaBrightness(1, 1, 1, 0.35) - 1) < 1e-9, 'white stays white');
  const gray = chromaBrightness(0.4, 0.4, 0.4, 0.35);
  check(Math.abs(gray - 0.4) < 1e-9, 'gray is unchanged by the chroma weight');
  const red = chromaBrightness(0.8, 0, 0, 0.35);
  const redLumaOnly = 0.2126 * 0.8;
  check(red > redLumaOnly * 1.5, 'saturated red is lifted above plain luma');
}

// computeExposure
{
  const ramp = (n: number, from: number, to: number): number[] =>
    Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));

  const dark = computeExposure(ramp(1000, 0, 0.15));
  check(dark.low <= 0.01, 'dark cover keeps a near-zero low');
  check(Math.abs(dark.high - 0.3) < 1e-9, 'dark cover is lifted (high floors at 0.30)');

  const bright = computeExposure(ramp(1000, 0, 1));
  check(bright.high <= 0.96 && bright.high > 0.9, 'bright cover high stays below 0.96');
  check(bright.low <= 0.06, 'bright cover keeps its shadows');

  const flat = computeExposure(ramp(1000, 0.3, 0.33));
  check(flat.low === 0.14, 'flat mid cover low is capped at 0.14');
  check(flat.high - flat.low >= 0.28 - 1e-9, 'flat cover keeps a minimum span');

  const empty = computeExposure([]);
  check(empty.low === 0 && empty.high === 1, 'empty input gives the identity range');

  const black = computeExposure(new Float32Array(500));
  check(black.low === 0 && Math.abs(black.high - 0.3) < 1e-9, 'pure black does not divide by zero');
}

console.log('ASCII HELPER TESTS PASSED');
