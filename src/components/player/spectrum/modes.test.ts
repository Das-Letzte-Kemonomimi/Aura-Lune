import { describe, it, expect } from 'vitest';
import { MODE_DRAWERS, VISUALIZER_MODES, VisualizerRuntime, type SpectrumDrawState } from './index';
import { GradientCache } from '../../../utils/canvasDraw';
import { installCanvasMock } from '../../../test/canvasMock';

const mock = installCanvasMock();
const ctx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
const ctxState = ctx as unknown as Record<string, unknown>;

const state = (overrides: Partial<SpectrumDrawState> = {}): SpectrumDrawState => ({
  ctx,
  width: 320,
  height: 88,
  dpr: 1,
  dt: 1 / 60,
  bands: Array(32).fill(0.5),
  peaks: Array(32).fill(0.6),
  count: 32,
  left: Array(32).fill(0.6),
  right: Array(32).fill(0.4),
  stereoCount: 32,
  isPlaying: true,
  time: 3.4,
  gradients: new GradientCache(),
  rt: new VisualizerRuntime(),
  ...overrides,
});

const count = (name: string) => mock.calls.filter((c) => c === name).length;
/** The mock context answers unset properties with a recorder function. */
const isDefault = (value: unknown, fallback: unknown) => typeof value === 'function' || value === fallback;

describe('mode drawers (shared contract)', () => {
  it.each(VISUALIZER_MODES)('%s draws without throwing for normal, silent, single-band, tiny and wide inputs', (mode) => {
    const draw = MODE_DRAWERS[mode];
    const rt = new VisualizerRuntime();
    expect(() => draw(state({ rt }))).not.toThrow();
    expect(() =>
      draw(state({ rt, bands: Array(32).fill(0), peaks: Array(32).fill(0), left: Array(32).fill(0), right: Array(32).fill(0), isPlaying: false })),
    ).not.toThrow();
    expect(() => draw(state({ rt, bands: [0.7], peaks: [0.7], count: 1, left: [0.7], right: [0.7], stereoCount: 1 }))).not.toThrow();
    expect(() => draw(state({ rt, width: 20, height: 10 }))).not.toThrow();
    expect(() => draw(state({ rt, width: 1400, height: 72, dpr: 2 }))).not.toThrow();
  });

  it.each(VISUALIZER_MODES)('%s keeps save/restore balanced and leaves compositing and alpha at their defaults', (mode) => {
    const rt = new VisualizerRuntime();
    for (const s of [state({ rt }), state({ rt, width: 1400, height: 110 }), state({ rt, isPlaying: false })]) {
      mock.calls.length = 0;
      MODE_DRAWERS[mode](s);
      expect(count('restore')).toBe(count('save'));
      expect(isDefault(ctxState.globalCompositeOperation, 'source-over')).toBe(true);
      expect(isDefault(ctxState.globalAlpha, 1)).toBe(true);
    }
  });

  it.each(VISUALIZER_MODES)('%s lets the loop sleep once paused and silent', (mode) => {
    const rt = new VisualizerRuntime();
    const silent = { bands: Array(32).fill(0), peaks: Array(32).fill(0), left: Array(32).fill(0), right: Array(32).fill(0), isPlaying: false };
    let busy: boolean | void = true;
    for (let i = 0; i < 600 && busy === true; i++) busy = MODE_DRAWERS[mode](state({ rt, ...silent, dt: 1 / 30 }));
    expect(busy).not.toBe(true);
  });
});

describe('classic modes', () => {
  it('bars reuse cached gradients instead of creating one per bar per frame', () => {
    const gradients = new GradientCache();
    mock.calls.length = 0;
    MODE_DRAWERS.bars(state({ gradients }));
    const first = count('createLinearGradient');
    mock.calls.length = 0;
    MODE_DRAWERS.bars(state({ gradients }));
    expect(count('createLinearGradient')).toBe(0);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(1); // all bars of the same height share one gradient
  });

  it('wave skips drawing with fewer than two bands (regression: division by zero)', () => {
    mock.calls.length = 0;
    MODE_DRAWERS.wave(state({ bands: [0.5], count: 1 }));
    expect(mock.calls).not.toContain('quadraticCurveTo');
    expect(mock.calls).not.toContain('stroke');
  });
});
