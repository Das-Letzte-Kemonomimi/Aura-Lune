import type { RecapSound } from '../../types/recap';
import { fmt } from '../../utils/fmt';

/** How many release years one bar covers. */
const ERA_YEARS = { '10y': 10, '5y': 5, '1y': 1 };
export type EraGranularity = keyof typeof ERA_YEARS;
export const ERA_GRANULARITIES = ['10y', '5y', '1y'] as const satisfies readonly EraGranularity[];

export const ERA_GRANULARITY_STORAGE_KEY = 'auralune_stats_era_step';

export interface EraBucket {
  startYear: number;
  label: string;
  plays: number;
}

/** Groups the release years into bars of 10, 5 or 1 years, oldest first. */
export function buildEraBuckets(
  { release_years }: Pick<RecapSound, 'release_years'>,
  granularity: EraGranularity,
  decadeTemplate: string,
): EraBucket[] {
  const step = ERA_YEARS[granularity];
  const totals = new Map<number, number>();
  for (const { year, plays } of release_years) {
    if (year <= 0 || plays <= 0) continue;
    const start = Math.floor(year / step) * step;
    totals.set(start, (totals.get(start) ?? 0) + plays);
  }

  const labels: Record<EraGranularity, (start: number) => string> = {
    '10y': (start) => fmt(decadeTemplate, start),
    '5y': (start) => `${start}–${String(start + 4).slice(-2)}`,
    '1y': String,
  };
  return [...totals]
    .sort(([a], [b]) => a - b)
    .map(([startYear, plays]) => ({ startYear, label: labels[granularity](startYear), plays }));
}
