// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { emptyRecap } from '../../test/recapFixture';
import type { Recap } from '../../types/recap';
import { buildTrend, timeAxisMax } from './trendModel';

const secs = (date: string) => Date.parse(`${date}T00:00:00Z`) / 1000;

function recapOf(from: string, to: string, since: string, daily: Recap['rhythm']['daily']): Recap {
  const recap = emptyRecap();
  recap.from = secs(from);
  recap.to = secs(to);
  recap.totals.listening_since = secs(since);
  recap.rhythm.daily = daily;
  return recap;
}

describe('buildTrend', () => {
  it('has no bars without listening', () => {
    expect(buildTrend(emptyRecap(), 0).buckets).toEqual([]);
  });

  it('draws every day of a short range, silent days included', () => {
    const trend = buildTrend(recapOf('2024-03-01', '2024-03-05', '2023-01-01', [{ date: '2024-03-02', ms: 7 }]), 0);
    expect(trend.step).toBe('day');
    expect(trend.buckets.map((b) => [b.start, b.ms])).toEqual([
      ['2024-03-01', 0],
      ['2024-03-02', 7],
      ['2024-03-03', 0],
      ['2024-03-04', 0],
    ]);
  });

  it('starts at the first recorded play when that is inside the range', () => {
    const trend = buildTrend(recapOf('2024-03-01', '2024-03-31', '2024-03-28', [{ date: '2024-03-28', ms: 1 }]), 0);
    expect(trend.buckets.map((b) => b.start)).toEqual(['2024-03-28', '2024-03-29', '2024-03-30']);
  });

  it('groups a longer range into weeks from Monday, cut to the range', () => {
    // 2024-01-03 is a Wednesday, 2024-03-31 a Sunday.
    const daily = [
      { date: '2024-01-07', ms: 1 },
      { date: '2024-01-08', ms: 2 },
      { date: '2024-01-14', ms: 4 },
    ];
    const { step, buckets } = buildTrend(recapOf('2024-01-03', '2024-04-01', '2023-01-01', daily), 0);
    expect(step).toBe('week');
    expect(buckets[0]).toEqual({ start: '2024-01-03', end: '2024-01-07', ms: 1 });
    expect(buckets[1]).toEqual({ start: '2024-01-08', end: '2024-01-14', ms: 6 });
    expect(buckets[buckets.length - 1].end).toBe('2024-03-31');
  });

  it('groups years into calendar months and keeps the whole listening time', () => {
    const daily = [
      { date: '2022-12-31', ms: 1 },
      { date: '2023-01-01', ms: 2 },
      { date: '2024-02-29', ms: 4 },
    ];
    const { step, buckets } = buildTrend(recapOf('1970-01-01', '2024-03-02', '2022-12-31', daily), 0);
    expect(step).toBe('month');
    expect(buckets).toHaveLength(16);
    expect(buckets[0]).toEqual({ start: '2022-12-31', end: '2022-12-31', ms: 1 });
    expect(buckets[14]).toEqual({ start: '2024-02-01', end: '2024-02-29', ms: 4 });
    expect(buckets.reduce((sum, b) => sum + b.ms, 0)).toBe(7);
  });

  it('uses the local day at the edges of the range', () => {
    const recap = recapOf('2024-03-01', '2024-03-03', '2023-01-01', [{ date: '2024-03-01', ms: 1 }]);
    recap.from -= 7200;
    recap.to -= 7200;
    expect(buildTrend(recap, 120).buckets.map((b) => b.start)).toEqual(['2024-03-01', '2024-03-02']);
  });
});

describe('timeAxisMax', () => {
  const HOUR = 3_600_000;
  it('rounds up to a time whose half is easy to read', () => {
    expect(timeAxisMax(0)).toBe(HOUR / 6);
    expect(timeAxisMax(1.2 * HOUR)).toBe(2 * HOUR);
    expect(timeAxisMax(2 * HOUR)).toBe(2 * HOUR);
    expect(timeAxisMax(25 * HOUR)).toBe(40 * HOUR);
  });
});
