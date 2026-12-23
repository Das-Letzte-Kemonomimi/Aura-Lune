/** The "listening over time" bars of the Overview: which period each bar covers and how much was played in it. */
import type { Recap } from '../../types/recap';
import { localDateString } from './statsFormat';

export type TrendStep = 'day' | 'week' | 'month';

export interface TrendBucket {
  /** First and last day of the bar (`YYYY-MM-DD`), cut to the range. */
  start: string;
  end: string;
  ms: number;
}

export interface Trend {
  step: TrendStep;
  buckets: TrendBucket[];
}

const DAY_MS = 86_400_000;
/** Beyond this many days daily bars are too thin to point at. */
const MAX_DAILY = 62;
/** Beyond this many days (about a year) weekly bars are. */
const MAX_WEEKLY = 371;

const toDay = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const toDate = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** First day of the bar a day belongs to; weeks start on Monday. */
function bucketStart(day: number, step: TrendStep): number {
  if (step === 'day') return day;
  // Day 0 (1970-01-01) was a Thursday.
  if (step === 'week') return day - ((day + 3) % 7);
  return toDay(`${toDate(day).slice(0, 7)}-01`);
}

function nextBucket(start: number, step: TrendStep): number {
  if (step === 'day') return start + 1;
  if (step === 'week') return start + 7;
  const [year, month] = toDate(start).split('-').map(Number);
  return Date.UTC(year, month, 1) / DAY_MS;
}

/**
 * Bars from the start of the range to its end, silent ones included. The axis starts at the first
 * recorded play when that is later: an empty stretch before it would read as "nothing played".
 */
export function buildTrend(recap: Recap, utcOffsetMin: number): Trend {
  const { listening_since: since } = recap.totals;
  if (since === null || recap.to <= recap.from || recap.rhythm.daily.length === 0) return { step: 'day', buckets: [] };

  const listened = new Map(recap.rhythm.daily.map((d) => [toDay(d.date), d.ms]));
  // A play recorded in another time zone may sit on the day next to the range's edge.
  const first = Math.min(toDay(localDateString(Math.max(recap.from, since), utcOffsetMin)), ...listened.keys());
  const last = Math.max(toDay(localDateString(recap.to - 1, utcOffsetMin)), ...listened.keys());
  const days = last - first + 1;
  const step: TrendStep = days <= MAX_DAILY ? 'day' : days <= MAX_WEEKLY ? 'week' : 'month';

  const buckets: TrendBucket[] = [];
  for (let start = bucketStart(first, step); start <= last; start = nextBucket(start, step)) {
    const from = Math.max(start, first);
    const to = Math.min(nextBucket(start, step) - 1, last);
    let ms = 0;
    for (let day = from; day <= to; day++) ms += listened.get(day) ?? 0;
    buckets.push({ start: toDate(from), end: toDate(to), ms });
  }
  return { step, buckets };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NICE_STEPS = [10 * MINUTE, 30 * MINUTE, HOUR, 2 * HOUR, 4 * HOUR, 6 * HOUR, 8 * HOUR, 12 * HOUR, 16 * HOUR, 24 * HOUR];

/** Top of the time axis: a round time at or above the tallest bar, whose half is round as well. */
export function timeAxisMax(maxMs: number): number {
  const step = NICE_STEPS.find((candidate) => candidate >= maxMs);
  return step ?? Math.ceil(maxMs / (20 * HOUR)) * 20 * HOUR;
}
