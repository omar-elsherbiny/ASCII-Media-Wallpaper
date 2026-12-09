// Global ColorThief 2.4.0 loaded by color-thief.min.js.

export type RgbTuple = [number, number, number];

declare global {
  class ColorThief {
    getColor(sourceImage: HTMLImageElement, quality?: number): RgbTuple | null;
    getPalette(
      sourceImage: HTMLImageElement,
      colorCount?: number,
      quality?: number
    ): RgbTuple[] | null;
  }
}
