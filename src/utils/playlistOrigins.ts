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
