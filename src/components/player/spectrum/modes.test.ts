import { describe, it, expect, vi } from 'vitest';
import { MODE_DRAWERS, SPILL_DRAWERS, VISUALIZER_MODES, VisualizerRuntime, type SpectrumDrawState } from './index';
import { sparkEdgeAlpha } from './modes/scenes';
import { loudnessFraction } from './modes/loudness';
import { meterFraction } from './modes/stereo';
import { STARFIELD_STATE_KEY, type StarfieldState } from './modes/starfield';
import { plasmaField } from './modes/plasma';
import { buildRgbLut } from './palette';
import { GradientCache } from '../../../utils/canvasDraw';
import { installCanvasMock } from '../../../test/canvasMock';
import { columnsFor } from './modes/columns';
import { ledGrid } from './modes/matrix';

const mock = installCanvasMock();
const ctx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
const ctxState = ctx as unknown as Record<string, unknown>;

const SINE = Float32Array.from({ length: 400 }, (_, i) => Math.sin(i / 20) / 2);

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
  peakLevels: [0.6, 0.4],
  loudness: [-9, -12],
  scope: { left: SINE, right: SINE.map((v) => -v) },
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
  it('every mode draws without throwing for normal, silent, single-band, tiny and wide inputs', () => {
    for (const mode of VISUALIZER_MODES) {
      const draw = MODE_DRAWERS[mode];
      const rt = new VisualizerRuntime();
      expect(() => draw(state({ rt })), mode).not.toThrow();
      expect(
        () => draw(state({ rt, bands: Array(32).fill(0), peaks: Array(32).fill(0), left: Array(32).fill(0), right: Array(32).fill(0), isPlaying: false })),
        mode,
      ).not.toThrow();
      expect(() => draw(state({ rt, bands: [0.7], peaks: [0.7], count: 1, left: [0.7], right: [0.7], stereoCount: 1 })), mode).not.toThrow();
      expect(() => draw(state({ rt, width: 20, height: 10 })), mode).not.toThrow();
      expect(() => draw(state({ rt, width: 1400, height: 72, dpr: 2 })), mode).not.toThrow();
    }
  });

  it('every mode keeps save/restore balanced and leaves compositing and alpha at their defaults', () => {
    for (const mode of VISUALIZER_MODES) {
      const rt = new VisualizerRuntime();
      for (const s of [state({ rt }), state({ rt, width: 1400, height: 110 }), state({ rt, isPlaying: false })]) {
        mock.calls.length = 0;
        MODE_DRAWERS[mode](s);
        expect(count('restore'), mode).toBe(count('save'));
        expect(isDefault(ctxState.globalCompositeOperation, 'source-over'), mode).toBe(true);
        expect(isDefault(ctxState.globalAlpha, 1), mode).toBe(true);
      }
    }
  });

  it('every mode lets the loop sleep once paused and silent', () => {
    const silent = { bands: Array(32).fill(0), peaks: Array(32).fill(0), left: Array(32).fill(0), right: Array(32).fill(0), isPlaying: false };
    for (const mode of VISUALIZER_MODES) {
      const rt = new VisualizerRuntime();
      let busy: boolean | void = true;
      for (let i = 0; i < 600 && busy === true; i++) busy = MODE_DRAWERS[mode](state({ rt, ...silent, dt: 1 / 30 }));
      expect(busy, mode).not.toBe(true);
    }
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
    expect(first).toBeLessThanOrEqual(2); // the bars share one gradient, their reflection another
  });

  it('wave skips drawing with fewer than two bands (regression: division by zero)', () => {
    mock.calls.length = 0;
    MODE_DRAWERS.wave(state({ bands: [0.5], count: 1 }));
    expect(mock.calls).not.toContain('quadraticCurveTo');
    expect(mock.calls).not.toContain('stroke');
  });
});

describe('oscilloscope', () => {
  it('draws the samples it is given, centred on the middle line', () => {
    const y: number[] = [];
    const lineTo = (_x: number, value: number) => void y.push(value);
    const recording = new Proxy(ctx, { get: (target, key) => (key === 'lineTo' ? lineTo : Reflect.get(target, key)) });
    const flat = new Float32Array(400);
    MODE_DRAWERS.oscilloscope(state({ ctx: recording, scope: { left: flat.map(() => 1), right: flat }, isPlaying: false }));
    expect(new Set(y.filter((v) => v !== 44)).size).toBe(1);
    expect(Math.min(...y)).toBeGreaterThan(0);
    expect(Math.min(...y)).toBeLessThan(10);
  });
});

