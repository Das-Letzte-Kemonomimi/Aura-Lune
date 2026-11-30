/** The range the Stats tab shows: what the user picked, how it is saved and the range sent to the backend. */
import type { RecapRange } from '../../types/recap';

export type RangePreset = 'last_7_days' | 'last_30_days' | 'last_90_days' | 'month' | 'year' | 'all_time';

export const RANGE_PRESETS: readonly RangePreset[] = [
  'last_7_days',
  'last_30_days',
  'last_90_days',
  'month',
  'year',
  'all_time',
];

/** The preset plus the year and month the "month" and "year" presets point at. */
export interface RangeSelection {
  preset: RangePreset;
  year: number;
  month: number;
}

export const RANGE_STORAGE_KEY = 'auralune_stats_range';

export function defaultSelection(now: Date = new Date()): RangeSelection {
  return { preset: 'last_30_days', year: now.getFullYear(), month: now.getMonth() + 1 };
}

export function toRecapRange(selection: RangeSelection): RecapRange {
  switch (selection.preset) {
    case 'month':
      return { kind: 'month', year: selection.year, month: selection.month };
    case 'year':
      return { kind: 'year', year: selection.year };
    default:
      return { kind: selection.preset };
  }
}

/** Reads a saved selection; `undefined` for anything that is not a valid one. */
export function parseSelection(raw: string): RangeSelection | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return undefined;
    const { preset, year, month } = value as Record<string, unknown>;
    if (!RANGE_PRESETS.includes(preset as RangePreset)) return undefined;
    if (typeof year !== 'number' || !Number.isInteger(year) || year < 1970 || year > 9999) return undefined;
    if (typeof month !== 'number' || !Number.isInteger(month) || month < 1 || month > 12) return undefined;
    return { preset: preset as RangePreset, year, month };
  } catch {
    return undefined;
  }
}

/**
 * Years offered by the year and month pickers: the years with data plus the selected year, so the
 * picker never shows a value it cannot select. Newest first.
 */
export function yearOptions(availableYears: readonly number[], selectedYear: number): number[] {
  return [...new Set([...availableYears, selectedYear])].sort((a, b) => b - a);
}
