import { useLayoutEffect, useRef } from 'react';
import { shallowEqual } from '../utils/shallowEqual';

/**
 * Returns the previous object reference when every own enumerable property is `Object.is`-equal
 * and the key set matches, keeping prop-bundle references stable across unrelated parent renders.
 */
export function useShallowMemo<T extends object>(obj: T): T {
  const prevRef = useRef<T | null>(null);
  // Intentional manual shallow memoization comparing against the last committed snapshot.
  // oxlint-disable-next-line react/refs
  const stable = prevRef.current !== null && shallowEqual(prevRef.current, obj) ? prevRef.current : obj;

  useLayoutEffect(() => {
    prevRef.current = stable;
  });

  return stable;
}
