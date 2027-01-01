/** Locale-aware formatting shared by the Stats sections. Pure: all text comes from the dictionary and `Intl`. */
import type { Language, Translations } from '../../i18n';
import type { Recap, RecapRhythm } from '../../types/recap';
import { fmt } from '../../utils/fmt';
import { formatListenTime } from '../../utils/timeFormat';

/** The BCP 47 tag to format with; falls back to English where `Intl` lacks the language (Latin). */
export function intlLocale(language: Language): string {
  return Intl.DateTimeFormat.supportedLocalesOf([language]).length > 0 ? language : 'en';
}

/** `YYYY-MM-DD` of a UTC timestamp in a given UTC offset. */
export function localDateString(utcSecs: number, utcOffsetMin: number): string {
  return new Date((utcSecs + utcOffsetMin * 60) * 1000).toISOString().slice(0, 10);
}

const DAY_MS = 86_400_000;
const CALENDAR_MAX_DAYS = 53 * 7;

/** Days since 1970-01-01 of a `YYYY-MM-DD` date, and back. */
export const toDay = (date: string): number => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
export const toDate = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** The first day of the month after the one `day` falls in. */
export function nextMonth(day: number): number {
  const date = new Date(day * DAY_MS);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / DAY_MS;
}

export interface CalendarSpan {
  /** First and last day of the grid (`YYYY-MM-DD`); always about a year wide so the grid is full. */
  start: string;
  end: string;
  /** The days that belong to the selected range and are already past; the rest of the grid is drawn faint. */
  activeFrom: string;
  activeTo: string;
}

/** A range at least this long fills the grid by itself, so the grid starts at the range. */
const FULL_RANGE_DAYS = 360;

/**
 * The days the calendar heatmap draws. The grid is always about a year wide (53 week columns): the
 * selected range is coloured and the days around it (before it, and the days still to come this
 * month) are drawn as faint squares, so a short range still gives a full-looking calendar. A range
 * that reaches the present is extended to the end of the current month. `null` when the range holds
 * no listening.
 */
export function calendarSpan(recap: Recap, utcOffsetMin: number, nowSecs: number): CalendarSpan | null {
  const first = recap.rhythm.daily.at(0);
  if (!first) return null;
  const localDay = (secs: number) => toDay(localDateString(secs, utcOffsetMin));
  const today = localDay(nowSecs);
  // All time starts at the first listening day.
  const rangeStart = recap.from > 0 ? localDay(recap.from) : toDay(first.date);
  const rangeEnd = localDay(recap.to - 1);
  const end = rangeEnd >= today ? Math.max(rangeEnd, nextMonth(today) - 1) : rangeEnd;
  const windowStart = end - CALENDAR_MAX_DAYS + 1;
  const fillsGrid = rangeEnd - rangeStart + 1 >= FULL_RANGE_DAYS;
  const start = fillsGrid ? Math.max(rangeStart, windowStart) : windowStart;
  return {
    start: toDate(start),
    end: toDate(end),
    activeFrom: toDate(Math.max(rangeStart, start)),
    activeTo: toDate(Math.min(rangeEnd, today)),
  };
}

export interface StatsFormat {
  /** "3 h 5 min". */
  time: (ms: number) => string;
  /** Grouped number in the UI language. */
  number: (value: number) => string;
  /** A short number for tight spots ("1.2K"). */
  compact: (value: number) => string;
  /** `0..1` as "42%". */
  percent: (share: number) => string;
  /** "07:00". */
  hour: (hour: number) => string;
  /** "You listen most between 22:00 and 01:00…", or `null` without listening. */
  peakSentence: (rhythm: RecapRhythm) => string | null;
  /** Weekday names, Monday first. */
  weekdays: { long: string[]; short: string[] };
  monthName: (month: number) => string;
  /** Short month name of a `YYYY-MM-DD` date ("Mar"). */
  shortMonthName: (date: string) => string;
  /** A `YYYY-MM` month as "Mar 2024". */
  monthYear: (month: string) => string;
  /** A Unix timestamp (seconds) as a short date ("Mar 5, 2024"). */
  dateFromSecs: (secs: number) => string;
  /** A `YYYY-MM-DD` date as a readable day ("March 5, 2024"). */
  dateLabel: (date: string) => string;
  /** A `YYYY-MM-DD` date without its year, for chart axes ("Mar 5"). */
  dayMonth: (date: string) => string;
  /** The days from `start` to `end` (`YYYY-MM-DD`, inclusive) as "Mar 1 – 7, 2024"; one day is written once. */
  period: (start: string, end: string) => string;
  /** The unit-aware length of a streak or span, "5 d". */
  days: (count: number) => string;
}

export function createStatsFormat(loc: Translations, language: Language): StatsFormat {
  const locale = intlLocale(language);
  const numberFormat = new Intl.NumberFormat(locale);
  const compactFormat = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 });
  const units = { hours: loc.stats.hoursUnit, mins: loc.stats.minsUnit, secs: loc.stats.secsUnit };
  /** Writes a `YYYY-MM-DD` date in the UI language. */
  const dateWriter = (options: Intl.DateTimeFormatOptions) => {
    const writer = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
    return (date: string) => writer.format(new Date(`${date}T00:00:00Z`));
  };
  // 2024-01-01 was a Monday.
  const weekdayNames = (weekday: 'long' | 'short') =>
    Array.from({ length: 7 }, (_, i) => dateWriter({ weekday })(`2024-01-0${i + 1}`));
  const hour = (value: number) => `${String(value).padStart(2, '0')}:00`;
  const weekdays = { long: weekdayNames('long'), short: weekdayNames('short') };
  const monthName = dateWriter({ month: 'long' });
  const monthYear = dateWriter({ month: 'short', year: 'numeric' });
  const localDate = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
  const mediumDate = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  return {
    time: (ms) => formatListenTime(ms, units),
    number: (value) => numberFormat.format(value),
    compact: (value) => compactFormat.format(value),
    percent: (share) => `${Math.round(share * 100)}%`,
    hour,
    peakSentence: ({ peak_window: peak, peak_weekday: weekday }) =>
      peak === null || weekday === null
        ? null
        : fmt(loc.stats.peakSentence, hour(peak.start), hour(peak.end), weekdays.long[weekday]),
    weekdays,
    monthName: (month) => monthName(`2024-${String(month).padStart(2, '0')}-01`),
    shortMonthName: dateWriter({ month: 'short' }),
    monthYear: (month) => monthYear(`${month}-01`),
    dateFromSecs: (secs) => localDate.format(new Date(secs * 1000)),
    dateLabel: dateWriter({ dateStyle: 'long' }),
    dayMonth: dateWriter({ day: 'numeric', month: 'short' }),
    period: (start, end) => mediumDate.formatRange(new Date(`${start}T00:00:00Z`), new Date(`${end}T00:00:00Z`)),
    days: (count) => `${count} ${loc.stats.daysUnit}`,
  };
}
