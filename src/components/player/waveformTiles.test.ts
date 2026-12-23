import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installCanvasMock, type CanvasMock } from '../../test/canvasMock';
import { DEFAULT_WAVE_COLORS } from './waveformColors';
import type { WaveformDetail } from './waveformDetail';
import { drawTile, TILE_WIDTH, WaveformTileCache, zoomedBars, type ZoomedWaveSpec } from './waveformTiles';

const RATE = 43.06640625;

function detail(frameCount: number, level: (frame: number) => number = () => 200): WaveformDetail {
  const frames = new Uint8Array(frameCount * 4);
  for (let i = 0; i < frameCount; i++) frames.set([level(i), 200, 50, 20], i * 4);
  return { frameRate: RATE, frameCount, frames };
}

/** 100 px a second at 1x. */
const spec = (overrides: Partial<ZoomedWaveSpec> = {}): ZoomedWaveSpec => ({
  detail: detail(Math.round(60 * RATE)),
  pxPerMs: 0.1,
  scale: 1,
  height: 50,
  palette: DEFAULT_WAVE_COLORS.bands,
  ...overrides,
});

/** x, y, width and height of every bar on a tile. */
function bars(s: ZoomedWaveSpec, index: number) {
  const fillRect = vi.fn();
  drawTile({ fillRect } as unknown as CanvasRenderingContext2D, s, index);
  return fillRect.mock.calls as [number, number, number, number][];
}

describe('zoomedBars', () => {
  it('gives every frame its own bar when there is room, and pools them when there is not', () => {
    expect(zoomedBars(spec())).toMatchObject({ framesPerBar: 1 });
    const wide = zoomedBars(spec({ pxPerMs: 0.03 }));
    expect(wide.framesPerBar).toBeGreaterThan(1);
    expect(wide.pitch).toBeGreaterThanOrEqual(2.2);
  });
});

describe('drawTile', () => {
  it('puts a loud moment where it is heard', () => {
    // Frame i is centred on (i + 1) / RATE seconds
    const frame = Math.round(12 * RATE) - 1;
    const s = spec({ detail: detail(Math.round(60 * RATE), (i) => (i === frame ? 255 : 13)) });
    const x = 12 * 100; // px
    const loud = bars(s, Math.floor(x / TILE_WIDTH)).filter(([, , , h]) => h > 5);
    expect(loud).toHaveLength(1);
    const [left, , width] = loud[0];
    expect(Math.abs(left + width / 2 - (x % TILE_WIDTH))).toBeLessThan(2);
  });

  it('keeps the loudest frame of a pooled bar', () => {
    const s = spec({ pxPerMs: 0.03, detail: detail(400, (i) => (i === 100 ? 255 : 13)) });
    expect(bars(s, 0).filter(([, , , h]) => h > 5)).toHaveLength(1);
  });

  it('continues over the edge of a tile without a gap or an extra bar', () => {
    const s = spec();
    const { pitch } = zoomedBars(s);
    const placed = [
      ...bars(s, 0).map(([x]) => x),
      ...bars(s, 1).map(([x]) => x + TILE_WIDTH),
    ];
    const unique = [...new Set(placed)].sort((a, b) => a - b);
    for (let i = 1; i < unique.length; i++) {
      expect(Math.abs(unique[i] - unique[i - 1] - pitch)).toBeLessThanOrEqual(1);
    }
  });

  it('draws nothing after the last frame', () => {
    expect(bars(spec({ detail: detail(10) }), 3)).toEqual([]);
  });
});

describe('WaveformTileCache', () => {
  let canvasMock: CanvasMock;
  beforeEach(() => {
    canvasMock = installCanvasMock();
  });
  afterEach(() => canvasMock.restore());

  const NEEDLE = 400;

  function setup() {
    const cache = new WaveformTileCache();
    const copies: { x: number; width: number; alpha: number }[] = [];
    const ctx = {
      canvas: { width: 800 },
      globalAlpha: 1,
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      drawImage(this: { globalAlpha: number }, ...a: number[]) {
        copies.push({ x: a[5], width: a[7], alpha: this.globalAlpha });
      },
    } as unknown as CanvasRenderingContext2D;
    /** Draws with the needle at `px` of the track; returns the copies and how many tiles were drawn for it. */
    const draw = (px: number, s: ZoomedWaveSpec) => {
      copies.length = 0;
      const before = canvasMock.widthAssignments();
      cache.draw(ctx, s, NEEDLE - px, NEEDLE);
      return { copies: [...copies].sort((a, b) => a.x - b.x), drawn: canvasMock.widthAssignments() - before };
    };
    return draw;
  }

  it('covers the canvas without seams and dims what is still to come', () => {
    const { copies } = setup()(2000, spec());
    let x = 0;
    for (const copy of copies) {
      expect(copy.x).toBe(x);
      x += copy.width;
      expect(copy.alpha === 1).toBe(copy.x < NEEDLE);
    }
    expect(x).toBe(800);
  });

  it('leaves the space before the start and after the end empty', () => {
    const draw = setup();
    const s = spec();
    expect(draw(0, s).copies[0].x).toBe(NEEDLE);
    const end = draw(6000, s).copies.at(-1)!;
    // The last tile may reach a little beyond the last bar
    expect(end.x + end.width).toBeLessThan(NEEDLE + TILE_WIDTH);
  });

  it('draws a tile once while it stays in use, and again for another zoom', () => {
    const draw = setup();
    const s = spec();
    expect(draw(2000, s).drawn).toBeGreaterThan(0);
    expect(draw(2003, { ...s }).drawn).toBe(0);
    expect(draw(2003, { ...s, pxPerMs: 0.05 }).drawn).toBeGreaterThan(0);
  });

  it('forgets tiles that went out of use long ago', () => {
    const draw = setup();
    const s = spec({ detail: detail(Math.round(300 * RATE)) });
    draw(400, s);
    for (let px = 400; px < 20_000; px += 500) draw(px, s);
    expect(draw(400, s).drawn).toBeGreaterThan(0);
  });
});
