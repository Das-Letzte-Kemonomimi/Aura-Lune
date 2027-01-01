import { useCallback, useEffect, useState } from 'react';
import { invoke, logFailure } from '../api/ipc';
import type { SmartPlaylist, SmartRules } from '../types/smartPlaylist';
import { fmt } from '../utils/fmt';
import { useAttempt, type Messenger } from './useAttempt';
import { useShallowMemo } from './useShallowMemo';
import { useStableCallback } from './useStableCallback';
import { useTauriEvent } from './useTauriEvent';
import { draftFromPlaylist, newSmartDraft, type SmartDraft } from '../views/library/sections/smartPlaylistModel';

/** The library filter value that shows one saved smart playlist. */
export type SavedSmartFilter = `saved:${number}`;

export const savedSmartFilter = (id: number): SavedSmartFilter => `saved:${id}`;

export const savedSmartPlaylistId = (filter: string): number | null =>
  filter.startsWith('saved:') ? Number(filter.slice('saved:'.length)) : null;

export interface UseSmartPlaylistsOptions extends Messenger {
  /** The library's current collection filter. */
  filter: string;
  /** Shows a saved playlist, or `null` to go back to all tracks. */
  onSelect: (id: number | null) => void;
}

export function useSmartPlaylists({ filter, onSelect, showMessage, loc }: UseSmartPlaylistsOptions) {
  const attempt = useAttempt({ showMessage, loc });
  const [playlists, setPlaylists] = useState<SmartPlaylist[]>([]);
  const [draft, setDraft] = useState<SmartDraft | null>(null);

  /** Grows with each save, so that the open playlist is read again with its new rules. */
  const [revision, setRevision] = useState(0);

  const refresh = useCallback(
    () =>
      invoke<SmartPlaylist[]>('list_smart_playlists').then(setPlaylists, logFailure('Failed to load smart playlists')),
    [],
  );
  useEffect(() => void refresh(), [refresh]);
  // Also sent after a backup was restored.
  useTauriEvent('auralune://library-tags-refreshed', () => void refresh());

  const activeId = savedSmartPlaylistId(filter);
  const active = playlists.find((p) => p.id === activeId) ?? null;

  const openNew = useCallback(() => setDraft(newSmartDraft()), []);
  const openActive = useStableCallback(() => {
    if (active) setDraft(draftFromPlaylist(active));
  });
  const close = useCallback(() => setDraft(null), []);

  /** How many tracks the rules pick right now. */
  const countMatches = useCallback(
    (rules: SmartRules) => invoke<number>('count_smart_playlist_matches', { rules }),
    [],
  );

  /** Saves and opens the playlist. Resolves to `false` (and keeps the editor open) on failure. */
  const save = useStableCallback((id: number | null, name: string, rules: SmartRules) =>
    attempt(async () => {
      const savedId = await invoke<number>('save_smart_playlist', { id, name, rules });
      await refresh();
      setRevision((prev) => prev + 1);
      onSelect(savedId);
      setDraft(null);
      showMessage(fmt(loc.smartPlaylists.savedMsg, name.trim()));
    }),
  );

  const remove = useStableCallback(async (id: number, name: string) => {
    await attempt(async () => {
      await invoke('delete_smart_playlist', { id });
      if (activeId === id) onSelect(null);
      setDraft(null);
      await refresh();
      showMessage(fmt(loc.smartPlaylists.deletedMsg, name));
    });
  });

  return useShallowMemo({
    playlists, active, revision, draft, setDraft, openNew, openActive, close, countMatches, save, remove,
  });
}

export type SmartPlaylistsApi = ReturnType<typeof useSmartPlaylists>;
