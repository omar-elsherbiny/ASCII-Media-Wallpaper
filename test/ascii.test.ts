import {
  buildPalette,
  computeGrid,
  hexToRgb01,
  pickDuotone,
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

// colors
{
  const orange = hexToRgb01('#ff8000');
  check(!!orange && orange[0] === 1 && Math.abs(orange[1] - 128 / 255) < 1e-9, 'parses #rrggbb');
  const white = hexToRgb01('#fff');
  check(!!white && white.every((v) => v === 1), 'parses #rgb');
  check(hexToRgb01('nope') === null, 'rejects invalid hex');

  const palette = buildPalette('#ff0000', ['#FF0000', '#00ff00', 'bad', '#0000ff'], 3);
  check(palette.length === 3, 'palette respects max and drops duplicates and invalid');
  check(palette[0][0] === 1 && palette[0][1] === 0, 'dominant color is first');

  const pair = pickDuotone([[0, 0, 0], [1, 0, 0], [0, 0, 1], [0.1, 0.1, 0.1]]);
  check(pair.dark[2] === 1 && pair.light[0] === 1, 'duotone skips near-black and picks the distinct pair');
  check(pickDuotone([]).light[0] === 1, 'duotone has an empty fallback');
  const single = pickDuotone([[0.8, 0.4, 0.2]]);
  check(single.dark[0] < single.light[0], 'single color gives a dark and light variant');
}

console.log('ASCII HELPER TESTS PASSED');
