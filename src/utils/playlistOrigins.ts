/**
 * Which playlist each queue item was queued from. Playing a playlist builds an ordinary queue, so the
 * queue itself does not know its source; the frontend remembers the ids of the items it created.
 * An item is "from a playlist" while its id is in the map: replacing the queue with anything else
 * makes the match stop on its own, with no clean-up hooks.
 */
export interface PlaylistOrigin {
  playlistId: number;
  playlistName: string;
  /** Library track the queue item was made from. */
  trackId: number;
  /** 0-based position of the entry in the playlist; one song can appear in a playlist several times. */
  playlistIndex: number;
}

/** Queue item id → the playlist it came from. */
export type PlaylistOrigins = ReadonlyMap<string, PlaylistOrigin>;

export const NO_PLAYLIST_ORIGINS: PlaylistOrigins = new Map();

/** Restores queue item origins persisted by the frontend across app launches. */
export function parsePlaylistOrigins(raw: string): PlaylistOrigins | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;

  const origins = new Map<string, PlaylistOrigin>();
  for (const entry of parsed) {
    if (!Array.isArray(entry) || entry.length !== 2) return undefined;
    const [id, origin] = entry as [unknown, unknown];
    if (typeof id !== 'string' || id.length === 0 || !isPlaylistOrigin(origin)) return undefined;
    origins.set(id, origin);
  }
  return origins;
}

/** Serializes queue item origins without changing their item ids or playlist positions. */
export function serializePlaylistOrigins(origins: PlaylistOrigins): string {
  return JSON.stringify([...origins]);
}

/** The playlist a play action started from. */
export interface PlaylistRef {
  id: number;
  name: string;
}

/** Origins of freshly built queue items; items without a library track have none. */
export function buildPlaylistOrigins(
  playlist: PlaylistRef,
  items: readonly { id: string; track_id: number | null }[],
): Map<string, PlaylistOrigin> {
  const origins = new Map<string, PlaylistOrigin>();
  // The queue was built from the playlist in order, so an item's index in the list is its playlist index.
  items.forEach((item, playlistIndex) => {
    if (item.track_id === null) return;
    origins.set(item.id, { playlistId: playlist.id, playlistName: playlist.name, trackId: item.track_id, playlistIndex });
  });
  return origins;
}

/** `added` replaces everything (the queue was replaced) or joins what is already remembered (it was appended to). */
export function mergePlaylistOrigins(
  current: PlaylistOrigins,
  added: PlaylistOrigins,
  replace: boolean,
): PlaylistOrigins {
  if (replace) return added.size === 0 && current.size === 0 ? current : added;
  if (added.size === 0) return current;
  return new Map([...current, ...added]);
}

/** The playlist the queue item came from, or `null` for any other item (or no item). */
export function playlistOriginOf(
  origins: PlaylistOrigins | undefined,
  queueItemId: string | null | undefined,
): PlaylistOrigin | null {
  if (!origins || !queueItemId) return null;
  return origins.get(queueItemId) ?? null;
}

/**
 * Applies the removal of entry `entryIndex` of `playlistId`: forgets the queue item made from it and moves
 * the later entries of that playlist down by one. Returns `origins` itself when nothing was affected.
 */
export function withoutPlaylistEntry(origins: PlaylistOrigins, playlistId: number, entryIndex: number): PlaylistOrigins {
  let next: Map<string, PlaylistOrigin> | null = null;
  for (const [id, origin] of origins) {
    if (origin.playlistId !== playlistId || origin.playlistIndex < entryIndex) continue;
    next ??= new Map(origins);
    if (origin.playlistIndex === entryIndex) next.delete(id);
    else next.set(id, { ...origin, playlistIndex: origin.playlistIndex - 1 });
  }
  return next ?? origins;
}

/** The queue items made from entry `entryIndex` of `playlistId` (what a removal of that entry forgets). */
export function originsAtPlaylistEntry(
  origins: PlaylistOrigins,
  playlistId: number,
  entryIndex: number,
): Map<string, PlaylistOrigin> {
  const found = new Map<string, PlaylistOrigin>();
  for (const [id, origin] of origins) {
    if (origin.playlistId === playlistId && origin.playlistIndex === entryIndex) found.set(id, origin);
  }
  return found;
}

/**
 * Undoes [`withoutPlaylistEntry`]: moves the entries of `playlistId` at or after `entryIndex` up by one
 * and puts `removed` (what [`originsAtPlaylistEntry`] found before the removal) back. Returns `origins`
 * itself when nothing changes.
 */
export function withPlaylistEntryRestored(
  origins: PlaylistOrigins,
  playlistId: number,
  entryIndex: number,
  removed: ReadonlyMap<string, PlaylistOrigin>,
): PlaylistOrigins {
  let next: Map<string, PlaylistOrigin> | null = null;
  for (const [id, origin] of origins) {
    if (origin.playlistId !== playlistId || origin.playlistIndex < entryIndex) continue;
    next ??= new Map(origins);
    next.set(id, { ...origin, playlistIndex: origin.playlistIndex + 1 });
  }
  if (removed.size === 0) return next ?? origins;
  next ??= new Map(origins);
  for (const [id, origin] of removed) next.set(id, origin);
  return next;
}

