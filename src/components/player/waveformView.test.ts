// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fractionAtX, needleX, scrollingView, wholeTrackView, xAtFraction } from './waveformView';

describe('waveform view', () => {
  it.each([
    ['whole track', wholeTrackView(400)],
    ['scrolling', scrollingView(400, 1040, 0.5)],
  ])('%s: a moment and its x convert into each other', (_name, view) => {
    for (const fraction of [0, 0.25, 0.5, 0.8, 1]) {
      expect(fractionAtX(view, xAtFraction(view, fraction))).toBeCloseTo(fraction, 9);
    }
  });

  it('keeps the current moment of the scrolling wave under the needle', () => {
    for (const fraction of [0, 0.3, 1]) {
      expect(xAtFraction(scrollingView(401, 1040, fraction), fraction)).toBeCloseTo(needleX(401), 9);
    }
  });

  it('stays inside the track next to its ends', () => {
    const start = scrollingView(400, 1040, 0);
    expect(fractionAtX(start, 10)).toBe(0);
    expect(fractionAtX(scrollingView(400, 1040, 1), 390)).toBe(1);
    expect(fractionAtX(wholeTrackView(0), 10)).toBe(0);
  });
});
