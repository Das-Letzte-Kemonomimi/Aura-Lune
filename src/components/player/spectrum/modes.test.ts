import { describe, it, expect, vi } from 'vitest';
import { installCanvasMock } from '../../../test/canvasMock';
import { VISUALIZER_MODES, type VisualizerMode } from './modeRegistry';
import { columnsFor } from './modes/columns';
import { sparkEdgeAlpha } from './modes/sparks';
import { buildRgbLut } from './palette';
import type { SpectrumFrame, VisualizerStage } from './visualizer';
import { createVisualizer } from './visualizers';

const mock = installCanvasMock();
const ctx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
const ctxState = ctx as unknown as Record<string, unknown>;

const SINE = Float32Array.from({ length: 400 }, (_, i) => Math.sin(i / 20) / 2);
const level = (value: number): number[] => Array(64).fill(value);

const STAGE: VisualizerStage = { ctx, width: 320, height: 88, dpr: 1, spillTop: 48, spillX: 16 };
const FRAME: SpectrumFrame = {
  dt: 1 / 60,
  bands: level(0.5),
  left: level(0.6),
  right: level(0.4),
  peakLevels: [0.6, 0.4],
  loudness: [-9, -12],
  scope: { left: SINE, right: SINE.map((v) => -v) },
  isPlaying: true,
  time: 3.4,
};
const SILENCE = { bands: level(0), left: level(0), right: level(0), peakLevels: [0, 0], isPlaying: false };
/** Loud and quiet in turn, so that beats are found. */
const beatAt = (i: number) => ({ bands: level(i % 8 < 2 ? 0.95 : 0.15), time: i / 60 });

/** Builds a mode and returns a function that draws one frame of it. */
function start(mode: VisualizerMode, stage: Partial<VisualizerStage> = {}) {
  const visualizer = createVisualizer(mode, { ...STAGE, ...stage });
  return (frame: Partial<SpectrumFrame> = {}) => {
    const isBusy = visualizer.draw({ ...FRAME, ...frame });
    visualizer.spill?.();
    return isBusy;
  };
}

/** A context that also hands the arguments of one method to `record`. */
const spyOnCtx = (method: string, record: (...args: number[]) => void) =>
  new Proxy(ctx, { get: (target, key) => (key === method ? record : Reflect.get(target, key)) });

/** The rectangles that a mode adds in its last of `frames` frames. */
function rectsOf(mode: VisualizerMode, frame: Partial<SpectrumFrame>, frames = 30): number[][] {
  let rects: number[][] = [];
  const draw = start(mode, { ctx: spyOnCtx('rect', (...args) => void rects.push(args)) });
  for (let i = 0; i < frames; i++) {
    rects = [];
    draw(frame);
  }
  return rects;
}

const count = (name: string) => mock.calls.filter((c) => c === name).length;
const countCanvases = (run: () => void) => {
  const create = vi.spyOn(document, 'createElement');
  run();
  const canvases = create.mock.calls.filter(([tag]) => tag === 'canvas').length;
  create.mockRestore();
  return canvases;
};
/** The mock context answers unset properties with a recorder function. */
const isDefault = (value: unknown, fallback: unknown) => typeof value === 'function' || value === fallback;

describe('every mode', () => {
  it.each(VISUALIZER_MODES)('%s draws normal, silent, tiny and wide frames', (mode) => {
    for (const stage of [{}, { width: 20, height: 10 }, { width: 1400, height: 72, dpr: 2 }, { spillTop: 0, spillX: 0 }]) {
      const draw = start(mode, stage);
      expect(() => draw()).not.toThrow();
      expect(() => draw(SILENCE)).not.toThrow();
    }
  });

  it.each(VISUALIZER_MODES)('%s keeps save/restore balanced and leaves compositing and alpha at their defaults', (mode) => {
    for (const width of [320, 1400]) {
      const draw = start(mode, { width });
      for (let i = 0; i < 20; i++) {
        mock.calls.length = 0;
        draw(i < 15 ? beatAt(i) : SILENCE);
        expect(count('restore')).toBe(count('save'));
        expect(isDefault(ctxState.globalCompositeOperation, 'source-over')).toBe(true);
        expect(isDefault(ctxState.globalAlpha, 1)).toBe(true);
      }
    }
  });

  it.each(VISUALIZER_MODES)('%s lets the loop sleep once paused and silent', (mode) => {
    const draw = start(mode);
    for (let i = 0; i < 20; i++) draw(beatAt(i));
    let isBusy = true;
    for (let i = 0; i < 600 && isBusy; i++) isBusy = draw({ ...SILENCE, dt: 1 / 30 });
    expect(isBusy).toBe(false);
  });

  it.each(VISUALIZER_MODES)('%s prepares its canvases and gradients once, not per frame', (mode) => {
    const draw = start(mode);
    mock.calls.length = 0;
    const canvases = countCanvases(() => {
      for (let i = 0; i < 60; i++) draw(beatAt(i));
    });
    expect(canvases).toBe(0);
    expect(count('createLinearGradient') + count('createRadialGradient') + count('createImageData')).toBe(0);
  });
});

