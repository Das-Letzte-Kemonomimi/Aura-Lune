import { describe, it, expect } from 'vitest';
import en from '../../locales/en.json';
import { calendarSpan, createStatsFormat, intlLocale, localDateString } from './statsFormat';
import { emptyRecap } from '../../test/recapFixture';

describe('localDateString', () => {
  it('applies the UTC offset before taking the date', () => {
    const t = Date.UTC(2024, 2, 10, 23, 30) / 1000;
    expect(localDateString(t, 0)).toBe('2024-03-10');
    expect(localDateString(t, 120)).toBe('2024-03-11');
    expect(localDateString(t, -300)).toBe('2024-03-10');
  });
});

// 2024-03-15 12:00 UTC
const NOW = Date.UTC(2024, 2, 15, 12) / 1000;

describe('calendarSpan', () => {
  const recapOf = (from: number, to: number, days: string[]) => {
    const recap = emptyRecap();
    recap.from = from;
    recap.to = to;
    recap.rhythm.daily = days.map((date) => ({ date, ms: 1 }));
    return recap;
  };

  it('is empty without listening', () => {
    expect(calendarSpan(emptyRecap(), 0, NOW)).toBeNull();
  });

  it('covers the whole range, including days without listening', () => {
    const from = Date.UTC(2024, 2, 1) / 1000;
    const to = Date.UTC(2024, 3, 1) / 1000;
    expect(calendarSpan(recapOf(from, to, ['2024-03-05']), 0, NOW)).toEqual({
      start: '2024-03-01',
      end: '2024-03-31',
      today: '2024-03-15',
    });
  });

  it('extends a range that reaches today to the end of the month, for the days still to come', () => {
    const from = Date.UTC(2024, 1, 15) / 1000;
    expect(calendarSpan(recapOf(from, NOW + 1, ['2024-03-05']), 0, NOW)).toEqual({
      start: '2024-02-15',
      end: '2024-03-31',
      today: '2024-03-15',
    });
  });

  it('does not extend a range that ended in the past', () => {
    const from = Date.UTC(2023, 11, 1) / 1000;
    const to = Date.UTC(2024, 0, 1) / 1000;
    expect(calendarSpan(recapOf(from, to, ['2023-12-05']), 0, NOW)?.end).toBe('2023-12-31');
  });

  it('starts all time at the first listening day and caps long ranges at about a year', () => {
    const to = Date.UTC(2024, 5, 1) / 1000;
    const span = calendarSpan(recapOf(0, to, ['2015-02-03', '2024-05-30']), 0, Date.UTC(2024, 5, 20) / 1000);
    expect(span?.end).toBe('2024-05-31');
    expect(span?.start).toBe('2023-05-27');
    const short = calendarSpan(recapOf(0, Date.UTC(2015, 3, 1) / 1000, ['2015-02-03']), 0, NOW);
    expect(short?.start).toBe('2015-02-03');
  });
});

describe('createStatsFormat', () => {
  const format = createStatsFormat(en, 'en');

  it('formats times, numbers, shares, hours and days', () => {
    expect(format.time(3_900_000)).toBe('1 h 5 min');
    expect(format.number(12345)).toBe('12,345');
    expect(format.percent(0.426)).toBe('43%');
    expect(format.hour(7)).toBe('07:00');
    expect(format.days(5)).toBe('5 d');
  });

  it('names short months and dates from a YYYY-MM-DD string regardless of time zone', () => {
    expect(format.shortMonthName('2024-03-31')).toBe('Mar');
    expect(format.dateLabel('2024-03-05')).toBe('March 5, 2024');
  });

  it('names weekdays Monday first and months by number', () => {
    expect(format.weekdays.long[0]).toBe('Monday');
    expect(format.weekdays.short[6]).toBe('Sun');
    expect(format.monthName(3)).toBe('March');
  });

  it('falls back to English where Intl does not know the language', () => {
    expect(intlLocale('en')).toBe('en');
    expect(['la', 'en']).toContain(intlLocale('la'));
  });
});
