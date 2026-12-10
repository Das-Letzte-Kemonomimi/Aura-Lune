import { useSyncExternalStore } from 'react';

/**
 * A value that outlives the components showing it. A view that unmounts (every Settings tab) can
 * paint the last known data on its next first frame and revalidate in the background.
 */
export interface SnapshotStore<T> {
  get: () => T;
  set: (next: T | ((previous: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
  reset: () => void;
}

export function createSnapshotStore<T>(initial: T): SnapshotStore<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  const publish = (next: T) => {
    if (Object.is(next, value)) return;
    value = next;
    listeners.forEach((listener) => listener());
  };
  return {
    get: () => value,
    set: (next) => publish(typeof next === 'function' ? (next as (previous: T) => T)(value) : next),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset: () => publish(initial),
  };
}

export function useSnapshot<T>(store: SnapshotStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get);
}