describe('new scene modes', () => {
  it.each(['neon_city', 'fox_run', 'great_wave', 'ferrofluid'] as const)('%s builds its scenery once per size', (mode) => {
    const rt = new VisualizerRuntime();
    const gradients = new GradientCache();
    const loud = (i: number) => state({ rt, gradients, bands: Array(32).fill(i % 8 < 2 ? 0.95 : 0.15), time: i / 60 });
    for (let i = 0; i < 60; i++) MODE_DRAWERS[mode](loud(i));
    const create = vi.spyOn(document, 'createElement');
    mock.calls.length = 0;
    for (let i = 60; i < 120; i++) MODE_DRAWERS[mode](loud(i));
    expect(create.mock.calls.filter(([tag]) => tag === 'canvas')).toHaveLength(0);
    expect(count('createLinearGradient') + count('createRadialGradient')).toBe(0);
    create.mockRestore();
  });

  it('ferrofluid draws a narrow frame after a wide one like a fresh runtime does', () => {
    const narrowFrame = (rt: VisualizerRuntime) => {
      const curves: number[][] = [];
      const bezierCurveTo = (...args: number[]) => void curves.push(args);
      const recording = new Proxy(ctx, { get: (target, key) => (key === 'bezierCurveTo' ? bezierCurveTo : Reflect.get(target, key)) });
      rt.reset();
      MODE_DRAWERS.ferrofluid(state({ rt, ctx: recording }));
      return curves;
    };
    const used = new VisualizerRuntime();
    MODE_DRAWERS.ferrofluid(state({ rt: used, width: 1400 }));
    const fresh = narrowFrame(new VisualizerRuntime());
    expect(fresh.length).toBeGreaterThan(0);
    expect(narrowFrame(used)).toEqual(fresh);
  });

  it('stereo mirror draws each channel on its own side', () => {
    const rt = new VisualizerRuntime();
    for (let i = 0; i < 30; i++) MODE_DRAWERS.mirrored(state({ rt, left: Array(32).fill(0.9), right: Array(32).fill(0.1) }));
    const half = columnsFor(160, 9, 12, 110);
    expect(rt.columns('mir:l', half).levels[0]).toBeGreaterThan(rt.columns('mir:r', half).levels[0]);
  });
});

describe('bar-family modes', () => {
  it('derives the column count from the width within the bounds', () => {
    expect(columnsFor(320, 5, 24, 192)).toBe(64);
    expect(columnsFor(1400, 5, 24, 192)).toBe(192);
    expect(columnsFor(20, 5, 24, 192)).toBe(24);
    expect(columnsFor(320, 6, 16, 128)).toBe(53);
    expect(columnsFor(1400, 6, 16, 128)).toBe(128);
  });

  it('analyzer creates at most one gradient on the first frame and none on the next', () => {
    const gradients = new GradientCache();
    const rt = new VisualizerRuntime();
    mock.calls.length = 0;
    MODE_DRAWERS.analyzer(state({ gradients, rt }));
    expect(count('createLinearGradient')).toBeLessThanOrEqual(1);
    mock.calls.length = 0;
    MODE_DRAWERS.analyzer(state({ gradients, rt }));
    expect(count('createLinearGradient')).toBe(0);
    expect(count('fill')).toBe(2); // all bars in one fill, all peak dots in another
  });

  it('fire analyzer creates exactly one gradient across frames', () => {
    const gradients = new GradientCache();
    const rt = new VisualizerRuntime();
    mock.calls.length = 0;
    for (let i = 0; i < 10; i++) MODE_DRAWERS.fire_analyzer(state({ gradients, rt, width: 1400 }));
    expect(count('createLinearGradient')).toBe(1);
  });

  it.each([72, 88, 110])('led matrix batches its dots (one fill per row at most) at %i px', (height) => {
    const rt = new VisualizerRuntime();
    const { rows } = ledGrid(1400, height);
    MODE_DRAWERS.led_matrix(state({ rt, width: 1400, height, bands: Array(32).fill(1) }));
    mock.calls.length = 0;
    MODE_DRAWERS.led_matrix(state({ rt, width: 1400, height, bands: Array(32).fill(1) }));
    expect(count('fill')).toBeGreaterThan(0);
    expect(count('fill')).toBeLessThanOrEqual(rows + 2);
    expect(count('drawImage')).toBe(1); // the unlit grid comes from a cached layer
  });

  it('led matrix builds its unlit grid layer once per size', () => {
    const rt = new VisualizerRuntime();
    const create = vi.spyOn(document, 'createElement');
    for (let i = 0; i < 10; i++) MODE_DRAWERS.led_matrix(state({ rt }));
    expect(create.mock.calls.filter(([tag]) => tag === 'canvas')).toHaveLength(1);
    create.mockRestore();
  });

  it('stereo split keeps the channels apart and the peak meter reads dBFS', () => {
    const rt = new VisualizerRuntime();
    const loudLeft = { left: Array(32).fill(0.9), right: Array(32).fill(0.1) };
    for (let i = 0; i < 30; i++) MODE_DRAWERS.stereo_split(state({ rt, ...loudLeft }));
    const n = columnsFor(320, 6, 16, 128);
    expect(rt.columns('split:l', n).levels[0]).toBeGreaterThan(rt.columns('split:r', n).levels[0]);

    const meterRt = new VisualizerRuntime();
    MODE_DRAWERS.peak_meter(state({ rt: meterRt, peakLevels: [1, 0.1] }));
    const meter = meterRt.columns('meter', 2);
    expect(meter.levels[0]).toBe(1);
    expect(meter.levels[1]).toBeCloseTo(meterFraction(-20), 6);
    expect(meter.peaks[1]).toBe(meter.levels[1]);
  });

  it('loudness meter settles on its readings and falls to nothing in silence', () => {
    const rt = new VisualizerRuntime();
    for (let i = 0; i < 60; i++) MODE_DRAWERS.loudness_meter(state({ rt, loudness: [-9, -18] }));
    const meter = rt.columns('loudness', 2);
    expect(meter.levels[0]).toBeCloseTo(loudnessFraction(-9), 2);
    expect(meter.levels[1]).toBeCloseTo(loudnessFraction(-18), 2);
    for (let i = 0; i < 300; i++) MODE_DRAWERS.loudness_meter(state({ rt, loudness: [-Infinity, -Infinity] }));
    expect(meter.levels[0]).toBeLessThan(0.001);
    expect([-Infinity, -36, 0, 3].map(loudnessFraction)).toEqual([0, 0, 1, 1]);
  });
});

