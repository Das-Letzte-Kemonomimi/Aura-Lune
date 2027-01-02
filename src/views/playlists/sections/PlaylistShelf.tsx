import { useState } from 'react';
import { PlaylistMosaicCover } from '../../../components/playlists/PlaylistMosaicCover';
import { Button, EqBars, IconButton, MenuDivider, MenuItem, PageHeader, Popover, ScrollList, ScrollRow, Select, TextField } from '../../../components/ui';
import {
  Copy,
  Download,
  Edit2,
  LayoutGrid,
  ListFilter,
  ListMusic,
  Pin,
  PinOff,
  Play,
  Plus,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
  Upload,
  X,
} from '../../../components/ui/icons';
import { parseBoolean, parseOneOf, usePersistedState } from '../../../hooks/usePersistedState';
import type { Translations } from '../../../i18n';
import { requestDescribePlaylist } from '../../../state/describePlaylist';
import type { AlbumRecord } from '../../../types/library';
import type { Playlist } from '../../../types/playlist';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { formatAlbumDuration } from '../../../utils/timeFormat';
import { filterAndSortPlaylists, type PlaylistSortField } from '../playlistModel';

const SORT_FIELDS = ['updated', 'name', 'tracks', 'duration', 'created'] as const;

interface PlaylistShelfProps {
  loc: Translations;
  playlists: readonly Playlist[];
  albumsById: ReadonlyMap<number, AlbumRecord>;
  selectedId: number | null;
  playingId: number | null;
  onOpen: (playlist: Playlist) => void;
  onPlay: (playlist: Playlist) => void;
  onShuffle: (playlist: Playlist) => void;
  onAddToQueue: (playlist: Playlist) => void;
  onTogglePin: (playlist: Playlist) => void;
  onEdit: (playlist: Playlist) => void;
  onDuplicate: (playlist: Playlist) => void;
  onExportM3u8: (playlist: Playlist) => void;
  onRequestDelete: (playlist: Playlist) => void;
  onCreate: () => void;
  onCreateSmart: () => void;
  onImportM3u8: () => void;
}

interface ShelfMenu {
  playlist: Playlist;
  anchor: DOMRect;
}

/**
 * All playlists as record sleeves: one row that scrolls sideways, or every one of them in a grid.
 * A right-click (or the menu key) on a sleeve acts on that playlist without opening it.
 */
