import { CHROMATIC_NOTES } from './harmonicMixing';
import { parseJsonObject } from './json';

interface KeyBpmCachePayload {
  baseKeyIndex: number;
  isMinor: boolean;
  baseBpm: number;
  source: string;
}

interface ResolvedCachedKeyBpm {
  key: string | null;
  bpm: number | null;
  baseKeyIndex?: number;
  isMinor?: boolean;
  source?: string;
}

/** The `localStorage` key of a track's detected or typed key and BPM. */
export function keyBpmCacheKey(idOrPath: number | string): string {
  return `auralune_track_key_bpm_${idOrPath}`;
}

/** Display name of a key from its chromatic note (`0..11`). */
export function keyNameFromIndex(index: number, isMinor: boolean): string {
  const note = CHROMATIC_NOTES.at(index) ?? 'C';
  return isMinor ? `${note}m` : `${note} Maj`;
}

const finiteNumber = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

/** Reads the cached key and BPM of a track by its library id, or else by its path. */
export function readCachedKeyBpm({ id, uri }: { id?: number | null; uri?: string | null }): ResolvedCachedKeyBpm | null {
  let saved: Record<string, unknown> | null = null;
  try {
    const byId = id ? localStorage.getItem(keyBpmCacheKey(id)) : null;
    saved = parseJsonObject(byId || (uri ? localStorage.getItem(keyBpmCacheKey(uri)) : null));
  } catch {
    // Without storage nothing is cached.
  }
  if (!saved) return null;

  const baseKeyIndex = finiteNumber(saved.baseKeyIndex);
  const baseBpm = finiteNumber(saved.baseBpm);
  const isMinor = typeof saved.isMinor === 'boolean' ? saved.isMinor : undefined;
  const source = typeof saved.source === 'string' ? saved.source : undefined;
  if (baseKeyIndex === undefined && baseBpm === undefined && isMinor === undefined && source === undefined) return null;

  return {
    key: baseKeyIndex === undefined ? null : keyNameFromIndex(baseKeyIndex, isMinor ?? false),
    bpm: baseBpm ?? null,
    baseKeyIndex,
    isMinor,
    source,
  };
}

/** Persists detected or manual key/BPM metadata to `localStorage`. */
export function writeCachedKeyBpm(idOrPath: number | string, entry: KeyBpmCachePayload): void {
  try {
    localStorage.setItem(keyBpmCacheKey(idOrPath), JSON.stringify(entry));
  } catch {
    // Ignore localStorage quota/private-mode errors
  }
}
