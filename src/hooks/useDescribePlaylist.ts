import { useCallback, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { announcePlaylistsChanged } from '../state/describePlaylist';
import type { DescribedPlaylist } from '../types/discovery';

/** Longest playlist name taken from a description. */
const NAME_LENGTH = 60;

/** Finds songs for a description, then plays them or saves them as a playlist. */
export function useDescribePlaylist() {
  const [description, setDescription] = useState('');
  const [result, setResult] = useState<DescribedPlaylist | null>(null);
  /** The description the result belongs to: the field may have been edited since. */
  const [asked, setAsked] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const find = useCallback(async () => {
    const text = description.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await invoke<DescribedPlaylist>('describe_playlist', { description: text }));
      setAsked(text);
      setSaved(false);
    } catch (e: unknown) {
      setResult(null);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, [description, busy]);

  /** Replaces the queue with the found songs. `true` when they are playing. */
  const play = useCallback(async () => {
    if (!result?.tracks.length) return false;
    setError(null);
    try {
      await invoke('set_queue', { items: result.tracks, startIndex: 0 });
      return true;
    } catch (e: unknown) {
      setError(errorMessage(e));
      return false;
    }
  }, [result]);

  /** Saves the found songs as a playlist and returns its name, or `null` if that failed. */
  const save = useCallback(async () => {
    const trackIds = result?.tracks.flatMap((item) => item.track_id ?? []) ?? [];
    if (!trackIds.length) return null;
    const name = asked.slice(0, NAME_LENGTH);
    setError(null);
    try {
      await invoke('create_playlist_from_tracks', { name, trackIds });
      setSaved(true);
      announcePlaylistsChanged();
      return name;
    } catch (e: unknown) {
      setError(errorMessage(e));
      return null;
    }
  }, [result, asked]);

  return { description, setDescription, result, busy, saved, error, find, play, save };
}