export function PlaylistShelf(props: PlaylistShelfProps) {
  const { loc, playlists, albumsById, selectedId, playingId, onOpen } = props;
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = usePersistedState('auralune_playlists_show_all', false, { parse: parseBoolean });
  const [sortField, setSortField] = usePersistedState<PlaylistSortField>('auralune_playlists_sort_field', 'updated', {
    parse: parseOneOf(SORT_FIELDS),
  });
  const [newOpen, setNewOpen] = useState(false);
  const [menu, setMenu] = useState<ShelfMenu | null>(null);
  const visible = filterAndSortPlaylists(playlists, search, sortField);
  const sum = (key: 'track_count' | 'total_duration_ms') => playlists.reduce((total, playlist) => total + playlist[key], 0);

  // With no playlist open the shelf turns into a gallery of large covers.
  const gallery = selectedId === null;

  const sleeves = visible.map((playlist) => (
    <button
      key={playlist.id}
      type="button"
      data-stationary
      aria-current={playlist.id === selectedId || undefined}
      aria-label={playlist.name}
      onClick={() => onOpen(playlist)}
      onContextMenu={(e) => {
        e.preventDefault();
        // Focus the sleeve before opening so Escape/Tab returns focus to this sleeve, not whatever had focus earlier.
        e.currentTarget.focus({ preventScroll: true });
        const box = e.currentTarget.getBoundingClientRect();
        // The menu key reports no pointer position: open at the sleeve itself.
        const atPointer = e.clientX > 0 || e.clientY > 0;
        setMenu({ playlist, anchor: atPointer ? new DOMRect(e.clientX, e.clientY, 0, 0) : box });
      }}
      className={cn(
        'group rounded-xl border border-line bg-black/25 text-left hover:bg-tint aria-current:border-accent-purple aria-current:bg-accent-purple/30',
        gallery
          ? 'flex min-w-0 flex-col gap-3 p-3'
          : cn('flex items-center gap-5 p-2 pr-3 short:p-1.5', showAll ? 'min-w-0' : 'max-w-88 shrink-0 grow basis-58'),
      )}
    >
      {gallery ? (
        <PlaylistMosaicCover
          size="fill"
          highRes
          coverUrls={playlist.cover_urls}
          coverAlbumIds={playlist.cover_album_ids}
          customCoverUrl={playlist.custom_cover_url}
          albumsById={albumsById}
          className="rounded-lg"
        />
      ) : (
        <span className="sleeve-record size-12 short:size-8.5">
          <PlaylistMosaicCover
            size="fill"
            coverUrls={playlist.cover_urls}
            coverAlbumIds={playlist.cover_album_ids}
            customCoverUrl={playlist.custom_cover_url}
            albumsById={albumsById}
            className="rounded-lg"
          />
        </span>
      )}
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate font-semibold text-fg', gallery ? 'text-base' : 'text-ui')}>{playlist.name}</span>
          <span className="block truncate text-xs text-fg-muted">
            {[fmt(loc.library.artistTracksCount, String(playlist.track_count)), formatAlbumDuration(playlist.total_duration_ms)]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        {playlist.id === playingId && <EqBars />}
        {playlist.pinned && <Pin size={16} role="img" aria-label={loc.playlists.pinnedBadge} className="shrink-0 text-accent-amber" />}
      </span>
    </button>
  ));

  return (
    <section aria-label={loc.playlists.title} className="flex flex-col gap-3 short:gap-1.5">
      <PageHeader
        icon={<ListMusic />}
        title={loc.playlists.title}
        description={
          playlists.length > 0 &&
          fmt(
            loc.playlists.collectionSummary,
            String(playlists.length),
            String(sum('track_count')),
            formatAlbumDuration(sum('total_duration_ms')) || '0m 0s',
          )
        }
        actions={
          <>
            {playlists.length > 0 && (
              <>
                <div className="w-56">
                  <TextField
                    icon={<Search size={16} />}
                    aria-label={loc.playlists.find}
                    title={loc.playlists.searchPlaylists}
                    placeholder={loc.playlists.find}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setSearch('');
                      if (e.key === 'Enter' && visible.length > 0) onOpen(visible[0]);
                    }}
                    endAction={
                      search && (
                        <IconButton size="xs" label={loc.common.clear} onClick={() => setSearch('')}>
                          <X />
                        </IconButton>
                      )
                    }
                  />
                </div>
                {(showAll || gallery) && (
                  <Select
                    aria-label={loc.library.sortBy}
                    className="w-44"
                    value={sortField}
                    onChange={setSortField}
                    options={[
                      { value: 'updated', label: loc.playlists.sortUpdated },
                      { value: 'name', label: loc.playlists.sortName },
                      { value: 'tracks', label: loc.playlists.sortTracks },
                      { value: 'duration', label: loc.playlists.sortDuration },
                      { value: 'created', label: loc.playlists.sortCreated },
                    ]}
                  />
                )}
                {!gallery && (
                  <Button aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
                    <LayoutGrid /> {showAll ? loc.playlists.showOneRow : loc.playlists.showAll}
                  </Button>
                )}
              </>
            )}
            <Popover
              open={newOpen}
              onClose={() => setNewOpen(false)}
              closeOnSelect
              align="end"
              label={loc.playlists.newMenu}
              trigger={
                <Button aria-haspopup="menu" aria-expanded={newOpen} onClick={() => setNewOpen((prev) => !prev)}>
                  <Plus /> {loc.playlists.newMenu}
                </Button>
              }
            >
              <MenuItem icon={<Plus />} onClick={props.onCreate}>{loc.playlists.newPlaylist}</MenuItem>
              <MenuItem icon={<ListFilter />} onClick={props.onCreateSmart}>{loc.smartPlaylists.new}</MenuItem>
              <MenuItem icon={<Sparkles />} onClick={requestDescribePlaylist}>{loc.playlists.describeWithAi}</MenuItem>
              <MenuItem icon={<Upload />} onClick={props.onImportM3u8}>{loc.playlists.importM3u8}</MenuItem>
            </Popover>
          </>
        }
      />

      {visible.length === 0 ? (
        playlists.length > 0 && <p className="py-2 text-ui text-fg-muted">{fmt(loc.playlists.noMatchingPlaylists, search.trim())}</p>
      ) : gallery ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(48),1fr))] gap-4 p-0.5">{sleeves}</div>
      ) : showAll ? (
        <ScrollList className="grid max-h-70 grid-cols-[repeat(auto-fill,minmax(--spacing(58),1fr))] gap-2 p-0.5">{sleeves}</ScrollList>
      ) : (
        <ScrollRow currentKey={selectedId} className="p-0.5">{sleeves}</ScrollRow>
      )}

      <Popover
        open={menu !== null}
        onClose={() => setMenu(null)}
        closeOnSelect
        trigger={null}
        fixed
        anchor={menu?.anchor}
        label={menu?.playlist.name}
        rootClassName="absolute"
      >
        {menu && (
          <>
            <MenuItem icon={<Play />} disabled={menu.playlist.track_count === 0} onClick={() => props.onPlay(menu.playlist)}>
              {loc.player.play}
            </MenuItem>
            <MenuItem icon={<Shuffle />} disabled={menu.playlist.track_count === 0} onClick={() => props.onShuffle(menu.playlist)}>
              {loc.queue.shuffleOn}
            </MenuItem>
            <MenuItem icon={<Plus />} disabled={menu.playlist.track_count === 0} onClick={() => props.onAddToQueue(menu.playlist)}>
              {loc.playlists.addToQueue}
            </MenuItem>
            <MenuDivider />
            <MenuItem icon={menu.playlist.pinned ? <PinOff /> : <Pin />} onClick={() => props.onTogglePin(menu.playlist)}>
              {menu.playlist.pinned ? loc.playlists.unpin : loc.playlists.pin}
            </MenuItem>
            <MenuItem icon={<Edit2 />} onClick={() => props.onEdit(menu.playlist)}>
              {loc.playlists.editDetails}
            </MenuItem>
            <MenuItem icon={<Copy />} onClick={() => props.onDuplicate(menu.playlist)}>
              {loc.playlists.duplicate}
            </MenuItem>
            <MenuItem icon={<Download />} onClick={() => props.onExportM3u8(menu.playlist)}>
              {loc.playlists.exportM3u8}
            </MenuItem>
            <MenuDivider />
            <MenuItem danger icon={<Trash2 />} onClick={() => props.onRequestDelete(menu.playlist)}>
              {loc.playlists.delete}
            </MenuItem>
          </>
        )}
      </Popover>
    </section>
  );
}
