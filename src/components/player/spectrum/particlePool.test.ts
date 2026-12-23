// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { ParticlePool } from './particlePool';

describe('ParticlePool', () => {
  it('replaces the oldest spark once full', () => {
    const pool = new ParticlePool(3);
    for (let i = 0; i < 4; i++) pool.spawn(i, 0, 0, 0, 1, 0);
    expect(Array.from(pool.x)).toEqual([3, 1, 2]);
    expect(pool.alive).toBe(3);
  });

  it('applies gravity and kills sparks that expire or fall below the floor', () => {
    const pool = new ParticlePool(2);
    pool.spawn(0, 0, 0, 0, 0.5, 0);
    pool.spawn(0, 95, 0, 0, 5, 1);
    expect(pool.step(0.1, 1000, 0, 100)).toBe(1); // the second one falls past y = 100
    expect(pool.vy[0]).toBeCloseTo(100);
    for (let i = 0; i < 5; i++) pool.step(0.1, 0, 0, 1e9);
    expect(pool.alive).toBe(0);
  });

  it('clear frees every slot', () => {
    const pool = new ParticlePool(4);
    pool.spawn(1, 1, 0, 0, 1, 2);
    pool.clear();
    expect(pool.alive).toBe(0);
  });
});
