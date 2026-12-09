import { describe, it, expect } from 'vitest';
import {
  ARM_REST,
  PIVOT,
  SLEEVE,
  SLEEVE_RIGHT,
  STAGE_W,
  armAngleForRadius,
  formatForRpm,
  platterDegPerSec,
  recordGeometry,
  rpmReadout,
  stageBox,
  stylusPoint,
  tonearmAngle,
  type VinylFormat,
} from './vinylModel';

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const FORMATS: VinylFormat[] = ['lp', 'single'];

describe('recordGeometry', () => {
  it.each(FORMATS)('%s: slides out of the sleeve to the right and stays on the stage', (format) => {
    const geo = recordGeometry(format);
    const radius = geo.diameter / 2;
    expect(geo.centerOut.x).toBeGreaterThan(geo.centerIn.x);
    expect(geo.centerIn.y).toBe(geo.centerOut.y);
    // Paused: only a sliver peeks out of the sleeve.
    expect(geo.centerIn.x + radius).toBeGreaterThan(SLEEVE.x + SLEEVE.size);
    expect(geo.centerIn.x + radius - (SLEEVE.x + SLEEVE.size)).toBeLessThan(radius * 0.25);
    // Playing: the right edge stays inside the stage.
    expect(geo.centerOut.x + radius).toBeLessThan(STAGE_W);
  });

  it.each(FORMATS)('%s: while playing, the whole label shows beside the sleeve', (format) => {
    const geo = recordGeometry(format);
    const labelLeft = geo.centerOut.x - (geo.diameter * geo.labelRatio) / 2;
    expect(labelLeft).toBeGreaterThan(SLEEVE_RIGHT);
  });

  it.each(FORMATS)('%s: the tonearm pivot stays clear of the record', (format) => {
    const geo = recordGeometry(format);
    expect(distance(PIVOT, geo.centerOut)).toBeGreaterThan(geo.diameter / 2 + 8);
  });

  it('makes the 7″ single smaller than the LP, with a larger label and spindle hole', () => {
    const lp = recordGeometry('lp');
    const single = recordGeometry('single');
    expect(single.diameter).toBeLessThan(lp.diameter * 0.7);
    expect(single.labelRatio).toBeGreaterThan(lp.labelRatio);
    expect(single.holeRatio).toBeGreaterThan(lp.holeRatio * 3);
  });

  it('maps 45 RPM to a single and 33⅓ to an LP', () => {
    expect(formatForRpm(45)).toBe('single');
    expect(formatForRpm(33)).toBe('lp');
  });
});

describe('tonearm', () => {
  it.each(FORMATS)('%s: the parked arm rests off the record', (format) => {
    const geo = recordGeometry(format);
    expect(tonearmAngle({ playing: false, progress: 0.5, format })).toBe(0);
    expect(distance(stylusPoint(0), geo.centerOut)).toBeGreaterThan(geo.diameter / 2);
    expect(stylusPoint(0)).toEqual(ARM_REST);
  });

  it.each(FORMATS)('%s: lands on the lead-in groove and ends on the run-out groove', (format) => {
    const geo = recordGeometry(format);
    const radius = geo.diameter / 2;
    const start = tonearmAngle({ playing: true, progress: 0, format });
    const end = tonearmAngle({ playing: true, progress: 1, format });
    expect(distance(stylusPoint(start), geo.centerOut)).toBeCloseTo(radius * geo.leadInRatio, 5);
    expect(distance(stylusPoint(end), geo.centerOut)).toBeCloseTo(radius * geo.runOutRatio, 5);
    // Swings clockwise (onto the record) and further in as the side plays.
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(end).toBeLessThan(60);
  });

  it('moves steadily with progress and clamps out-of-range values', () => {
    const at = (progress: number) => tonearmAngle({ playing: true, progress, format: 'lp' });
    expect(at(0.25)).toBeGreaterThan(at(0));
    expect(at(0.75)).toBeGreaterThan(at(0.25));
    expect(at(-1)).toBe(at(0));
    expect(at(7)).toBe(at(1));
    expect(at(Number.NaN)).toBe(at(0));
  });

  it('returns 0 for a groove the arm cannot reach', () => {
    expect(armAngleForRadius(500, recordGeometry('lp').centerOut)).toBe(0);
  });
});

describe('speed readout', () => {
  it('turns at the real platter speeds', () => {
    expect(platterDegPerSec(33)).toBe(200);
    expect(platterDegPerSec(45)).toBe(270);
  });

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
    expect(stageBox(80, 50, 16, 10)).toEqual({ left: '50.000%', top: '50.000%', width: '10.000%', height: '10.000%' });
  });
});
