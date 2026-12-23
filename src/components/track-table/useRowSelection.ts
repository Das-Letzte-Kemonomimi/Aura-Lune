import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

const NOTHING: ReadonlyMap<never, never> = new Map<never, never>();

/**
 * Selected rows of a track table, by key. It keeps the row data too, so a selection can span the
 * pages of a list that only holds one page at a time. A new `resetKey` (another filter, another
 * playlist) drops it: actions must never touch songs that are no longer in the list.
 */
export function useRowSelection<T, K extends string | number>(rows: readonly T[], keyOf: (row: T) => K, resetKey: string) {
  const [state, setState] = useState<{ resetKey: string; map: ReadonlyMap<K, T> }>({ resetKey, map: NOTHING });
  const selected = state.resetKey === resetKey ? state.map : (NOTHING as ReadonlyMap<K, T>);
  const anchor = useRef<{ resetKey: string; key: K | null }>({ resetKey, key: null });
  const latest = useRef({ rows, keyOf, resetKey, selected });
  useLayoutEffect(() => {
    latest.current = { rows, keyOf, resetKey, selected };
    if (anchor.current.resetKey !== resetKey) {
      anchor.current = { resetKey, key: null };
    }
  });

  const commit = useCallback((map: ReadonlyMap<K, T>) => setState({ resetKey: latest.current.resetKey, map }), []);

  /** Turns one row on or off; with `range` it adds everything from the anchor row to this one. */
  const toggle = useCallback(
    (key: K, range: boolean) => {
      const { rows: list, keyOf: id, resetKey: currentResetKey, selected: before } = latest.current;
      const at = list.findIndex((row) => id(row) === key);
      if (at < 0) return;
      const anchorKey = anchor.current.resetKey === currentResetKey ? anchor.current.key : null;
      const next = new Map(before);
      const from = range && anchorKey !== null ? list.findIndex((row) => id(row) === anchorKey) : -1;
      if (from >= 0) {
        for (const row of list.slice(Math.min(from, at), Math.max(from, at) + 1)) next.set(id(row), row);
      } else {
        if (!next.delete(key)) next.set(key, list[at]);
        anchor.current = { resetKey: currentResetKey, key };
      }
      commit(next);
    },
    [commit],
  );

  const add = useCallback(
    (more: readonly T[]) => {
      const next = new Map(latest.current.selected);
      for (const row of more) next.set(latest.current.keyOf(row), row);
      commit(next);
    },
    [commit],
  );

  const clear = useCallback(() => {
    anchor.current = { resetKey: latest.current.resetKey, key: null };
    commit(NOTHING);
  }, [commit]);

  const all = rows.length > 0 && rows.every((row) => selected.has(keyOf(row)));
  const toggleAll = useCallback(() => {
    const { rows: list, keyOf: id, selected: before } = latest.current;
    const next = new Map(before);
    const every = list.every((row) => next.has(id(row)));
    for (const row of list) {
      if (every) next.delete(id(row));
      else next.set(id(row), row);
    }
    commit(next);
  }, [commit]);

  // Re-hydrate selected entries from the latest visible rows so in-place edits (ratings, favorites,
  // tags) never leave stale snapshots in bulk action callbacks.
  const chosen = useMemo(() => {
    if (selected.size === 0) return [];
    const liveByKey = new Map<K, T>();
    for (const row of rows) liveByKey.set(keyOf(row), row);
    const out: T[] = [];
    for (const [key, cached] of selected) out.push(liveByKey.get(key) ?? cached);
    return out;
  }, [keyOf, rows, selected]);
  return { selected, chosen, all, some: selected.size > 0, toggle, toggleAll, add, clear };
}
