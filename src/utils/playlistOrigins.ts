import { isRecord } from './json';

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
    const [id, origin]: unknown[] = entry;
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
  /** The playlist position of each item, where the queue is not in playlist order (shuffled). */
  playlistIndexes?: readonly number[],
): Map<string, PlaylistOrigin> {
  const origins = new Map<string, PlaylistOrigin>();
  items.forEach(({ id, track_id: trackId }, index) => {
    if (trackId === null) return;
    const playlistIndex = playlistIndexes ? playlistIndexes[index] : index;
    origins.set(id, { playlistId: playlist.id, playlistName: playlist.name, trackId, playlistIndex });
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
 * Applies `change` to every origin from `playlistId`; `null` forgets it. Returns `origins` itself
 * when nothing changed.
 */
function changePlaylist(
  origins: PlaylistOrigins,
  playlistId: number,
  change: (origin: PlaylistOrigin) => PlaylistOrigin | null,
): PlaylistOrigins {
  const next = new Map(origins);
  let hasChanged = false;
  for (const [id, origin] of origins) {
    if (origin.playlistId !== playlistId) continue;
    const changed = change(origin);
    if (changed === origin) continue;
    hasChanged = true;
    if (changed) next.set(id, changed);
    else next.delete(id);
  }
  return hasChanged ? next : origins;
}

const movedTo = (origin: PlaylistOrigin, playlistIndex: number): PlaylistOrigin =>
  playlistIndex === origin.playlistIndex ? origin : { ...origin, playlistIndex };

/** Applies the removal of `entryIndices`: forgets the queue items made from them and closes the gaps. */
export function withoutPlaylistEntries(
  origins: PlaylistOrigins,
  playlistId: number,
  entryIndices: readonly number[],
): PlaylistOrigins {
  const dropped = new Set(entryIndices);
  return changePlaylist(origins, playlistId, (origin) => {
    if (dropped.has(origin.playlistIndex)) return null;
    const removedBefore = [...dropped].filter((index) => index < origin.playlistIndex).length;
    return movedTo(origin, origin.playlistIndex - removedBefore);
  });
}

/** The queue items made from entry `entryIndex` of `playlistId` (what a removal of that entry forgets). */
export function originsAtPlaylistEntry(
  origins: PlaylistOrigins,
  playlistId: number,
  entryIndex: number,
): Map<string, PlaylistOrigin> {
  return new Map(
    [...origins].filter(([, origin]) => origin.playlistId === playlistId && origin.playlistIndex === entryIndex),
  );
}

/**
 * Undoes [`withoutPlaylistEntries`] for one entry: moves the entries at or after `entryIndex` up by one
 * and puts `removed` (what [`originsAtPlaylistEntry`] found before the removal) back.
 */
export function withPlaylistEntryRestored(
  origins: PlaylistOrigins,
  playlistId: number,
  entryIndex: number,
  removed: ReadonlyMap<string, PlaylistOrigin>,
): PlaylistOrigins {
  const shifted = changePlaylist(origins, playlistId, (origin) =>
    origin.playlistIndex >= entryIndex ? movedTo(origin, origin.playlistIndex + 1) : origin,
  );
  return removed.size === 0 ? shifted : new Map([...shifted, ...removed]);
}

/** Forgets every queue item made from `playlistId`. */
export function withoutPlaylist(origins: PlaylistOrigins, playlistId: number): PlaylistOrigins {
  return changePlaylist(origins, playlistId, () => null);
}

export function withPlaylistRenamed(origins: PlaylistOrigins, playlistId: number, newName: string): PlaylistOrigins {
  return changePlaylist(origins, playlistId, (origin) =>
    origin.playlistName === newName ? origin : { ...origin, playlistName: newName },
  );
}

/** Applies a move of `fromIndices` to before `insertSlot`, as `move_playlist_tracks` does it. */
export function withPlaylistReordered(
  origins: PlaylistOrigins,
  playlistId: number,
  fromIndices: readonly number[],
  insertSlot: number,
  totalLen: number,
): PlaylistOrigins {
  const moving = new Set(fromIndices);
  const entries = Array.from({ length: totalLen }, (_, index) => index);
  const stays = (index: number) => !moving.has(index);
  const order = [
    ...entries.slice(0, Math.max(0, insertSlot)).filter(stays),
    ...entries.filter((index) => moving.has(index)),
    ...entries.slice(Math.max(0, insertSlot)).filter(stays),
  ];
  const newIndexes = new Map(order.map((oldIndex, newIndex) => [oldIndex, newIndex]));
  return changePlaylist(origins, playlistId, (origin) =>
    movedTo(origin, newIndexes.get(origin.playlistIndex) ?? origin.playlistIndex),
  );
}

function isPlaylistOrigin(value: unknown): value is PlaylistOrigin {
  return (
    isRecord(value) &&
    Number.isSafeInteger(value.playlistId) &&
    typeof value.playlistName === 'string' &&
    Number.isSafeInteger(value.trackId) &&
    Number.isSafeInteger(value.playlistIndex) &&
    Number(value.playlistIndex) >= 0
  );
}
