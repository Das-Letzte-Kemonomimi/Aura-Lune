import { useCallback, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { ServerPlaylist, ServerTrackState } from '../types/integrations';

/** Providers whose server accepts changes (favorites, ratings, playlist edits). */
const SERVER_SYNC_PROVIDERS: ReadonlySet<string> = new Set(['navidrome', 'jellyfin']);

export const canSyncProvider = (providerId: string): boolean => SERVER_SYNC_PROVIDERS.has(providerId);

/** Rename and delete for one server playlist. Both return whether the server accepted. */
export function useServerPlaylist(providerId: string, playlistId: string, showMessage?: (msg: string, isError?: boolean) => void) {
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    try {
      await action();
      return true;
    } catch (e: unknown) {
      showMessage?.(errorMessage(e), true);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const rename = (name: string) => run(() => invoke('server_rename_playlist', { providerId, playlistId, name }));
  const remove = () => run(() => invoke('server_delete_playlist', { providerId, playlistId }));

  return { busy, rename, remove };
}

/**
 * What the server menu of one track shows and does. Nothing is fetched until `load` runs, so a
 * long track list costs no requests.
 */
export function useServerTrack(providerId: string, trackId: string) {
  const [state, setState] = useState<ServerTrackState | null>(null);
  const [playlists, setPlaylists] = useState<ServerPlaylist[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Runs one request; reports a failure in the menu and returns whether it worked. */
  const run = useCallback(async (action: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (e: unknown) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const load = useCallback(
    () =>
      run(async () => {
        const [nextState, nextPlaylists] = await Promise.all([
          invoke<ServerTrackState>('server_track_state', { providerId, trackId }),
          invoke<ServerPlaylist[]>('server_playlists', { providerId }),
        ]);
        setState(nextState);
        setPlaylists(nextPlaylists);
      }),
    [providerId, trackId, run],
  );

  const setFavorite = (favorite: boolean) =>
    run(async () => {
      await invoke('server_set_favorite', { providerId, trackId, favorite });
      setState((s) => s && { ...s, favorite });
    });

  const setRating = (rating: number) =>
    run(async () => {
      await invoke('server_set_rating', { providerId, trackId, rating });
      setState((s) => s && { ...s, rating });
    });

  const addToPlaylist = (playlistId: string) =>
    run(() => invoke('server_add_to_playlist', { providerId, playlistId, trackIds: [trackId] }));

  const createPlaylist = (name: string) =>
    run(() => invoke('server_create_playlist', { providerId, name, trackIds: [trackId] }));

  const removeFromPlaylist = (playlistId: string, index: number) =>
    run(() => invoke('server_remove_from_playlist', { providerId, playlistId, index, trackId }));

  return { state, playlists, busy, error, load, setFavorite, setRating, addToPlaylist, createPlaylist, removeFromPlaylist };
}
