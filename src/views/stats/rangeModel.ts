/** The range the Stats tab shows: what the user picked, how it is saved and the range sent to the backend. */
import type { RecapRange } from '../../types/recap';
import { parseJsonObject } from '../../utils/json';

export const RANGE_PRESETS = ['last_7_days', 'last_30_days', 'last_90_days', 'month', 'year', 'all_time'] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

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

export function toRecapRange({ preset, year, month }: RangeSelection): RecapRange {
  if (preset === 'month') return { kind: 'month', year, month };
  return preset === 'year' ? { kind: 'year', year } : { kind: preset };
}

const isWholeWithin = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/** Reads a saved selection; `undefined` for anything that is not a valid one. */
export function parseSelection(raw: string): RangeSelection | undefined {
  const saved = parseJsonObject(raw);
  const preset = RANGE_PRESETS.find((name) => name === saved?.preset);
  if (!saved || !preset || !isWholeWithin(saved.year, 1970, 9999) || !isWholeWithin(saved.month, 1, 12)) {
    return undefined;
  }
  return { preset, year: saved.year, month: saved.month };
}

/**
 * Years offered by the year and month pickers: the years with data plus the selected year, so the
 * picker never shows a value it cannot select. Newest first.
 */
export function yearOptions(availableYears: readonly number[], selectedYear: number): number[] {
  return [...new Set([...availableYears, selectedYear])].sort((a, b) => b - a);
}
