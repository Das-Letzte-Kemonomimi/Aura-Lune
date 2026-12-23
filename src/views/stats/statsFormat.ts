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

/** Last day of the month a `YYYY-MM-DD` date falls in. */
function endOfMonth(date: string): string {
  const [year, month] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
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
  const first = recap.rhythm.daily[0]?.date;
  const last = recap.rhythm.daily[recap.rhythm.daily.length - 1]?.date;
  if (!first || !last) return null;
  const today = localDateString(nowSecs, utcOffsetMin);
  // All time starts at the first listening day.
  const rangeStart = recap.from > 0 ? localDateString(recap.from, utcOffsetMin) : first;
  const rangeEnd = localDateString(recap.to - 1, utcOffsetMin);
  const end = rangeEnd >= today && endOfMonth(today) > rangeEnd ? endOfMonth(today) : rangeEnd;
  const windowStart = new Date(Date.parse(`${end}T00:00:00Z`) - (CALENDAR_MAX_DAYS - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const rangeDays = (Date.parse(`${rangeEnd}T00:00:00Z`) - Date.parse(`${rangeStart}T00:00:00Z`)) / DAY_MS + 1;
  const start = rangeDays >= FULL_RANGE_DAYS && rangeStart > windowStart ? rangeStart : windowStart;
  return {
    start,
    end,
    activeFrom: rangeStart < start ? start : rangeStart,
    activeTo: rangeEnd < today ? rangeEnd : today,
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
  // 2024-01-01 was a Monday.
  const weekdayNames = (weekday: 'long' | 'short') =>
    Array.from({ length: 7 }, (_, i) =>
      new Intl.DateTimeFormat(locale, { weekday, timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + i))),
    );
  const hour = (value: number) => `${String(value).padStart(2, '0')}:00`;
  const weekdays = { long: weekdayNames('long'), short: weekdayNames('short') };
  const mediumDate = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const dayMonthDate = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const midnight = (date: string) => new Date(`${date}T00:00:00Z`);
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
    monthName: (month) =>
      new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, month - 1, 1))),
    shortMonthName: (date) =>
      new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`)),
    monthYear: (month) =>
      new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`)),
    dateFromSecs: (secs) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(secs * 1000)),
    dateLabel: (date) =>
      new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`)),
    dayMonth: (date) => dayMonthDate.format(midnight(date)),
    period: (start, end) => mediumDate.formatRange(midnight(start), midnight(end)),
    days: (count) => `${count} ${loc.stats.daysUnit}`,
  };
}
