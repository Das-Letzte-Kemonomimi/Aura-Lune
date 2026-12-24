import { describe, expect, it, vi } from 'vitest';
import { mulberry32 } from '../../utils/seededRandom';
import { createAmbienceScene, type AmbienceStage } from './ambienceScenes';

function stageOf(width: number): AmbienceStage & { fillText: ReturnType<typeof vi.fn> } {
  const fillText = vi.fn();
  const ctx = { fillText, drawImage: vi.fn(), font: '', fillStyle: '' } as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    width,
    height: 400,
    resolution: 1,
    density: 1,
    rng: mulberry32(1),
    pulse: { energy: 0, beat: 0 },
    fillText,
  };
}

describe('matrix rain', () => {
  it('fills a window that got wider', () => {
    const stage = stageOf(160);
    const scene = createAmbienceScene('matrix_rain', stage);
    // Long enough for every column to have fallen into view.
    for (let i = 0; i < 80; i++) scene(1);
    const columns = () => new Set(stage.fillText.mock.calls.map(([, x]) => x)).size;
    expect(columns()).toBe(10);

    stage.width = 320;
    for (let i = 0; i < 80; i++) scene(1);
    expect(columns()).toBe(20);
  });
});

describe('snow', () => {
  it('shows fewer flakes at a lower density and brings back the same ones', () => {
    const arc = vi.fn();
    const ctx = { arc, beginPath: vi.fn(), fill: vi.fn(), fillStyle: '' } as unknown as CanvasRenderingContext2D;
    const stage: AmbienceStage = { ...stageOf(400), ctx };
    const scene = createAmbienceScene('snow', stage);
    const draw = () => {
      arc.mockClear();
      scene(0);
      return arc.mock.calls.map(([x, y]) => [x, y]);
    };
    const all = draw();
    stage.density = 0.5;
    expect(draw()).toEqual(all.slice(0, all.length / 2));
    stage.density = 1;
    expect(draw()).toEqual(all);
  });
});
