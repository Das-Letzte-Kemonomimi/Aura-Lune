import { useEffect, useMemo, useState } from 'react';
import { Disc, Music } from '../../ui/icons';
import { invoke } from '../../../api/ipc';
import type { LibraryTrackPage, TrackRecord } from '../../../types/library';
import type { CommandItem } from './commandItem';
import type { CommandPaletteModalProps } from '../CommandPaletteModal';

interface PaletteResultsOptions
  extends Pick<
    CommandPaletteModalProps,
    'tracks' | 'albums' | 'onClose' | 'onPlayTrack' | 'onAddToQueue' | 'onSelectTab'
  > {
  query: string;
  systemActions: CommandItem[];
}

/** What the palette lists for a query: matching commands, tracks and albums. */
export function usePaletteResults({
  query,
  systemActions,
  tracks,
  albums,
  onClose,
  onPlayTrack,
  onAddToQueue,
  onSelectTab,
}: PaletteResultsOptions): CommandItem[] {
  const [remoteTracks, setRemoteTracks] = useState<TrackRecord[]>([]);

  // When the full 50k track list is not loaded in JS memory, query SQLite directly.
  useEffect(() => {
    const trimmed = query.trim();
    if (tracks.length > 0 || !trimmed) {
      setRemoteTracks([]);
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
            setRemoteTracks(res.tracks);
          }
        })
        .catch(() => {
          if (!cancelled) setRemoteTracks([]);
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, tracks.length]);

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
        (act.subtitle && act.subtitle.toLowerCase().includes(q))
      ) {
        results.push(act);
      }
    }

    // 2. Library tracks (SQLite results when full tracks array is not loaded in JS)
    const candidateTracks = tracks.length > 0 ? tracks : remoteTracks;
    for (const t of candidateTracks) {
      if (
        tracks.length === 0 ||
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        (t.album_artist && t.album_artist.toLowerCase().includes(q))
      ) {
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
      }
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
  }, [query, systemActions, tracks, remoteTracks, albums, onClose, onPlayTrack, onAddToQueue, onSelectTab]);

}
