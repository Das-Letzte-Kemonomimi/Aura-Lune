import { errorMessage, invoke } from '../api/ipc';
import type { Translations } from '../i18n';
import type { TrackRecord } from '../types/library';
import type { Playlist } from '../types/playlist';
import { useStableCallback } from './useStableCallback';
import type { useLibraryPlaybackActions } from './useLibraryPlaybackActions';

type LibraryActions = ReturnType<typeof useLibraryPlaybackActions>;

export interface UsePlaylistPlaybackOptions {
  playTracks: LibraryActions['handlePlayLibraryTrack'];
  shuffleTracks: LibraryActions['handleShuffleAll'];
  addUrisToQueue: (uris: string[]) => Promise<void>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/** Plays, shuffles or queues a whole playlist straight from its card, without opening it. */
export function usePlaylistPlayback({
  playTracks,
  shuffleTracks,
  addUrisToQueue,
  showMessage,
  loc,
}: UsePlaylistPlaybackOptions) {
  const withTracks = async (playlist: Playlist, run: (tracks: TrackRecord[]) => unknown) => {
    try {
      const tracks = await invoke<TrackRecord[]>('get_playlist_tracks', { playlistId: playlist.id });
      if (tracks.length === 0) {
        showMessage(loc.playlists.empty, true);
        return;
      }
      await run(tracks);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  };

  const playPlaylist = useStableCallback((playlist: Playlist) =>
    withTracks(playlist, (tracks) => playTracks(tracks[0], tracks, playlist, 0)),
  );
  const shufflePlaylist = useStableCallback((playlist: Playlist) =>
    withTracks(playlist, (tracks) => shuffleTracks(tracks, playlist)),
  );
  const addPlaylistToQueue = useStableCallback((playlist: Playlist) =>
    withTracks(playlist, (tracks) => addUrisToQueue(tracks.map((t) => t.path))),
  );

  return { playPlaylist, shufflePlaylist, addPlaylistToQueue };
}