describe('bar-family modes', () => {
  it('derives the column count from the width within the bounds', () => {
    expect(columnsFor(320, 5, 24, 192)).toBe(64);
    expect(columnsFor(1400, 5, 24, 192)).toBe(192);
    expect(columnsFor(20, 5, 24, 192)).toBe(24);
    expect(columnsFor(320, 6, 16, 128)).toBe(53);
  });

  it('analyzer draws all bars in one fill and all peak dots in another', () => {
    const draw = start('analyzer');
    mock.calls.length = 0;
    draw();
    expect(count('fill')).toBe(2);
  });

  it.each([72, 88, 110])('led matrix batches its dots (one fill per row) at %i px', (height) => {
    const draw = start('led_matrix', { width: 1400, height });
    mock.calls.length = 0;
    draw({ bands: level(1) });
    expect(count('fill')).toBeLessThanOrEqual(height / 5);
    expect(count('drawImage')).toBe(1); // the unlit grid comes from a cached layer
  });

  it('aqua glass batches bars, highlights, reflection and peaks', () => {
    const draw = start('aqua_bars');
    for (let i = 0; i < 10; i++) draw(beatAt(i));
    mock.calls.length = 0;
    draw(beatAt(10));
    expect(count('fill')).toBe(4);
  });

  it('stereo split draws the left channel up and the right channel down from the middle', () => {
    const bars = rectsOf('stereo_split', { left: level(0.9), right: level(0.1) }).filter(([, , , h]) => h > 2);
    const up = bars.filter(([, y]) => y < 44);
    const down = bars.filter(([, y]) => y === 44);
    expect(up.length).toBe(down.length);
    expect(up[0][3]).toBeGreaterThan(down[0][3] * 5);
  });

  it('stereo mirror draws each channel on its own side', () => {
    const pills: number[][] = [];
    const draw = start('mirrored', { ctx: spyOnCtx('roundRect', (...args) => void pills.push(args)) });
    for (let i = 0; i < 30; i++) {
      pills.length = 0;
      draw({ left: level(0.9), right: level(0.1) });
    }
    const tallest = (isLeft: boolean) => Math.max(...pills.filter(([x]) => x < 160 === isLeft).map(([, , , h]) => h));
    expect(tallest(true)).toBeGreaterThan(tallest(false) * 5);
  });

  it('peak meter reads dBFS: full at 0 dB, a third at -20 dB', () => {
    const segments = rectsOf('peak_meter', { peakLevels: [1, 0.1] }, 1);
    const full = segments.length / 2 - 1; // every segment is filled once (lit or unlit), plus one peak per channel
    const peaks = segments.slice(-2).map(([x]) => (x - 16) / 5 + 1);
    expect(peaks).toEqual([full, Math.round(full * 10 ** (-20 / 40))]);
  });

  it('loudness meter settles on its readings and falls to nothing in silence', () => {
    let bars: number[][] = [];
    const draw = start('loudness_meter', { ctx: spyOnCtx('fillRect', (...args) => void bars.push(args)) });
    const litWidth = (loudness: [number, number]) => {
      for (let i = 0; i < 300; i++) {
        bars = [];
        draw({ loudness });
      }
      const [trackM, trackS, ...rest] = bars.filter(([, , , h]) => h > 2);
      const lit = rest.filter(([, , w]) => w !== 2);
      const share = ([, top, full]: number[]) => lit.filter(([, y]) => y === top).reduce((sum, [, , w]) => sum + w, 0) / full;
      return [share(trackM), share(trackS)];
    };
    const [momentary, shortTerm] = litWidth([-9, -18]);
    expect(momentary).toBeCloseTo(0.75, 2);
    expect(shortTerm).toBeCloseTo(0.5, 2);
    expect(Math.max(...litWidth([-Infinity, -Infinity]))).toBeLessThan(0.001);
    expect(litWidth([3, 0])[0]).toBeCloseTo(1, 2);
  });
});

describe('oscilloscope', () => {
  it('draws the samples it is given, centred on the middle line', () => {
    const y: number[] = [];
    const flat = new Float32Array(400);
    const draw = start('oscilloscope', { ctx: spyOnCtx('lineTo', (_x, value) => void y.push(value)) });
    draw({ scope: { left: flat.map(() => 1), right: flat }, isPlaying: false });
    expect(new Set(y.filter((v) => v !== 44)).size).toBe(1);
    expect(Math.min(...y)).toBeGreaterThan(0);
    expect(Math.min(...y)).toBeLessThan(10);
  });
});

