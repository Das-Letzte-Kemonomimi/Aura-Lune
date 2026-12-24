import type { TrackRecord } from '../types/library';

/** Primary artists of each credited track, by track id. */
export type ArtistsByTrack = ReadonlyMap<number, readonly string[]>;

/** The artists a track is listed under. A track without credits has its raw tag. */
export function artistsOf(track: Pick<TrackRecord, 'id' | 'artist'>, byTrack?: ArtistsByTrack): readonly string[] {
  const credited = byTrack?.get(track.id);
  if (credited) return credited;
  const tag = track.artist.trim();
  return tag ? [tag] : [];
}
