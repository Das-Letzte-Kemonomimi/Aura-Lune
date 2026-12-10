import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRACTICE_SETTINGS,
  dueClicks,
  parsePracticeSettings,
  passesToTarget,
  planCountIn,
  syntheticBeats,
  tempoPercentForPass,
  type ClickWindow,
} from './practiceMode';

const ramp = { startPercent: 70, targetPercent: 100, stepPercent: 5 };

describe('tempoPercentForPass', () => {
  it('starts at the start tempo and adds one step per completed pass', () => {
    expect([1, 2, 3].map((pass) => tempoPercentForPass(ramp, pass))).toEqual([70, 75, 80]);
  });

  it('stops at the target without overshooting', () => {
    const uneven = { startPercent: 90, targetPercent: 100, stepPercent: 8 };
    expect([1, 2, 3, 4].map((pass) => tempoPercentForPass(uneven, pass))).toEqual([90, 98, 100, 100]);
  });

  it('ramps down when the target is below the start', () => {
    const down = { startPercent: 100, targetPercent: 88, stepPercent: 5 };
    expect([1, 2, 3, 4].map((pass) => tempoPercentForPass(down, pass))).toEqual([100, 95, 90, 88]);
  });

  it('holds one tempo when start and target are equal', () => {
    expect(tempoPercentForPass({ startPercent: 80, targetPercent: 80, stepPercent: 5 }, 9)).toBe(80);
  });
});

describe('passesToTarget', () => {
  it('names the first pass at the target tempo', () => {
    expect(passesToTarget(ramp)).toBe(7);
    expect(tempoPercentForPass(ramp, 7)).toBe(100);
    expect(tempoPercentForPass(ramp, 6)).toBe(95);
  });

  it('is one pass when there is nothing to ramp', () => {
    expect(passesToTarget({ startPercent: 100, targetPercent: 100, stepPercent: 5 })).toBe(1);
  });
});

describe('parsePracticeSettings', () => {
  it('keeps valid values and clamps the rest', () => {
    expect(
      parsePracticeSettings(
        JSON.stringify({ startPercent: 5, targetPercent: 999, stepPercent: 0, countInBars: 7, metronome: false }),
      ),
    ).toEqual({ ...DEFAULT_PRACTICE_SETTINGS, startPercent: 25, targetPercent: 200, stepPercent: 1, metronome: false });
  });

  it('rejects a value that is not an object', () => {
    expect(parsePracticeSettings('3')).toBeUndefined();
    expect(parsePracticeSettings('null')).toBeUndefined();
  });
});

describe('syntheticBeats', () => {
  it('spaces beats by the tempo from the anchor, with a downbeat every four', () => {
    const beats = syntheticBeats(120, 1_000, 3_600);
    expect(beats.map((b) => b.time_ms)).toEqual([1_000, 1_500, 2_000, 2_500, 3_000, 3_500]);
    expect(beats.map((b) => b.is_downbeat)).toEqual([true, false, false, false, true, false]);
  });

  it('is empty without a tempo or a range', () => {
    expect(syntheticBeats(0, 0, 1_000)).toEqual([]);
    expect(syntheticBeats(120, 1_000, 1_000)).toEqual([]);
  });
});

describe('dueClicks', () => {
  const beats = syntheticBeats(120, 0, 10_000);
  const window: ClickWindow = {
    positionMs: 1_900,
    speed: 1,
    lookaheadMs: 200,
    loopStartMs: 1_000,
    loopEndMs: 4_000,
    scheduledUntilMs: null,
  };

  it('schedules the beats inside the lookahead window', () => {
    expect(dueClicks(beats, window)).toEqual([{ beatMs: 2_000, delayMs: 100, accent: true }]);
  });

  it('turns source time into real time at a slower speed', () => {
    // 200 real ms cover only 100 source ms at half speed; the beat is 200 real ms away.
    expect(dueClicks(beats, { ...window, speed: 0.5 })).toEqual([]);
    expect(dueClicks(beats, { ...window, speed: 0.5, lookaheadMs: 250 })).toEqual([
      { beatMs: 2_000, delayMs: 200, accent: true },
    ]);
  });

  it('never schedules a beat twice', () => {
    expect(dueClicks(beats, { ...window, scheduledUntilMs: 2_000 })).toEqual([]);
  });

  it('plays a beat the playhead has only just passed, at once', () => {
    expect(dueClicks(beats, { ...window, positionMs: 2_030 })).toEqual([{ beatMs: 2_000, delayMs: 0, accent: true }]);
  });

  it('stays inside the loop', () => {
    expect(dueClicks(beats, { ...window, positionMs: 3_900 })).toEqual([]);
    expect(dueClicks(beats, { ...window, positionMs: 900, loopStartMs: 1_200 })).toEqual([]);
  });
});

describe('planCountIn', () => {
  const beats = syntheticBeats(120, 0, 10_000);

  it('counts one bar at the playing speed', () => {
    const plan = planCountIn(beats, 120, 0.5, 1, 2_000);
    expect(plan.clicks.map((c) => c.delayMs)).toEqual([0, 1_000, 2_000, 3_000]);
    expect(plan.clicks.map((c) => c.accent)).toEqual([true, false, false, false]);
    expect(plan.resumeAfterMs).toBe(4_000);
  });

  it('starts early when point A lies between two beats', () => {
    // The next beat is 200 ms after A, so playback starts 200 ms before the next count.
    expect(planCountIn(beats, 120, 1, 1, 1_800).resumeAfterMs).toBe(1_800);
  });

  it('is empty without a tempo or with the count-in off', () => {
    expect(planCountIn(beats, 0, 1, 1, 0)).toEqual({ clicks: [], resumeAfterMs: 0 });
    expect(planCountIn(beats, 120, 1, 0, 0)).toEqual({ clicks: [], resumeAfterMs: 0 });
  });
});
