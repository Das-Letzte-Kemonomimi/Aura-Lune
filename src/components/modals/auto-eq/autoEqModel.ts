import type { AutoEqForm, AutoEqProfile } from '../../../utils/autoEqDatabase';

/** Value of a filter that lets everything through. */
export const ALL = 'all';

export interface AutoEqFilters {
  query: string;
  form: AutoEqForm | typeof ALL;
  source: string;
  brand: string;
}

export const NO_FILTERS: AutoEqFilters = { query: '', form: ALL, source: ALL, brand: ALL };

/** The manufacturer is the first word of a model name ("Sennheiser HD 600" -> "Sennheiser"). */
export function brandOf(name: string): string {
  return name.trim().split(/\s+/)[0] ?? '';
}

/** Brands with at least `minCount` models, most models first, at most `max` of them. */
export function topBrands(profiles: readonly AutoEqProfile[], max = 24, minCount = 12): string[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const profile of profiles) {
    const label = brandOf(profile.name);
    if (!/[a-z]/i.test(label)) continue;
    const key = label.toLowerCase();
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { label, count: 1 });
  }
  return [...counts.values()]
    .filter((entry) => entry.count >= minCount)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, max)
    .map((entry) => entry.label);
}

/** Measurement sources present in the list, most profiles first. */
export function sourceOptions(profiles: readonly AutoEqProfile[]): string[] {
  const counts = new Map<string, number>();
  for (const profile of profiles) counts.set(profile.source, (counts.get(profile.source) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([source]) => source);
}

/** How well a name matches the search words: 0 starts with them, 1 a word starts with the first, 2 contains. */
function matchRank(nameLower: string, words: readonly string[], query: string): number {
  if (nameLower.startsWith(query)) return 0;
  return nameLower.split(/[\s\-_/()]+/).some((part) => part.startsWith(words[0])) ? 1 : 2;
}

/**
 * Applies the filters and the search. Every search word must appear in the model name or its
 * source; results that start with the search text come first, the rest keep their order.
 */
export function filterAutoEqProfiles(profiles: readonly AutoEqProfile[], filters: AutoEqFilters): AutoEqProfile[] {
  const query = filters.query.trim().toLowerCase();
  const words = query.split(/\s+/).filter(Boolean);
  const brand = filters.brand.toLowerCase();

  const matches = profiles.filter((profile) => {
    if (filters.form !== ALL && profile.form !== filters.form) return false;
    if (filters.source !== ALL && profile.source !== filters.source) return false;
    if (filters.brand !== ALL && brandOf(profile.name).toLowerCase() !== brand) return false;
    if (words.length === 0) return true;
    const haystack = `${profile.name} ${profile.source}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });

  if (words.length === 0) return matches;
  return matches
    .map((profile, index) => ({ profile, index, rank: matchRank(profile.name.toLowerCase(), words, query) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((item) => item.profile);
}
