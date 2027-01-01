import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installCanvasMock, type CanvasMock } from '../../test/canvasMock';
import { mulberry32 } from '../../utils/seededRandom';
import { AMBIENCE_MODES, type AmbienceMode } from './ambienceModes';
import { createAmbienceScene } from './ambienceScenes';
import { STILL_PULSE } from './ambienceScenes/pulse';
import type { AmbienceStage } from './ambienceScenes/stage';

let canvas: CanvasMock;

beforeEach(() => {
  canvas = installCanvasMock();
});
afterEach(() => {
  canvas.restore();
});

/** A stage that records its `drawImage` calls. Its own context, so that baking sprites is not counted. */
function stageOf(width: number, height = 400) {
  const drawImage = vi.fn();
  const ctx = {
    drawImage,
    setTransform: vi.fn(),
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
  };
  const stage: AmbienceStage = {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    width,
    height,
    resolution: 1,
    density: 1,
    rng: mulberry32(7),
    pulse: STILL_PULSE,
  };
  const drawn = (scene: (k: number) => void, k: number) => {
    drawImage.mockClear();
    scene(k);
    return drawImage.mock.calls.length;
  };
  return { ctx, drawImage, stage, drawn };
}

const EFFECTS = AMBIENCE_MODES.filter((mode): mode is Exclude<AmbienceMode, 'off'> => mode !== 'off');

describe.each(EFFECTS)('%s', (mode) => {
  it('shows something from the first frame on, also after a resize and without time passing', () => {
    const { stage, drawn } = stageOf(960, 540);
    const scene = createAmbienceScene(mode, stage);
    expect(drawn(scene, 0)).toBeGreaterThan(0);
    for (let i = 0; i < 240; i += 1) scene(1);
    expect(drawn(scene, 1)).toBeGreaterThan(0);

    stage.width = 440;
    stage.height = 280;
    expect(drawn(scene, 0)).toBeGreaterThan(0);
  });

  it('bakes its artwork once and leaves the canvas as it found it', () => {
    const { ctx, stage } = stageOf(960, 540);
    const scene = createAmbienceScene(mode, stage);
    scene(0);
    canvas.calls.length = 0;
    for (let i = 0; i < 600; i += 1) scene(2);
    // Copying artwork is what a scene does all the time, also on a canvas of its own (aurora).
    const copying = ['drawImage', 'clearRect'];
    expect(canvas.calls.filter((call) => !copying.includes(call))).toEqual([]);
    expect(ctx.globalAlpha).toBe(1);
    expect(ctx.globalCompositeOperation).toBe('source-over');
    if (ctx.setTransform.mock.calls.length > 0) expect(ctx.setTransform).toHaveBeenLastCalledWith(1, 0, 0, 1, 0, 0);
  });

  it('bakes sharper artwork for a sharper canvas', () => {
    const { stage } = stageOf(960, 540);
    const scene = createAmbienceScene(mode, stage);
    canvas.calls.length = 0;
    stage.resolution = 2;
    scene(0);
    expect(canvas.calls.length).toBeGreaterThan(0);
  });
});

describe('on a beat', () => {
  const BEAT = { energy: 1, beat: 1, isHit: true };

  it.each(EFFECTS)('%s only uses opacities a canvas accepts', (mode) => {
    const { ctx, stage, drawImage, drawn } = stageOf(960, 540);
    let isValid = true;
    drawImage.mockImplementation(() => {
      if (ctx.globalAlpha < 0 || ctx.globalAlpha > 1) isValid = false;
    });
    const scene = createAmbienceScene(mode, stage);
    stage.pulse = BEAT;
    for (let i = 0; i < 120; i += 1) drawn(scene, 2.7);
    expect(isValid).toBe(true);
  });

  it.each(['fireflies', 'embers', 'lanterns', 'bokeh', 'neon_rain', 'matrix_rain', 'meteor_shower', 'aurora'] as const)('%s glows brighter', (mode) => {
    const lightOf = (pulse: AmbienceStage['pulse']) => {
      const { ctx, stage, drawImage } = stageOf(960, 540);
      let light = 0;
      drawImage.mockImplementation(() => (light += ctx.globalAlpha));
      stage.pulse = pulse;
      createAmbienceScene(mode, stage)(0);
      return light;
    };
    expect(lightOf({ ...BEAT, isHit: false })).toBeGreaterThan(lightOf(STILL_PULSE));
  });

  it('fireworks stay within three bursts of sparks', () => {
    const { stage, drawn } = stageOf(960, 540);
    const scene = createAmbienceScene('fireworks', stage);
    let most = 0;
    for (let i = 0; i < 3000; i += 1) {
      stage.pulse = i % 12 === 0 ? BEAT : STILL_PULSE;
      most = Math.max(most, drawn(scene, 2.7));
    }
    expect(most).toBeLessThanOrEqual(261);
  });
});

it.each(['sakura', 'momiji', 'snow', 'embers'] as const)('%s draws less when the density drops', (mode) => {
  const { stage, drawn } = stageOf(960, 540);
  const scene = createAmbienceScene(mode, stage);
  const full = drawn(scene, 0);
  expect(full).toBeLessThanOrEqual(91);
  stage.density = 0.5;
  expect(drawn(scene, 0)).toBeLessThan(full * 0.6);
  stage.density = 1;
  expect(drawn(scene, 0)).toBe(full);
});

describe('fireworks', () => {
  it('stays within three bursts of sparks', () => {
    const { stage, drawn } = stageOf(960, 540);
    const scene = createAmbienceScene('fireworks', stage);
    let most = 0;
    for (let i = 0; i < 3000; i += 1) most = Math.max(most, drawn(scene, 2));
    // 3 × 86 sparks, 3 flashes.
    expect(most).toBeLessThanOrEqual(261);
    expect(most).toBeGreaterThan(86);
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('shows a burst in the still picture for reduced motion (seed %i)', (seed) => {
    const { stage, drawn } = stageOf(960, 540);
    stage.rng = mulberry32(seed);
    const scene = createAmbienceScene('fireworks', stage);
    for (let i = 0; i < 239; i += 1) scene(1);
    expect(drawn(scene, 1)).toBeGreaterThan(30);
  });
});

describe('matrix rain', () => {
  const columns = (drawImage: ReturnType<typeof vi.fn>, scene: (k: number) => void) => {
    drawImage.mockClear();
    for (let i = 0; i < 200; i += 1) scene(1);
    return new Set(drawImage.mock.calls.map((call) => call[5])).size;
  };

  it('fills a window that got wider', () => {
    const { stage, drawImage } = stageOf(160);
    const scene = createAmbienceScene('matrix_rain', stage);
    const narrow = columns(drawImage, scene);
    expect(narrow).toBeGreaterThan(8);
    stage.width = 320;
    expect(columns(drawImage, scene)).toBeGreaterThan(narrow * 1.7);
  });

  it('leaves columns out when drawing is slow', () => {
    const { stage, drawImage } = stageOf(960, 540);
    const scene = createAmbienceScene('matrix_rain', stage);
    const all = columns(drawImage, scene);
    stage.density = 0.4;
    expect(columns(drawImage, scene)).toBeLessThan(all * 0.5);
  });
});