/** Forgets every queue item made from `playlistId`. Returns `origins` itself when none matched. */
export function withoutPlaylist(origins: PlaylistOrigins, playlistId: number): PlaylistOrigins {
  return filterOrigins(origins, (o) => o.playlistId === playlistId);
}

/** Updates `playlistName` on every origin entry matching `playlistId`. */
export function withPlaylistRenamed(
  origins: PlaylistOrigins,
  playlistId: number,
  newName: string,
): PlaylistOrigins {
  let next: Map<string, PlaylistOrigin> | null = null;
  for (const [id, origin] of origins) {
    if (origin.playlistId !== playlistId || origin.playlistName === newName) continue;
    next ??= new Map(origins);
    next.set(id, { ...origin, playlistName: newName });
  }
  return next ?? origins;
}

/**
 * Remaps `playlistIndex` for entries of `playlistId` according to the same permutation as
 * `move_playlist_tracks`. Returns `origins` itself if no entries matched or positions stayed identical.
 */
export function withPlaylistReordered(
  origins: PlaylistOrigins,
  playlistId: number,
  fromIndices: readonly number[],
  insertSlot: number,
  totalLen: number,
): PlaylistOrigins {
  if (fromIndices.length === 0 || totalLen <= 0) return origins;
  const selected = new Set(fromIndices.filter((i) => Number.isInteger(i) && i >= 0 && i < totalLen));
  if (selected.size === 0) return origins;

  const clampedSlot = Math.max(0, Math.min(totalLen, insertSlot));
  const sortedMoved = [...selected].sort((a, b) => a - b);
  const beforeSlot = sortedMoved.filter((i) => i < clampedSlot).length;
  const target = clampedSlot - beforeSlot;

  const remaining: number[] = [];
  for (let i = 0; i < totalLen; i++) {
    if (!selected.has(i)) remaining.push(i);
  }
  const newOrder = [...remaining.slice(0, target), ...sortedMoved, ...remaining.slice(target)];
  const oldToNew = new Map<number, number>();
  newOrder.forEach((oldIdx, newIdx) => oldToNew.set(oldIdx, newIdx));

  let next: Map<string, PlaylistOrigin> | null = null;
  for (const [id, origin] of origins) {
    if (origin.playlistId !== playlistId) continue;
    const mapped = oldToNew.get(origin.playlistIndex);
    if (mapped === undefined || mapped === origin.playlistIndex) continue;
    next ??= new Map(origins);
    next.set(id, { ...origin, playlistIndex: mapped });
  }
  return next ?? origins;
}

/**
 * Applies a batch removal of `entryIndices` on `playlistId`: drops removed entries and shifts
 * surviving entries down to contiguous `0..n` indices.
 */
export function withoutPlaylistEntries(
  origins: PlaylistOrigins,
  playlistId: number,
  entryIndices: readonly number[],
): PlaylistOrigins {
  if (entryIndices.length === 0) return origins;
  const dropped = new Set(entryIndices);
  const sortedDropped = [...dropped].sort((a, b) => a - b);

  let next: Map<string, PlaylistOrigin> | null = null;
  for (const [id, origin] of origins) {
    if (origin.playlistId !== playlistId) continue;
    if (dropped.has(origin.playlistIndex)) {
      next ??= new Map(origins);
      next.delete(id);
      continue;
    }
    let shift = 0;
    for (const d of sortedDropped) {
      if (d < origin.playlistIndex) shift += 1;
      else break;
    }
    if (shift > 0) {
      next ??= new Map(origins);
      next.set(id, { ...origin, playlistIndex: origin.playlistIndex - shift });
    }
  }
  return next ?? origins;
}

/** Builds queue item origins for a shuffled playlist while preserving original `playlistIndex`. */
export function buildShuffledPlaylistOrigins(
  playlist: PlaylistRef,
  items: readonly { id: string; trackId: number | null; originalIndex: number }[],
): Map<string, PlaylistOrigin> {
  const origins = new Map<string, PlaylistOrigin>();
  for (const item of items) {
    if (item.trackId === null) continue;
    origins.set(item.id, {
      playlistId: playlist.id,
      playlistName: playlist.name,
      trackId: item.trackId,
      playlistIndex: item.originalIndex,
    });
  }
  return origins;
}

function filterOrigins(origins: PlaylistOrigins, drop: (origin: PlaylistOrigin) => boolean): PlaylistOrigins {
  let next: Map<string, PlaylistOrigin> | null = null;
  for (const [id, origin] of origins) {
    if (!drop(origin)) continue;
    next ??= new Map(origins);
    next.delete(id);
  }
  return next ?? origins;
}

function isPlaylistOrigin(value: unknown): value is PlaylistOrigin {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const origin = value as Record<string, unknown>;
  return (
    Number.isSafeInteger(origin.playlistId) &&
    typeof origin.playlistName === 'string' &&
    Number.isSafeInteger(origin.trackId) &&
    Number.isSafeInteger(origin.playlistIndex) &&
    Number(origin.playlistIndex) >= 0
  );
}
