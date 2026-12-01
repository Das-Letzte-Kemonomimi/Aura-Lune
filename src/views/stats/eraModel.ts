import type { RecapSound } from '../../types/recap';
import { fmt } from '../../utils/fmt';

export type EraGranularity = '10y' | '5y' | '1y';

export const ERA_GRANULARITY_STORAGE_KEY = 'auralune_stats_era_step';

export function parseEraGranularity(raw: string | null): EraGranularity {
  if (raw === '10y' || raw === '5y' || raw === '1y') return raw;
  return '10y';
}

export interface EraBucket {
  startYear: number;
  label: string;
  plays: number;
}

/**
 * Groups `sound.release_years` (falling back to `sound.decades` when only legacy fixtures are
 * present) into 10-year, 5-year, or 1-year release buckets sorted chronologically.
 */
export function buildEraBuckets(
  sound: Pick<RecapSound, 'decades' | 'release_years'>,
  granularity: EraGranularity,
  decadeTemplate: string,
): EraBucket[] {
  const source =
    sound.release_years.length > 0
      ? sound.release_years
      : sound.decades.map((d) => ({ year: d.decade, plays: d.plays }));

  if (source.length === 0) return [];

  const step = granularity === '10y' ? 10 : granularity === '5y' ? 5 : 1;
  const totals = new Map<number, number>();

  for (const row of source) {
    if (!Number.isFinite(row.year) || row.year <= 0 || row.plays <= 0) continue;
    const bucket = Math.floor(row.year / step) * step;
    totals.set(bucket, (totals.get(bucket) ?? 0) + row.plays);
  }

  return Array.from(totals.entries())
    .sort(([a], [b]) => a - b)
    .map(([startYear, plays]) => ({
      startYear,
      label: formatEraLabel(startYear, granularity, decadeTemplate),
      plays,
    }));
}

function formatEraLabel(startYear: number, granularity: EraGranularity, decadeTemplate: string): string {
  if (granularity === '10y') return fmt(decadeTemplate, startYear);
  if (granularity === '5y') {
    const endShort = String(startYear + 4).slice(-2).padStart(2, '0');
    return `${startYear}–${endShort}`;
  }
  return String(startYear);
}
