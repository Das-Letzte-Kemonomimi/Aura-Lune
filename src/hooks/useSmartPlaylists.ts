import { useCallback, useEffect, useMemo, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { Translations } from '../i18n';
import type { SmartPlaylist, SmartRules } from '../types/smartPlaylist';
import { fmt } from '../utils/fmt';
import { useTauriEvent } from './useTauriEvent';
import { draftFromPlaylist, newSmartDraft, type SmartDraft } from '../views/library/sections/smartPlaylistModel';

/** The library filter value that shows one saved smart playlist. */
export type SavedSmartFilter = `saved:${number}`;

export const savedSmartFilter = (id: number): SavedSmartFilter => `saved:${id}`;

export const savedSmartPlaylistId = (filter: string): number | null =>
  filter.startsWith('saved:') ? Number(filter.slice('saved:'.length)) : null;

export interface UseSmartPlaylistsOptions {
  /** The library's current collection filter. */
  filter: string;
  /** Shows a saved playlist, or `null` to go back to all tracks. */
  onSelect: (id: number | null) => void;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

export function useSmartPlaylists({ filter, onSelect, showMessage, loc }: UseSmartPlaylistsOptions) {
  const [playlists, setPlaylists] = useState<SmartPlaylist[]>([]);
  const [draft, setDraft] = useState<SmartDraft | null>(null);

  /** Grows with each save, so that the open playlist is read again with its new rules. */
  const [revision, setRevision] = useState(0);

  const refresh = useCallback(async () => {
    try {
      setPlaylists((await invoke<SmartPlaylist[]>('list_smart_playlists')) ?? []);
    } catch (e: unknown) {
      console.warn('Failed to load smart playlists:', errorMessage(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  // Also sent after a backup was restored.
  useTauriEvent('auralune://library-tags-refreshed', () => void refresh());

  const activeId = savedSmartPlaylistId(filter);
  const active = useMemo(() => playlists.find((p) => p.id === activeId) ?? null, [activeId, playlists]);

  const openNew = useCallback(() => setDraft(newSmartDraft()), []);
  const openActive = useCallback(() => {
    if (active) setDraft(draftFromPlaylist(active));
  }, [active]);
  const close = useCallback(() => setDraft(null), []);

  /** How many tracks the rules pick right now. */
  const countMatches = useCallback(
    async (rules: SmartRules) => (await invoke<number | undefined>('count_smart_playlist_matches', { rules })) ?? 0,
    [],
  );

  /** Saves and opens the playlist. Resolves to `false` (and keeps the editor open) on failure. */
  const save = useCallback(
    async (id: number | null, name: string, rules: SmartRules): Promise<boolean> => {
      try {
        const savedId = await invoke<number>('save_smart_playlist', { id, name, rules });
        await refresh();
        setRevision((prev) => prev + 1);
        onSelect(savedId);
        setDraft(null);
        showMessage(fmt(loc.smartPlaylists.savedMsg, name.trim()));
        return true;
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
        return false;
      }
    },
    [refresh, onSelect, showMessage, loc.smartPlaylists.savedMsg, loc.common.errorPrefix],
  );

  const remove = useCallback(
    async (id: number, name: string) => {
      try {
        await invoke('delete_smart_playlist', { id });
        if (activeId === id) onSelect(null);
        setDraft(null);
        await refresh();
        showMessage(fmt(loc.smartPlaylists.deletedMsg, name));
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      }
    },
    [activeId, onSelect, refresh, showMessage, loc.smartPlaylists.deletedMsg, loc.common.errorPrefix],
  );

  return useMemo(
    () => ({ playlists, active, revision, draft, setDraft, openNew, openActive, close, countMatches, save, remove }),
    [playlists, active, revision, draft, openNew, openActive, close, countMatches, save, remove],
  );
}

export type SmartPlaylistsApi = ReturnType<typeof useSmartPlaylists>;
