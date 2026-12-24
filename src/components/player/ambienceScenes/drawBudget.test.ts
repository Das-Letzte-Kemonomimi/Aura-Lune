import { describe, expect, it } from 'vitest';
import { createDrawBudget, MIN_DENSITY_FACTOR } from './drawBudget';

const FRAME = 1 / 30;

function draw(budget: ReturnType<typeof createDrawBudget>, ms: number, seconds: number): number {
  let factor = 1;
  for (let i = 0; i < seconds * 30; i += 1) factor = budget(ms, FRAME);
  return factor;
}

describe('createDrawBudget', () => {
  it('leaves a fast scene alone', () => {
    expect(draw(createDrawBudget(), 3, 60)).toBe(1);
  });

  it('ignores a single slow frame and a short stall', () => {
    const budget = createDrawBudget();
    draw(budget, 2, 5);
    budget(80, FRAME);
    expect(draw(budget, 2, 5)).toBe(1);
    draw(budget, 12, 1);
    expect(draw(budget, 2, 5)).toBe(1);
  });

  it('takes away particles step by step while drawing stays slow', () => {
    const budget = createDrawBudget();
    expect(draw(budget, 12, 3)).toBeCloseTo(0.7);
    expect(draw(budget, 12, 2)).toBeCloseTo(0.49);
    expect(draw(budget, 12, 30)).toBe(MIN_DENSITY_FACTOR);
  });

  it('does not bring them back', () => {
    const budget = createDrawBudget();
    draw(budget, 12, 3);
    expect(draw(budget, 1, 60)).toBeCloseTo(0.7);
  });
});
