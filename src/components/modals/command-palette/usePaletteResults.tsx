import { useEffect, useState } from 'react';
import { Disc, Music } from '../../ui/icons';
import { invoke } from '../../../api/ipc';
import type { AlbumRecord, LibraryTrackPage, TrackRecord } from '../../../types/library';
import type { CommandItem } from './commandItem';

const SEARCH_DEBOUNCE_MS = 120;
const MAX_RESULTS = 45;
/** Commands and tracks stop here, so a short query still shows albums. */
const MAX_BEFORE_ALBUMS = 35;

/** The library tracks the database finds for a query. */
function useTrackSearch(search: string): TrackRecord[] {
  const [tracks, setTracks] = useState<TrackRecord[]>([]);
  useEffect(() => {
    if (!search) {
      setTracks([]);
      return;
    }
    let cancelled = false;
    const show = (found: TrackRecord[]) => {
      if (!cancelled) setTracks(found);
    };
    const timer = setTimeout(() => {
      const query = { search, sort_field: 'default', sort_order: 'asc', page: 1, page_size: 20 };
      invoke<LibraryTrackPage>('query_library_tracks', { query }).then(
        (page) => show(page.tracks),
        () => show([]),
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [search]);
  return tracks;
}

interface PaletteResultsOptions {
  query: string;
  commands: CommandItem[];
  albums: AlbumRecord[];
  onPlayTrack: (track: TrackRecord) => void;
  onAddToQueue: (track: TrackRecord) => void;
  onOpenLibrary: () => void;
}

/** What the palette lists for a query: matching commands, tracks and albums. */
export function usePaletteResults(options: PaletteResultsOptions): CommandItem[] {
  const { commands, albums, onPlayTrack, onAddToQueue, onOpenLibrary } = options;
  const search = options.query.trim();
  const tracks = useTrackSearch(search);
  if (!search) return commands;

  const q = search.toLowerCase();
  const matches = (...texts: (string | undefined)[]) => texts.some((text) => text?.toLowerCase().includes(q));

  const commandsAndTracks = [
    ...commands.filter((item) => matches(item.title, item.subtitle, item.keywords)),
    ...tracks.map((track): CommandItem => ({
      id: `track-${track.id}`,
      type: 'track',
      title: track.title,
      subtitle: [track.artist, track.album_artist].filter(Boolean).join(' · '),
      icon: <Music size={20} />,
      badge: track.format.toUpperCase(),
      run: () => onPlayTrack(track),
      runSecondary: () => onAddToQueue(track),
    })),
  ];
  return [
    ...commandsAndTracks.slice(0, MAX_BEFORE_ALBUMS),
    ...albums
      .filter((album) => matches(album.title, album.album_artist))
      .map((album): CommandItem => ({
        id: `album-${album.id}`,
        type: 'album',
        title: album.title,
        subtitle: album.album_artist,
        icon: <Disc size={20} />,
        badge: album.year ? String(album.year) : undefined,
        run: onOpenLibrary,
      })),
  ].slice(0, MAX_RESULTS);
}
