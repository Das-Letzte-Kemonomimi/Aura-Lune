import { useMemo, useState } from 'react';
import { ListMusic, Pin, Plus, Search, X } from '../ui/icons';
import type { Translations } from '../../i18n';
import type { AlbumRecord } from '../../types/library';
import type { Playlist } from '../../types/playlist';
import { fmt } from '../../utils/fmt';
import { formatAlbumDuration } from '../../utils/timeFormat';
import { PlaylistMosaicCover } from '../playlists/PlaylistMosaicCover';
import { Button, EmptyState, IconButton, ScrollList, TextField } from '../ui';

export interface PlaylistPickerProps {
  /** The songs to add. */
  trackIds: number[];
  playlists: Playlist[];
  albums: AlbumRecord[];
  /** Both resolve to `false` when the songs were not added; the picker then stays open for another try. */
  onSelectPlaylist: (playlistId: number, trackIds: number[]) => Promise<boolean>;
  onCreateAndAdd: (name: string, trackIds: number[]) => Promise<boolean>;
  /** The songs are in. */
  onAdded: () => void;
  loc: Translations;
}

/** The list of playlists to add songs to, and a field that creates a new one with them. */
export function PlaylistPicker({ trackIds, playlists, albums, onSelectPlaylist, onCreateAndAdd, onAdded, loc }: PlaylistPickerProps) {
  const [search, setSearch] = useState('');
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  const albumsById = useMemo(() => new Map(albums.map((a) => [a.id, a])), [albums]);

  const q = search.trim().toLowerCase();
  const found = playlists.filter((pl) => pl.name.toLowerCase().includes(q) || pl.description.toLowerCase().includes(q));

  const create = async () => {
    const name = newName.trim();
    if (!name || creating) return;
    setCreating(true);
    try {
      if (await onCreateAndAdd(name, trackIds)) onAdded();
    } finally {
      setCreating(false);
    }
  };

  const addTo = async (playlistId: number) => {
    if (await onSelectPlaylist(playlistId, trackIds)) onAdded();
  };

  return (
    <>
      <div className="flex items-center gap-2">
        <TextField
          aria-label={loc.playlists.quickCreatePlaceholder}
          placeholder={loc.playlists.quickCreatePlaceholder}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void create()}
          className="flex-1"
        />
        <Button disabled={!newName.trim()} busy={creating} onClick={() => void create()}>
          <Plus /> {loc.playlists.createAndAdd}
        </Button>
      </div>

      {playlists.length > 6 && (
        <TextField
          icon={<Search size={16} />}
          aria-label={loc.playlists.searchPlaylists}
          placeholder={loc.playlists.searchPlaylists}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          endAction={
            search && (
              <IconButton size="xs" label={loc.common.clear} onClick={() => setSearch('')}>
                <X />
              </IconButton>
            )
          }
        />
      )}

      {playlists.length === 0 && (
        <EmptyState icon={<ListMusic />} title={loc.playlists.noneYet} description={loc.playlists.noneYetHint} />
      )}
      {playlists.length > 0 && found.length === 0 && (
        <EmptyState icon={<Search />} title={fmt(loc.playlists.noMatchingPlaylists, search.trim())} />
      )}
      {found.length > 0 && (
        <ScrollList className="flex max-h-72 min-h-32 flex-col gap-1">
          {found.map((pl) => (
            <button
              key={pl.id}
              type="button"
              data-stationary
              onClick={() => void addTo(pl.id)}
              className="flex w-full shrink-0 items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-surface-hover focus-visible:-outline-offset-2"
            >
              <PlaylistMosaicCover
                size="sm"
                coverUrls={pl.cover_urls}
                coverAlbumIds={pl.cover_album_ids}
                customCoverUrl={pl.custom_cover_url}
                albumsById={albumsById}
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  {pl.pinned && <Pin size={16} className="shrink-0 text-accent-amber" />}
                  <span className="truncate text-sm font-semibold text-fg">{pl.name}</span>
                </span>
                <span className="block text-xs text-fg-muted tabular-nums">
                  {[`${pl.track_count} ${loc.library.tracks}`, formatAlbumDuration(pl.total_duration_ms)].filter(Boolean).join(' · ')}
                </span>
              </span>
            </button>
          ))}
        </ScrollList>
      )}
    </>
  );
}
