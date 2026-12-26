import { useEffect, useState } from 'react';
import { suggestSearches } from '../api/search';
import { parseBoolean, usePersistedState } from './usePersistedState';

/** Quiet time after the last key before the source is asked. */
const DEBOUNCE_MS = 250;
/** A letter or sign of a script other than Latin: one of them can already be a whole word. */
const OUTSIDE_LATIN = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;
const NONE: { providerId: string; texts: string[] } = { providerId: '', texts: [] };

function longEnough(text: string): boolean {
  const length = [...text].length;
  return length >= 2 || (length === 1 && OUTSIDE_LATIN.test(text));
}

/** The "Search suggestions" switch in Providers. While it is off, nothing typed leaves the app. */
export function useSuggestionsPreference() {
  return usePersistedState<boolean>('auralune_search_suggestions', true, { parse: parseBoolean });
}

interface UseSearchSuggestionsOptions {
  providerId: string;
  query: string;
  /** Whether the suggestions are wanted at all: on screen, and switched on. */
  enabled: boolean;
}

/**
 * The source's suggestions for what is typed. The last list stays until the next one arrives, so
 * the dropdown does not flicker; a late answer to an earlier text is dropped.
 */
export function useSearchSuggestions({ providerId, query, enabled }: UseSearchSuggestionsOptions): string[] {
  const text = query.trim();
  const active = enabled && providerId !== '' && longEnough(text);
  const [answer, setAnswer] = useState(NONE);

  useEffect(() => {
    if (!active) {
      setAnswer(NONE);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      suggestSearches(providerId, text).then(
        (texts) => {
          if (!cancelled) setAnswer({ providerId, texts: Array.isArray(texts) ? texts : [] });
        },
        // Asked for in the background: a failure shows nothing rather than a message.
        () => {
          if (!cancelled) setAnswer(NONE);
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, providerId, text]);

  return active && answer.providerId === providerId ? answer.texts : NONE.texts;
}