describe('history and scrolling modes', () => {
  it('spectrogram creates its two buffers once per size and never reallocates them', () => {
    const rt = new VisualizerRuntime();
    const create = vi.spyOn(document, 'createElement');
    for (let i = 0; i < 10; i++) MODE_DRAWERS.spectrogram(state({ rt, dt: 0.1 }));
    expect(create.mock.calls.filter(([tag]) => tag === 'canvas')).toHaveLength(2);
    create.mockRestore();
  });

  it('spectrogram only blits while paused and shifts while playing', () => {
    const rt = new VisualizerRuntime();
    MODE_DRAWERS.spectrogram(state({ rt, dt: 0.1 }));
    mock.calls.length = 0;
    const paused = MODE_DRAWERS.spectrogram(state({ rt, dt: 0.1, isPlaying: false }));
    expect(paused).not.toBe(true);
    expect(count('drawImage')).toBe(1);
    mock.calls.length = 0;
    MODE_DRAWERS.spectrogram(state({ rt, dt: 0.1 }));
    expect(count('drawImage')).toBe(2); // the shift copy plus the blit
  });

  it('ridgeline restores the composite operation after occluding', () => {
    const rt = new VisualizerRuntime();
    for (let i = 0; i < 20; i++) rt.feedHistory(Array(32).fill(0.7), 32, 0.05);
    MODE_DRAWERS.ridgeline(state({ rt }));
    expect(isDefault(ctxState.globalCompositeOperation, 'source-over')).toBe(true);
    expect(isDefault(ctxState.globalAlpha, 1)).toBe(true);
  });

  it.each(['glow_line', 'ridgeline'] as const)('%s draws with an empty history', (mode) => {
    const rt = new VisualizerRuntime();
    expect(rt.history.length).toBe(0);
    mock.calls.length = 0;
    expect(() => MODE_DRAWERS[mode](state({ rt }))).not.toThrow();
    expect(count('stroke')).toBeGreaterThan(0);
  });
});

