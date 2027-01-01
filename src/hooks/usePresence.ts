import { useEffect, useState } from 'react';
import { prefersReducedMotion } from '../utils/prefersReducedMotion';

/** How long something that closed stays on screen; the `*-out` animations in `theme.css` last as long. */
export const LEAVE_MS = 200;

export interface Present<T> {
  key: string | number;
  item: T;
  /** Gone from the list, still fading out. */
  leaving: boolean;
}

/** `items` merged with the ones that are still leaving, each of those after the neighbour it followed. */
export function withLeaving<T>(shown: readonly Present<T>[], items: readonly T[], keyOf: (item: T) => string | number): Present<T>[] {
  const next: Present<T>[] = items.map((item) => ({ key: keyOf(item), item, leaving: false }));
  const present = new Set(next.map(({ key }) => key));
  shown.forEach((entry, index) => {
    if (present.has(entry.key)) return;
    const before = shown.slice(0, index).findLast(({ key }) => next.some((other) => other.key === key));
    next.splice(before ? next.findIndex(({ key }) => key === before.key) + 1 : 0, 0, { ...entry, leaving: true });
  });
  return next;
}

const isSame = (a: readonly Present<unknown>[], b: readonly Present<unknown>[]) =>
  a.length === b.length && a.every(({ key, item, leaving }, i) => key === b[i].key && item === b[i].item && leaving === b[i].leaving);
const leavingOf = (list: readonly Present<unknown>[]) => list.flatMap(({ key, leaving }) => (leaving ? [key] : [])).join('\n');

/**
 * A short list whose removed items stay for `LEAVE_MS`, so they can fade out instead of vanishing.
 * Not for virtualised lists. With reduced motion, items go at once. Give it a list from props or state:
 * items that are built anew while rendering would render forever.
 */
export function usePresenceList<T>(items: readonly T[], keyOf: (item: T) => string | number): Present<T>[] {
  const [shown, setShown] = useState<readonly Present<T>[]>([]);
  const merged = withLeaving(prefersReducedMotion() ? [] : shown, items, keyOf);
  const leavingKeys = leavingOf(merged);

  // Remembered whenever an item changes, so that it leaves looking the way it did last.
  if (!isSame(merged, shown)) setShown(merged);

  useEffect(() => {
    if (!leavingKeys) return;
    const timer = setTimeout(() => setShown((list) => list.filter(({ leaving }) => !leaving)), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [leavingKeys]);

  return merged;
}

/** The same for one element: `null` once it is closed and its exit animation is over. */
export function usePresence(open: boolean): 'open' | 'leaving' | null {
  const entry = usePresenceList(open ? ['it'] : [], String).at(0);
  if (!entry) return null;
  return entry.leaving ? 'leaving' : 'open';
}
