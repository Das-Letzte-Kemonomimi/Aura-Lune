// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { ONSET_REFRACTORY_SEC, OnsetDetector } from './onsetDetector';

const frame = (v: number) => Array(32).fill(v);
const dt = 1 / 60;

describe('OnsetDetector', () => {
  it('stays at 0 in silence and on a steady level', () => {
    const d = new OnsetDetector();
    for (let i = 0; i < 60; i++) expect(d.update(frame(0), 32, dt)).toBe(0);
    const steady = new OnsetDetector();
    steady.update(frame(0.5), 32, dt);
    for (let i = 0; i < 60; i++) expect(steady.update(frame(0.5), 32, dt)).toBe(0);
  });

  it('fires on a step, then waits out the refractory period', () => {
    const d = new OnsetDetector();
    for (let i = 0; i < 30; i++) d.update(frame(0.05), 32, dt);
    const burst = d.update(frame(0.9), 32, dt);
    expect(burst).toBeGreaterThan(0);
    expect(burst).toBeLessThanOrEqual(1);
    // Another jump inside the refractory window is ignored
    d.update(frame(0.05), 32, dt);
    expect(d.update(frame(0.9), 32, dt)).toBe(0);

    // After the window a new step fires again
    for (let t = 0; t < ONSET_REFRACTORY_SEC + 0.3; t += dt) d.update(frame(0.05), 32, dt);
    expect(d.update(frame(0.9), 32, dt)).toBeGreaterThan(0);
  });

  it('fires on a rise that takes three frames', () => {
    const d = new OnsetDetector();
    for (let i = 0; i < 30; i++) d.update(frame(0.2), 32, dt);
    const bursts = [0.25, 0.3, 0.35].map((v) => d.update(frame(v), 32, dt));
    expect(Math.max(...bursts)).toBeGreaterThan(0);
  });

  it('starts over after reset', () => {
    const d = new OnsetDetector();
    d.update(frame(0), 32, dt);
    d.reset();
    expect(d.update(frame(1), 32, dt)).toBe(0);
  });
});
