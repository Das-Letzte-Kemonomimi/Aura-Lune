import { normalizeStr } from '../../utils/textNormalize';

export interface SuggestionRow {
  text: string;
  /** Searched for before, rather than suggested by the source. */
  recent: boolean;
}

const MAX_ROWS = 8;
/** Room left for new ideas: how many earlier searches may match while typing. */
const MAX_RECENT_WHILE_TYPING = 3;

/**
 * The rows under the search field. An empty field offers the latest searches; a typed one offers the
 * earlier searches that contain it, then the source's suggestions.
 */
export function suggestionRows(query: string, recents: string[], suggestions: string[]): SuggestionRow[] {
  const typed = query.trim().toLowerCase();
  if (!typed) return recents.slice(0, MAX_ROWS).map((text) => ({ text, recent: true }));

  const needle = normalizeStr(typed);
  const rows: SuggestionRow[] = recents
    .filter((text) => text.toLowerCase() !== typed && normalizeStr(text).includes(needle))
    .slice(0, MAX_RECENT_WHILE_TYPING)
    .map((text) => ({ text, recent: true }));
  const seen = new Set(rows.map((row) => row.text.toLowerCase()));
  for (const text of suggestions) {
    if (rows.length >= MAX_ROWS) break;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ text, recent: false });
  }
  return rows;
}
