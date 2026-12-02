// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { ATTACK_TAU, PEAK_HOLD_SEC, RELEASE_PER_SEC, attackRelease, updateGravityPeaks } from './peakBallistics';

describe('updateGravityPeaks', () => {
  const setup = () => ({
    peaks: new Float32Array(1),
    vel: new Float32Array(1),
    hold: new Float32Array(1),
  });

  it('jumps to the level, holds, then falls faster and faster', () => {
    const { peaks, vel, hold } = setup();
    updateGravityPeaks([0.9], peaks, vel, hold, 1, 1 / 60);
    expect(peaks[0]).toBeCloseTo(0.9, 6);

    // Still held just before the hold ends
    const dt = 0.05;
    for (let t = 0; t < PEAK_HOLD_SEC - dt; t += dt) updateGravityPeaks([0], peaks, vel, hold, 1, dt);
    expect(peaks[0]).toBeCloseTo(0.9, 6);

    const drops: number[] = [];
    let prev = peaks[0];
    for (let i = 0; i < 6; i++) {
      updateGravityPeaks([0], peaks, vel, hold, 1, dt);
      drops.push(prev - peaks[0]);
      prev = peaks[0];
    }
    for (let i = 2; i < drops.length; i++) expect(drops[i]).toBeGreaterThan(drops[i - 1]);
  });

  it('never sinks below the level and settles', () => {
    const { peaks, vel, hold } = setup();
    updateGravityPeaks([0.8], peaks, vel, hold, 1, 0.01);
    let moving = true;
    for (let i = 0; i < 400; i++) {
      moving = updateGravityPeaks([0.3], peaks, vel, hold, 1, 0.02);
      expect(peaks[0]).toBeGreaterThanOrEqual(0.3);
    }
    expect(peaks[0]).toBeCloseTo(0.3, 6);
    expect(moving).toBe(true);
    for (let i = 0; i < 400; i++) moving = updateGravityPeaks([0], peaks, vel, hold, 1, 0.02);
    expect(moving).toBe(false);
  });
});

describe('attackRelease', () => {
  it('rises almost instantly and falls linearly', () => {
    const up = attackRelease(0, 1, ATTACK_TAU * 3);
    expect(up).toBeGreaterThan(0.9);
    expect(attackRelease(1, 0, 0.1)).toBeCloseTo(1 - RELEASE_PER_SEC * 0.1, 6);
    expect(attackRelease(0.1, 0, 1)).toBe(0);
  });
});
