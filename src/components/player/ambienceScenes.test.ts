import { describe, expect, it, vi } from 'vitest';
import { createAmbienceScene, type AmbienceStage } from './ambienceScenes';

function stageOf(width: number): AmbienceStage & { fillText: ReturnType<typeof vi.fn> } {
  const fillText = vi.fn();
  const ctx = { fillText, drawImage: vi.fn(), font: '', fillStyle: '' } as unknown as CanvasRenderingContext2D;
  return { ctx, width, height: 400, fillText };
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