describe('scene modes', () => {
  const loud = (rt: VisualizerRuntime, i: number) =>
    state({ rt, bands: Array(32).fill(i % 6 < 3 ? 0.95 : 0.1), dt: 1 / 60 });

  it('sparks never exceed the pool and stay deterministic for a fixed seed', () => {
    const a = new VisualizerRuntime();
    const b = new VisualizerRuntime();
    for (let i = 0; i < 500; i++) {
      MODE_DRAWERS.particles(loud(a, i));
      MODE_DRAWERS.particles(loud(b, i));
    }
    expect(a.particles.alive).toBeGreaterThan(0);
    expect(a.particles.alive).toBeLessThanOrEqual(a.particles.capacity);
    expect(Array.from(a.particles.x)).toEqual(Array.from(b.particles.x));
    expect(Array.from(a.particles.life)).toEqual(Array.from(b.particles.life));
  });

  it('sparks keep animating while paused until the last one dies', () => {
    const rt = new VisualizerRuntime();
    for (let i = 0; i < 60; i++) MODE_DRAWERS.particles(loud(rt, i));
    expect(rt.particles.alive).toBeGreaterThan(0);
    const paused = { rt, isPlaying: false, bands: Array(32).fill(0), dt: 1 / 60 };
    expect(MODE_DRAWERS.particles(state(paused))).toBe(true);
    let frames = 0;
    while (MODE_DRAWERS.particles(state(paused)) === true && frames < 600) frames++;
    expect(frames).toBeLessThan(600);
    expect(rt.particles.alive).toBe(0);
  });

  it('sparks batch their dots into at most 12 fills plus the columns', () => {
    const rt = new VisualizerRuntime();
    for (let i = 0; i < 60; i++) MODE_DRAWERS.particles(loud(rt, i));
    mock.calls.length = 0;
    MODE_DRAWERS.particles(loud(rt, 60));
    expect(count('fill')).toBe(2); // columns and their hot edge
    SPILL_DRAWERS.particles?.({ ...loud(rt, 60), spillTop: 48, spillX: 16 });
    expect(count('fill')).toBeGreaterThan(1);
    expect(count('fill')).toBeLessThanOrEqual(13);
  });

  it('sparks fly above the frame and are still drawn in the spill room', () => {
    const rt = new VisualizerRuntime();
    let escaped = false;
    for (let i = 0; i < 120 && !escaped; i++) {
      MODE_DRAWERS.particles(loud(rt, i));
      for (let p = 0; p < rt.particles.capacity; p++) {
        if (rt.particles.life[p] > 0 && rt.particles.y[p] < -10 && rt.particles.y[p] > -30) escaped = true;
      }
    }
    expect(escaped).toBe(true);
    mock.calls.length = 0;
    SPILL_DRAWERS.particles?.(state({ rt, spillTop: 48, spillX: 16 }));
    expect(count('rect')).toBeGreaterThan(0);
  });

  it('spark edge alpha: full inside, dimmed outside, gone at the edge of the spill room', () => {
    expect(sparkEdgeAlpha(100, 40, 320, 88, 48, 16)).toBe(1);
    const justAbove = sparkEdgeAlpha(100, -1, 320, 88, 48, 16);
    expect(justAbove).toBeGreaterThan(0.7);
    expect(justAbove).toBeLessThan(1);
    expect(sparkEdgeAlpha(100, -24, 320, 88, 48, 16)).toBeCloseTo(0.4);
    expect(sparkEdgeAlpha(100, -48, 320, 88, 48, 16)).toBe(0);
    expect(sparkEdgeAlpha(100, -60, 320, 88, 48, 16)).toBe(0);
    expect(sparkEdgeAlpha(-8, 40, 320, 88, 48, 16)).toBeCloseTo(0.4);
    expect(sparkEdgeAlpha(330, 40, 320, 88, 48, 16)).toBeCloseTo(0.3);
    expect(sparkEdgeAlpha(100, 95, 320, 88, 48, 16)).toBe(0);
    // Without spill room nothing outside the frame shows
    expect(sparkEdgeAlpha(100, -1, 320, 88, 0, 0)).toBe(0);
  });

  it('synthwave builds its sky layer once per size and draws in a few batched calls', () => {
    const rt = new VisualizerRuntime();
    const gradients = new GradientCache();
    const create = vi.spyOn(document, 'createElement');
    for (let i = 0; i < 10; i++) MODE_DRAWERS.synthwave(state({ rt, gradients, width: 1400 }));
    expect(create.mock.calls.filter(([tag]) => tag === 'canvas')).toHaveLength(1);
    create.mockRestore();
    mock.calls.length = 0;
    MODE_DRAWERS.synthwave(state({ rt, gradients, width: 1400 }));
    expect(count('drawImage')).toBe(1);
    expect(count('fill')).toBe(2); // sun, mountains
    expect(count('stroke')).toBe(4); // mountain glow + outline, two grid families
    expect(count('createLinearGradient')).toBe(0);
  });
});

