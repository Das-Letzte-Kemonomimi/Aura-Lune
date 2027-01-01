// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  ARM_LENGTH,
  DISH_RIM,
  GROOVES,
  PIVOT,
  RECORD,
  armAngleForRadius,
  rpmReadout,
  stageBox,
  tonearmAngle,
} from './vinylModel';

/** Where the stylus tip is for an arm rotated by `angleDeg`. */
const stylusPoint = (angleDeg: number) => {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: PIVOT.x - ARM_LENGTH * Math.sin(rad), y: PIVOT.y + ARM_LENGTH * Math.cos(rad) };
};
const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('tonearm', () => {
  it('parks off the record when paused', () => {
    expect(tonearmAngle({ playing: false, rpm: 33, progress: 0.5 })).toBe(0);
    expect(distance(stylusPoint(0), RECORD.center)).toBeGreaterThan(RECORD.diameter / 2 + DISH_RIM);
  });

  it.each([33, 45] as const)('lands on the lead-in groove and ends on the run-out groove at %i RPM', (rpm) => {
    const radius = RECORD.diameter / 2;
    const start = tonearmAngle({ playing: true, rpm, progress: 0 });
    const end = tonearmAngle({ playing: true, rpm, progress: 1 });
    expect(distance(stylusPoint(start), RECORD.center)).toBeCloseTo(radius * GROOVES[rpm].leadInRatio, 5);
    expect(distance(stylusPoint(end), RECORD.center)).toBeCloseTo(radius * GROOVES[rpm].runOutRatio, 5);
    // Swings clockwise (onto the record) and further in as the side plays.
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(end).toBeLessThan(60);
  });

  it('rides closer to the label at 45 RPM than at 33⅓', () => {
    for (const progress of [0, 0.5, 1]) {
      const at = (rpm: 33 | 45) => distance(stylusPoint(tonearmAngle({ playing: true, rpm, progress })), RECORD.center);
      expect(at(45)).toBeLessThan(at(33));
    }
  });

  it('moves steadily with progress and clamps out-of-range values', () => {
    const at = (progress: number) => tonearmAngle({ playing: true, rpm: 33, progress });
    expect(at(0.25)).toBeGreaterThan(at(0));
    expect(at(0.75)).toBeGreaterThan(at(0.25));
    expect(at(-1)).toBe(at(0));
    expect(at(7)).toBe(at(1));
    expect(at(Number.NaN)).toBe(at(0));
  });

  it('returns 0 for a groove the arm cannot reach', () => {
    expect(armAngleForRadius(500)).toBe(0);
  });
});

describe('speed readout', () => {

  it('shows the effective speed while playing and the nominal one when paused', () => {
    expect(rpmReadout(33, 1, true)).toBe('33.3 RPM');
    expect(rpmReadout(33, 1.5, true)).toBe('50.0 RPM');
    expect(rpmReadout(45, 1, true)).toBe('45.0 RPM');
    expect(rpmReadout(33, 1.5, false)).toBe('33⅓ RPM');
    expect(rpmReadout(45, 0.8, false)).toBe('45 RPM');
  });
});

describe('stageBox', () => {
  it('converts stage units to percentages of the stage', () => {
    expect(stageBox(50, 25, 10, 20)).toEqual({ left: '50.000%', top: '25.000%', width: '10.000%', height: '20.000%' });
  });
});
