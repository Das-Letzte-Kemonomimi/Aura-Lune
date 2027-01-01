// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { drawScrollbar, type RollFrame } from './pianoRollFrame';

const frame: RollFrame = {
  roll: { x: 56, y: 20, w: 600, h: 300 },
  minimap: null,
  dpr: 1,
  time: { originMs: 0, pxPerSec: 100, left: 56 },
  t0: 0,
  t1: 6000,
  pitch: { minMidi: 21, maxMidi: 108, keyHeight: 10, top: 20, scrollRows: 0 },
  viewRows: 30,
  maxScroll: 58,
  position: 0,
};

describe('drawScrollbar', () => {
  it('fills the track and the thumb each on their own', () => {
    let path: number[] = [];
    const filled: number[][] = [];
    const ctx = {
      beginPath: () => (path = []),
      roundRect: (_x: number, _y: number, _w: number, h: number) => path.push(h),
      fill: () => filled.push([...path]),
    } as unknown as CanvasRenderingContext2D;
    // A note drawn before the scrollbar
    path = [14];

    drawScrollbar(ctx, frame);

    expect(filled).toEqual([[300], [(30 / 88) * 300]]);
  });
});