describe('2000s era modes', () => {
  const beats = (rt: VisualizerRuntime, i: number, gradients = new GradientCache()) =>
    state({ rt, gradients, bands: Array(32).fill(i % 8 < 2 ? 0.95 : 0.15), dt: 1 / 60, time: i / 60 });

  it('aqua glass reuses its cached gradients and batches bars, highlights, reflection and peaks', () => {
    const rt = new VisualizerRuntime();
    const gradients = new GradientCache();
    for (let i = 0; i < 10; i++) MODE_DRAWERS.aqua_bars(beats(rt, i, gradients));
    mock.calls.length = 0;
    MODE_DRAWERS.aqua_bars(beats(rt, 10, gradients));
    expect(count('createLinearGradient')).toBe(0);
    expect(count('fill')).toBe(4); // bodies, highlights, reflection, peaks
  });

  it('hyperdrive is deterministic for a fixed seed and keeps every star in front of the camera', () => {
    const a = new VisualizerRuntime();
    const b = new VisualizerRuntime();
    for (let i = 0; i < 300; i++) {
      MODE_DRAWERS.starfield(beats(a, i));
      MODE_DRAWERS.starfield(beats(b, i));
    }
    const sa = a.cached<StarfieldState | null>(STARFIELD_STATE_KEY, () => null);
    const sb = b.cached<StarfieldState | null>(STARFIELD_STATE_KEY, () => null);
    expect(sa).not.toBeNull();
    expect(Array.from(sa!.z)).toEqual(Array.from(sb!.z));
    expect(Array.from(sa!.x)).toEqual(Array.from(sb!.x));
    for (const z of sa!.z) {
      expect(z).toBeGreaterThan(0);
      expect(z).toBeLessThanOrEqual(1);
    }
  });

  it('hyperdrive batches its stars into at most 9 strokes', () => {
    const rt = new VisualizerRuntime();
    for (let i = 0; i < 30; i++) MODE_DRAWERS.starfield(beats(rt, i));
    mock.calls.length = 0;
    MODE_DRAWERS.starfield(beats(rt, 30));
    expect(count('stroke')).toBeGreaterThan(0);
    expect(count('stroke')).toBeLessThanOrEqual(9);
  });

  it('acid plasma allocates its pixel buffer once per size and blits it with one draw', () => {
    const rt = new VisualizerRuntime();
    mock.calls.length = 0;
    for (let i = 0; i < 5; i++) MODE_DRAWERS.plasma(beats(rt, i));
    expect(count('createImageData')).toBe(1);
    mock.calls.length = 0;
    MODE_DRAWERS.plasma(beats(rt, 5));
    expect(count('putImageData')).toBe(1);
    expect(count('drawImage')).toBe(1);
  });

  it('plasma field stays within its documented range', () => {
    for (let i = 0; i < 200; i++) {
      const v = plasmaField((i * 7) % 13 / 12, (i * 3) % 5 / 4, i * 0.37);
      expect(Math.abs(v)).toBeLessThanOrEqual(4);
    }
  });

  it('warp tunnel ping-pongs two buffers built once and draws feedback plus output per frame', () => {
    const rt = new VisualizerRuntime();
    const create = vi.spyOn(document, 'createElement');
    for (let i = 0; i < 10; i++) MODE_DRAWERS.feedback_warp(beats(rt, i));
    expect(create.mock.calls.filter(([tag]) => tag === 'canvas')).toHaveLength(2);
    create.mockRestore();
    mock.calls.length = 0;
    MODE_DRAWERS.feedback_warp(beats(rt, 10));
    expect(count('drawImage')).toBe(2);
    mock.calls.length = 0;
    MODE_DRAWERS.feedback_warp({ ...beats(rt, 11), isPlaying: false });
    expect(count('drawImage')).toBe(1); // paused: the last image is shown, not fed back
  });

  it('builds a packed RGB palette that hits its end stops', () => {
    const lut = buildRgbLut(['#000000', '#ff8000'], 3);
    expect(Array.from(lut)).toEqual([0, 0, 0, 128, 64, 0, 255, 128, 0]);
    expect(buildRgbLut(['#123456'], 2)).toEqual(new Uint8Array([0x12, 0x34, 0x56, 0x12, 0x34, 0x56]));
    expect(buildRgbLut([], 4).every((v) => v === 0)).toBe(true);
  });
});
