import { invoke } from '../api/ipc';
import type { Recap, RecapRange } from '../types/recap';
import { currentUtcOffsetMin } from '../utils/utcOffset';

/**
 * Recaps already computed in this session, so opening Stats or the recap again is instant. Whatever
 * changes the numbers empties it: a recorded play, a cleared history and every library reload.
 */
const recaps = new Map<string, Recap>();
/** Moves on with every clear, so an answer asked for before it is not kept. */
let generation = 0;

/** Ranges such as "last 7 days" mean something else tomorrow, or in another time zone. */
function cacheKey(range: RecapRange): string {
  return `${new Date().toDateString()}|${currentUtcOffsetMin()}|${JSON.stringify(range)}`;
}

export function cachedRecap(range: RecapRange): Recap | undefined {
  return recaps.get(cacheKey(range));
}

export async function loadRecap(range: RecapRange): Promise<Recap> {
  const key = cacheKey(range);
  const known = recaps.get(key);
  if (known) return known;
  const asked = generation;
  const recap = await invoke<Recap>('get_recap', { range, utcOffsetMin: currentUtcOffsetMin() });
  if (recap && asked === generation) recaps.set(key, recap);
  return recap;
}

export function clearRecapCache(): void {
  generation += 1;
  recaps.clear();
}
