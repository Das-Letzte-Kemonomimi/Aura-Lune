// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { defaultSelection, parseSelection, toRecapRange, yearOptions } from './rangeModel';

describe('rangeModel', () => {
  it('starts on the last 30 days, pointing the pickers at the current month', () => {
    expect(defaultSelection(new Date(2024, 2, 15))).toEqual({ preset: 'last_30_days', year: 2024, month: 3 });
  });

  it('maps a selection to the backend range', () => {
    const base = { year: 2023, month: 11 };
    expect(toRecapRange({ ...base, preset: 'last_7_days' })).toEqual({ kind: 'last_7_days' });
    expect(toRecapRange({ ...base, preset: 'all_time' })).toEqual({ kind: 'all_time' });
    expect(toRecapRange({ ...base, preset: 'month' })).toEqual({ kind: 'month', year: 2023, month: 11 });
    expect(toRecapRange({ ...base, preset: 'year' })).toEqual({ kind: 'year', year: 2023 });
  });

  it('accepts a saved selection and rejects damaged ones', () => {
    const good = { preset: 'month', year: 2024, month: 2 };
    expect(parseSelection(JSON.stringify(good))).toEqual(good);
    for (const bad of [
      'nope',
      'null',
      '"month"',
      JSON.stringify({ ...good, preset: 'decade' }),
      JSON.stringify({ ...good, month: 13 }),
      JSON.stringify({ ...good, month: 1.5 }),
      JSON.stringify({ ...good, year: '2024' }),
      JSON.stringify({ ...good, year: 12 }),
    ]) {
      expect(parseSelection(bad)).toBeUndefined();
    }
  });

  it('lists years newest first and always includes the selected one', () => {
    expect(yearOptions([2022, 2024], 2023)).toEqual([2024, 2023, 2022]);
    expect(yearOptions([], 2024)).toEqual([2024]);
    expect(yearOptions([2024, 2023], 2024)).toEqual([2024, 2023]);
  });
});
