import { useCallback, useEffect, useMemo, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { Translations } from '../i18n';
import type { TrackRecord } from '../types/library';
import type { SmartPlaylist, SmartRules } from '../types/smartPlaylist';
import { fmt } from '../utils/fmt';
import { draftFromPlaylist, newSmartDraft, type SmartDraft } from '../views/library/sections/smartPlaylistModel';

/** The library filter value that shows one saved smart playlist. */
export type SavedSmartFilter = `saved:${number}`;

export const savedSmartFilter = (id: number): SavedSmartFilter => `saved:${id}`;

export const savedSmartPlaylistId = (filter: string): number | null =>
  filter.startsWith('saved:') ? Number(filter.slice('saved:'.length)) : null;

const NOTHING_YET: ReadonlyMap<number, number> = new Map();

export interface UseSmartPlaylistsOptions {
  /** The library; the open smart playlist is matched again whenever it changes. */
  tracks: TrackRecord[];
  /** The library's current collection filter. */
  filter: string;
  /** Shows a saved playlist, or `null` to go back to all tracks. */
  onSelect: (id: number | null) => void;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

export function useSmartPlaylists({ tracks, filter, onSelect, showMessage, loc }: UseSmartPlaylistsOptions) {
  const [playlists, setPlaylists] = useState<SmartPlaylist[]>([]);
  const [draft, setDraft] = useState<SmartDraft | null>(null);
  const [match, setMatch] = useState<{ rules: SmartRules; rank: ReadonlyMap<number, number> } | null>(null);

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

  const activeId = savedSmartPlaylistId(filter);
  const active = useMemo(() => playlists.find((p) => p.id === activeId) ?? null, [activeId, playlists]);
  const activeRules = active?.rules ?? null;

  useEffect(() => {
    if (!activeRules) return;
    let cancelled = false;
    invoke<number[]>('match_smart_playlist', { rules: activeRules })
      .then((ids) => {
        if (!cancelled) setMatch({ rules: activeRules, rank: new Map((ids ?? []).map((id, index) => [id, index])) });
      })
      .catch((e: unknown) => {
        if (!cancelled) showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRules, tracks, showMessage, loc.common.errorPrefix]);

  /** Track id to position in the open smart playlist; `null` when none is open. */
  const rank = activeId === null ? null : match && match.rules === activeRules ? match.rank : NOTHING_YET;

  const openNew = useCallback(() => setDraft(newSmartDraft()), []);
  const openActive = useCallback(() => {
    if (active) setDraft(draftFromPlaylist(active));
  }, [active]);
  const close = useCallback(() => setDraft(null), []);

  /** How many tracks the rules pick right now. */
  const countMatches = useCallback(
    async (rules: SmartRules) => (await invoke<number[]>('match_smart_playlist', { rules }))?.length ?? 0,
    [],
  );

  /** Saves and opens the playlist. Resolves to `false` (and keeps the editor open) on failure. */
  const save = useCallback(
    async (id: number | null, name: string, rules: SmartRules): Promise<boolean> => {
      try {
        const savedId = await invoke<number>('save_smart_playlist', { id, name, rules });
        await refresh();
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
    () => ({ playlists, active, rank, draft, setDraft, openNew, openActive, close, countMatches, save, remove }),
    [playlists, active, rank, draft, openNew, openActive, close, countMatches, save, remove],
  );
}

export type SmartPlaylistsApi = ReturnType<typeof useSmartPlaylists>;
