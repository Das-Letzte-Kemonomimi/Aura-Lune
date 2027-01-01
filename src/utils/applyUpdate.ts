/** A new value, or how to make it from the previous one. */
export type Update<T> = T | ((previous: T) => T);

const isChange = <T>(next: Update<T>): next is (previous: T) => T => typeof next === 'function';

export function applyUpdate<T>(next: Update<T>, previous: T): T {
  return isChange(next) ? next(previous) : next;
}
