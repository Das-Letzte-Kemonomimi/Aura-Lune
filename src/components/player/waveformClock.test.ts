// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { WaveformClock } from './waveformClock';

/** Position events every ~50 ms with uneven arrival, as the backend sends them. */
const JITTER = [0, 12, -9, 5, 15, -12, 3, -6];

/** Plays from `from` ms for `ms`, drawing 60 frames a second; returns the shown positions by time. */
function play(clock: WaveformClock, { start = 0, ms = 2000, from = 0, speed = 1 }) {
  const shown: { now: number; position: number }[] = [];
  let event = 0;
  for (let now = start; now <= start + ms; now += 1000 / 60) {
    while (event * 50 + JITTER[event % JITTER.length] <= now - start) {
      const at = start + event * 50 + JITTER[event % JITTER.length];
      clock.sync(from + event * 50 * speed, at);
      event++;
    }
    shown.push({ now, position: clock.positionAt(now) });
  }
  return shown;
}

describe('WaveformClock', () => {
  it('moves evenly between uneven position events', () => {
    const settled = play(new WaveformClock(), { ms: 3000 }).filter(({ now }) => now > 1000);
    const steps = settled.slice(1).map((s, i) => s.position - settled[i].position);
    // 1000 / 60 = 16.7 ms of music per frame; without the clock it would be 0 or 50
    expect(Math.min(...steps)).toBeGreaterThan(14);
    expect(Math.max(...steps)).toBeLessThan(19.5);
  });

  it.each([0.5, 1, 1.5, 2])('stays with a track playing at %sx', (speed) => {
    const { now, position } = play(new WaveformClock(), { speed }).at(-1)!;
    expect(Math.abs(position - now * speed)).toBeLessThan(30);
  });

  it('follows a tempo change during playback', () => {
    const clock = new WaveformClock();
    play(clock, { ms: 2000 });
    const { position } = play(clock, { start: 2050, from: 2050, speed: 1.5 }).at(-1)!;
    expect(Math.abs(position - (2050 + 2000 * 1.5))).toBeLessThan(40);
  });

  it.each([60_000, 0])('jumps straight to a seek target (%s ms)', (target) => {
    const clock = new WaveformClock();
    play(clock, { from: 30_000 });
    clock.sync(target, 2050);
    expect(clock.positionAt(2050)).toBe(target);
  });

  it('never runs backwards while playing', () => {
    const positions = play(new WaveformClock(), {}).map((s) => s.position);
    expect(positions.every((p, i) => i === 0 || p >= positions[i - 1])).toBe(true);
  });

  it('waits when the events stop', () => {
    const clock = new WaveformClock();
    play(clock, { ms: 1000 });
    let position = 0;
    for (let now = 1016; now < 6000; now += 16) position = clock.positionAt(now);
    expect(position).toBeLessThan(1500);
  });

  it('stands still after a reset', () => {
    const clock = new WaveformClock();
    play(clock, { ms: 1000 });
    clock.reset(700);
    expect(clock.positionAt(1100)).toBe(700);
    expect(clock.positionAt(3000)).toBe(700);
  });
});
