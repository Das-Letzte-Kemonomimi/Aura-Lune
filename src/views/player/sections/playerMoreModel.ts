import type { AlbumRecord, PlaybackStatus, TrackRecord } from '../../../types/player';
import { basenameOf } from '../../../utils/exportPaths';
import { isRadioStationItem, isStreamUri } from '../../../utils/radioStation';

/** Stand-in record for the stats dialog when the playing track is not in the library. */
export function trackForStats(status: PlaybackStatus, filePath: string | null, unknownArtist: string): TrackRecord {
  const current = status.current_track;
  const fallbackTitle = filePath ? basenameOf(filePath) || 'Auralune Audio Player' : 'Auralune Audio Player';
  return {
    id: current?.track_id || 0,
    title: current?.title || fallbackTitle,
    artist: current?.artist || unknownArtist,
    album_artist: current?.artist || null,
    album_id: null,
    disc_no: null,
    track_no: null,
    bit_depth: null,
    file_size: 0,
    modified_time: 0,
    path: current?.uri || filePath || '',
    duration_ms: status.duration_ms || 0,
    format: 'AUDIO',
    sample_rate: 44100,
    channels: 2,
    play_count: 0,
    last_played_at: null,
  };
}

/** Radio and other web streams have no album to find a cover for. */
export function isStreamTrack(status: PlaybackStatus, filePath: string | null): boolean {
  const current = status.current_track;
  return isRadioStationItem(current) || isStreamUri(current?.uri ?? filePath);
}

/** The album to match a cover for; a stand-in (`id: 0`) for a song whose album is not in the library. */
export function albumForCover(
  currentAlbum: AlbumRecord | null,
  track: TrackRecord | null,
  albums: readonly AlbumRecord[],
  status: PlaybackStatus,
): AlbumRecord {
  if (currentAlbum) return currentAlbum;
  const trackAlbum = track?.album_id ? albums.find((a) => a.id === track.album_id)?.title : null;
  return {
    id: 0,
    title: status.current_track?.album || trackAlbum || status.current_track?.title || track?.title || 'Unknown Album',
    album_artist: status.current_track?.artist || track?.artist || 'Unknown Artist',
    year: null,
    cover_path: null,
    release_mbid: null,
  };
}
