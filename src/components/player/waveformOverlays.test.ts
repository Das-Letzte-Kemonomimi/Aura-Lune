// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { drawBeatLines, drawLoopZone, drawMarks, drawTimeTicks } from './waveformOverlays';
import { scrollingView, wholeTrackView, type WaveView } from './waveformView';

const WIDTH = 400;

function recorder() {
  const fillRect = vi.fn();
  const ctx = { save: vi.fn(), restore: vi.fn(), fillRect } as unknown as CanvasRenderingContext2D;
  /** x and width of every rectangle drawn. */
  return { ctx, rects: () => fillRect.mock.calls.map(([x, , w]) => [x, w] as [number, number]) };
}

function loop(view: WaveView, pointA: number | null, pointB: number | null) {
  const { ctx, rects } = recorder();
  drawLoopZone(ctx, { view, width: WIDTH, height: 60, durationMs: 100_000, pointA, pointB, color: '#0ff' });
  return rects();
}

describe('drawLoopZone', () => {
  it('covers the stretch between A and B on the whole track', () => {
    expect(loop(wholeTrackView(WIDTH), 25_000, 50_000)).toEqual([[100, 100], [99, 2], [199, 2]]);
  });

  it('moves with the scrolling wave: a loop starting at the current moment starts at the needle', () => {
    // 1000 px for 100 s, playing at 50 s: B at 60 s is 100 px right of the needle (x = 200)
    expect(loop(scrollingView(WIDTH, 1000, 0.5), 50_000, 60_000)).toEqual([[200, 100], [199, 2], [299, 2]]);
  });

  it('cuts the zone at the edges and leaves out points that are not in view', () => {
    expect(loop(scrollingView(WIDTH, 1000, 0.5), 0, 100_000)).toEqual([[0, WIDTH]]);
    expect(loop(scrollingView(WIDTH, 1000, 0.5), 0, 10_000)).toEqual([]);
  });

  it('shows a single point without a zone', () => {
    expect(loop(wholeTrackView(WIDTH), 25_000, null)).toEqual([[99, 2]]);
  });
});

describe('drawMarks', () => {
  it('draws the bookmarks that are in view', () => {
    const { ctx, rects } = recorder();
    const view = scrollingView(WIDTH, 1000, 0.5);
    drawMarks(ctx, { view, width: WIDTH, height: 60, durationMs: 100_000, positionsMs: [1_000, 55_000], color: '#fa0' });
    expect(rects()).toEqual([[249.5, 1]]);
  });
});

describe('beats and time on the DJ wave', () => {
  /** 100 s track, needle (x = 200) at 50 s. */
  const area = (pxPerSecond: number) => ({
    view: scrollingView(WIDTH, pxPerSecond * 100, 0.5),
    width: WIDTH,
    height: 60,
    durationMs: 100_000,
  });
  /** 120 BPM in 4/4 from 0 s. */
  const beats = Array.from({ length: 200 }, (_, i) => ({ time_ms: i * 500, beat_number: (i % 4) + 1, is_downbeat: i % 4 === 0 }));

  it('draws the beats in view where they are heard', () => {
    const { ctx, rects } = recorder();
    drawBeatLines(ctx, { ...area(100), beats });
    // 4 s in view: 48 s to 52 s
    expect(rects().map(([x]) => x)).toEqual([0, 50, 100, 150, 200, 250, 300, 350, 400]);
  });

  it('keeps only the first beat of each bar where the beats would run together', () => {
    const { ctx, rects } = recorder();
    drawBeatLines(ctx, { ...area(10), beats });
    // 2 s per bar, 40 s in view
    expect(rects()).toHaveLength(21);
    expect(rects()[1][0] - rects()[0][0]).toBe(20);
  });

  it('marks round times inside the track only', () => {
    const { ctx, rects } = recorder();
    drawTimeTicks(ctx, { ...area(25), view: scrollingView(WIDTH, 2500, 0) });
    // From 0 s at the needle to 8 s at the right edge, every 2 s, at both edges of the wave
    expect([...new Set(rects().map(([x]) => x))]).toEqual([200, 250, 300, 350, 400]);
  });
});
