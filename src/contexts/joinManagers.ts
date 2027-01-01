type NamesOf<T extends readonly object[]> = T[number] extends infer U ? (U extends object ? keyof U : never) : never;

/** Every name that more than one of the managers returns. */
type SharedNames<T extends readonly object[]> = T extends readonly [infer Head extends object, ...infer Rest extends readonly object[]]
  ? (keyof Head & NamesOf<Rest>) | SharedNames<Rest>
  : never;

type Merged<T extends readonly object[]> = T extends readonly [infer Head extends object, ...infer Rest extends readonly object[]]
  ? Head & Merged<Rest>
  : unknown;

export type Joined<T extends readonly object[]> = { [K in keyof Merged<T>]: Merged<T>[K] };

/**
 * Puts the results of several domain hooks into one object. A name that two of them share does not
 * compile: with plain spreads the last one would win silently, and a dialog could end up with a
 * setter from one hook and an open flag from another.
 */
export function joinManagers<T extends readonly [object, ...object[]]>(
  managers: T & ([SharedNames<T>] extends [never] ? unknown : { sharedNames: SharedNames<T> }),
): Joined<T> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `Object.assign` types a spread as `any`
  return Object.assign({}, ...managers) as Joined<T>;
}
