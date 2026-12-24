import type { ArtistIndexEntry, TrackRecord } from '../types/library';

/** Primary artists of each credited track, by track id. */
export type ArtistsByTrack = ReadonlyMap<number, readonly string[]>;

export function primaryArtistsByTrack(index: readonly ArtistIndexEntry[] | null): ArtistsByTrack {
  const byTrack = new Map<number, string[]>();
  for (const { name, primary_track_ids: trackIds } of index ?? []) {
    for (const id of trackIds) {
      const names = byTrack.get(id);
      if (names) names.push(name);
      else byTrack.set(id, [name]);
    }
  }
  return byTrack;
}

/** The artists a track is listed under. A track without credits has its raw tag. */
export function artistsOf(track: Pick<TrackRecord, 'id' | 'artist'>, byTrack?: ArtistsByTrack): readonly string[] {
  const credited = byTrack?.get(track.id);
  if (credited) return credited;
  const tag = track.artist.trim();
  return tag ? [tag] : [];
}
