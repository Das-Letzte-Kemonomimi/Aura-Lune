import { CHROMATIC_NOTES } from './harmonicMixing';

export interface KeyBpmCachePayload {
  baseKeyIndex: number;
  isMinor: boolean;
  baseBpm: number;
  source: string;
}

export interface ResolvedCachedKeyBpm {
  key: string | null;
  bpm: number | null;
  baseKeyIndex?: number;
  isMinor?: boolean;
  source?: string;
}

/** Builds the `localStorage` cache key for a track's detected/manual key and BPM. */
export function keyBpmCacheKey(idOrPath: number | string): string {
  return `auralune_track_key_bpm_${idOrPath}`;
}

/** Formats a chromatic note index (`0..11`) and mode flag into a display key string. */
export function keyNameFromIndex(index: number, isMinor: boolean): string {
  const note = CHROMATIC_NOTES[index] || 'C';
  return isMinor ? `${note}m` : `${note} Maj`;
}

/**
 * Reads cached key/BPM metadata for a track, checking the numeric `id` key first
 * and falling back to the `uri`/path key. Returns `null` on miss or invalid data.
 */
export function readCachedKeyBpm({
  id,
  uri,
}: {
  id?: number | null;
  uri?: string | null;
}): ResolvedCachedKeyBpm | null {
  const idKey = id ? keyBpmCacheKey(id) : null;
  const uriKey = uri ? keyBpmCacheKey(uri) : null;
  if (!idKey && !uriKey) return null;

  let stored: string | null = null;
  try {
    stored = (idKey && localStorage.getItem(idKey)) || (uriKey && localStorage.getItem(uriKey)) || null;
  } catch {
    return null;
  }
  if (!stored) return null;

  try {
    const parsed = JSON.parse(stored) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;

    const baseKeyIndex =
      typeof parsed.baseKeyIndex === 'number' && Number.isFinite(parsed.baseKeyIndex)
        ? parsed.baseKeyIndex
        : undefined;
    const isMinor = typeof parsed.isMinor === 'boolean' ? parsed.isMinor : undefined;
    const baseBpm =
      typeof parsed.baseBpm === 'number' && Number.isFinite(parsed.baseBpm)
        ? parsed.baseBpm
        : undefined;
    const source = typeof parsed.source === 'string' ? parsed.source : undefined;

    if (
      baseKeyIndex === undefined &&
      isMinor === undefined &&
      baseBpm === undefined &&
      source === undefined
    ) {
      return null;
    }

    return {
      key: baseKeyIndex !== undefined ? keyNameFromIndex(baseKeyIndex, Boolean(isMinor)) : null,
      bpm: baseBpm ?? null,
      ...(baseKeyIndex !== undefined ? { baseKeyIndex } : {}),
      ...(isMinor !== undefined ? { isMinor } : {}),
      ...(source !== undefined ? { source } : {}),
    };
  } catch {
    return null;
  }
}

/** Persists detected or manual key/BPM metadata to `localStorage`. */
export function writeCachedKeyBpm(idOrPath: number | string, entry: KeyBpmCachePayload): void {
  try {
    localStorage.setItem(keyBpmCacheKey(idOrPath), JSON.stringify(entry));
  } catch {
    // Ignore localStorage quota/private-mode errors
  }
}
