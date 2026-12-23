// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SmoothClock } from './smoothClock';

/** A clock that got an event every 50 ms up to `until`, played at `pace`. */
function playing(until: number, pace = 1): SmoothClock {
  const clock = new SmoothClock();
  for (let at = 0; at <= until; at += 50) clock.update(10_000 + at * pace, at);
  return clock;
}

describe('SmoothClock', () => {
  it('moves on between events at the pace of the song', () => {
    expect(playing(500).positionAt(525)).toBeCloseTo(10_525);
    expect(playing(500, 1.5).positionAt(520)).toBeCloseTo(10_780);
  });

  it('stops a moment after the events do', () => {
    const clock = playing(500);
    expect(clock.isStalled(600)).toBe(false);
    expect(clock.isStalled(900)).toBe(true);
    expect(clock.positionAt(5_000)).toBeCloseTo(10_620);
  });

  it('never runs backwards for a late event, but follows a seek at once', () => {
    const clock = playing(500);
    const before = clock.positionAt(590);
    clock.update(10_550, 591);
    expect(clock.positionAt(592)).toBeGreaterThanOrEqual(before);
    clock.update(2_000, 640);
    expect(clock.positionAt(640)).toBe(2_000);
  });

  it('does not count a pause as slow playback', () => {
    const clock = playing(500);
    clock.update(10_500, 5_000);
    clock.update(10_550, 5_050);
    expect(clock.positionAt(5_070)).toBeCloseTo(10_570);
  });
});