describe('scrolling and feedback modes', () => {
  it('spectrogram only blits while paused and shifts while playing', () => {
    const draw = start('spectrogram');
    draw({ dt: 0.1 });
    mock.calls.length = 0;
    draw({ dt: 0.1, isPlaying: false });
    expect(count('drawImage')).toBe(1);
    mock.calls.length = 0;
    draw({ dt: 0.1 });
    expect(count('drawImage')).toBe(2); // the shift copy plus the blit
  });

  it('warp tunnel draws feedback plus output per frame, and only the last image while paused', () => {
    const draw = start('feedback_warp');
    draw();
    mock.calls.length = 0;
    draw();
    expect(count('drawImage')).toBe(2);
    mock.calls.length = 0;
    draw({ isPlaying: false });
    expect(count('drawImage')).toBe(1);
  });

  it('ridgeline stacks one more line for every 50 ms of music', () => {
    const draw = start('ridgeline');
    const linesDrawn = () => {
      mock.calls.length = 0;
      draw({ dt: 0.05 });
      return count('stroke');
    };
    const first = linesDrawn();
    expect(linesDrawn()).toBe(first + 1);
    for (let i = 0; i < 30; i++) linesDrawn();
    expect(linesDrawn()).toBe(Math.floor(88 / 6));
  });
});

describe('scene modes', () => {
  it('sparks and stars are deterministic', () => {
    for (const [mode, method] of [['particles', 'rect'], ['starfield', 'lineTo']] as const) {
      const run = () => {
        const drawn: number[][] = [];
        const draw = start(mode, { ctx: spyOnCtx(method, (...args) => void drawn.push(args)) });
        for (let i = 0; i < 120; i++) draw(beatAt(i));
        return drawn;
      };
      const first = run();
      expect(first.length).toBeGreaterThan(0);
      expect(run()).toEqual(first);
    }
  });

  it('sparks keep animating while paused until the last one dies', () => {
    const draw = start('particles');
    for (let i = 0; i < 60; i++) draw(beatAt(i));
    expect(draw(SILENCE)).toBe(true);
  });

  it('sparks batch their dots into at most 12 fills plus the columns and their hot edge', () => {
    const draw = start('particles');
    for (let i = 0; i < 60; i++) draw(beatAt(i));
    mock.calls.length = 0;
    draw(beatAt(60));
    expect(count('fill')).toBeLessThanOrEqual(14);
  });

  it('sparks fly above the frame into the spill room', () => {
    const rects: number[][] = [];
    const draw = start('particles', { ctx: spyOnCtx('rect', (...args) => void rects.push(args)) });
    for (let i = 0; i < 120; i++) draw(beatAt(i));
    expect(Math.min(...rects.map(([, y]) => y))).toBeLessThan(-10);
  });

  it('spark edge alpha: full inside, dimmed outside, gone at the edge of the spill room', () => {
    const room = { width: 320, height: 88, spillTop: 48, spillX: 16 };
    expect(sparkEdgeAlpha(room, 100, 40)).toBe(1);
    const justAbove = sparkEdgeAlpha(room, 100, -1);
    expect(justAbove).toBeGreaterThan(0.7);
    expect(justAbove).toBeLessThan(1);
    expect(sparkEdgeAlpha(room, 100, -24)).toBeCloseTo(0.4);
    expect(sparkEdgeAlpha(room, 100, -48)).toBe(0);
    expect(sparkEdgeAlpha(room, 100, -60)).toBe(0);
    expect(sparkEdgeAlpha(room, -8, 40)).toBeCloseTo(0.4);
    expect(sparkEdgeAlpha(room, 330, 40)).toBeCloseTo(0.3);
    expect(sparkEdgeAlpha(room, 100, 95)).toBe(0);
    // Without spill room nothing outside the frame shows
    expect(sparkEdgeAlpha({ ...room, spillTop: 0, spillX: 0 }, 100, -1)).toBe(0);
  });

  it('synthwave draws in a few batched calls', () => {
    const draw = start('synthwave', { width: 1400 });
    mock.calls.length = 0;
    draw();
    expect(count('drawImage')).toBe(1);
    expect(count('fill')).toBe(2); // sun, mountains
    expect(count('stroke')).toBe(4); // mountain glow + outline, two grid families
  });

  it('hyperdrive batches its stars into at most 9 strokes', () => {
    const draw = start('starfield');
    for (let i = 0; i < 30; i++) draw(beatAt(i));
    mock.calls.length = 0;
    draw(beatAt(30));
    expect(count('stroke')).toBeGreaterThan(0);
    expect(count('stroke')).toBeLessThanOrEqual(9);
  });

  it('acid plasma writes its pixels once per frame and blits them with one draw', () => {
    const draw = start('plasma');
    mock.calls.length = 0;
    draw();
    expect(count('putImageData')).toBe(1);
    expect(count('drawImage')).toBe(1);
  });
});

it('builds a packed RGB palette that hits its end stops', () => {
  expect(Array.from(buildRgbLut(['#000000', '#ff8000'], 3))).toEqual([0, 0, 0, 128, 64, 0, 255, 128, 0]);
});
