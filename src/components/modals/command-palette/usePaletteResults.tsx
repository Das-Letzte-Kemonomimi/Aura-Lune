import { useEffect, useMemo, useState } from 'react';
import { Disc, Music } from '../../ui/icons';
import { invoke } from '../../../api/ipc';
import type { LibraryTrackPage, TrackRecord } from '../../../types/library';
import type { CommandItem } from './commandItem';
import type { CommandPaletteModalProps } from '../CommandPaletteModal';

interface PaletteResultsOptions
  extends Pick<
    CommandPaletteModalProps,
    'albums' | 'onClose' | 'onPlayTrack' | 'onAddToQueue' | 'onSelectTab'
  > {
  query: string;
  systemActions: CommandItem[];
}

/** What the palette lists for a query: matching commands, tracks and albums. */
export function usePaletteResults({
  query,
  systemActions,
  albums,
  onClose,
  onPlayTrack,
  onAddToQueue,
  onSelectTab,
}: PaletteResultsOptions): CommandItem[] {
  const [tracks, setTracks] = useState<TrackRecord[]>([]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setTracks([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      invoke<LibraryTrackPage | undefined>('query_library_tracks', {
        query: {
          search: trimmed,
          sort_field: 'default',
          sort_order: 'asc',
          page: 1,
          page_size: 20,
        },
      })
        .then((res) => {
          if (!cancelled && res && Array.isArray(res.tracks)) {
            setTracks(res.tracks);
          }
        })
        .catch(() => {
          if (!cancelled) setTracks([]);
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  return useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return systemActions;
    }

    const results: CommandItem[] = [];

    // 1. System actions matching the query
    for (const act of systemActions) {
      if (
        act.title.toLowerCase().includes(q) ||
        act.subtitle?.toLowerCase().includes(q) ||
        act.keywords?.toLowerCase().includes(q)
      ) {
        results.push(act);
      }
    }

    // 2. Library tracks, already matched by the database
    for (const t of tracks) {
      results.push({
        id: `track-${t.id}`,
        type: 'track',
        title: t.title,
        subtitle: `${t.artist}${t.album_artist ? ` • ${t.album_artist}` : ''}`,
        icon: <Music size={18} />,
        badge: t.format?.toUpperCase(),
        onExecute: () => {
          onPlayTrack(t);
          onClose();
        },
        onSecondaryExecute: onAddToQueue
          ? () => {
              onAddToQueue(t);
              onClose();
            }
          : undefined,
      });
      if (results.length >= 35) break;
    }

    // 3. Albums
    for (const a of albums) {
      if (
        a.title.toLowerCase().includes(q) ||
        a.album_artist.toLowerCase().includes(q)
      ) {
        results.push({
          id: `album-${a.id}`,
          type: 'album',
          title: a.title,
          subtitle: a.album_artist,
          icon: <Disc size={18} />,
          badge: a.year ? a.year.toString() : 'Album',
          onExecute: () => {
            onSelectTab('library');
            onClose();
          },
        });
      }
      if (results.length >= 45) break;
    }

    return results;
  }, [query, systemActions, tracks, albums, onClose, onPlayTrack, onAddToQueue, onSelectTab]);

}
