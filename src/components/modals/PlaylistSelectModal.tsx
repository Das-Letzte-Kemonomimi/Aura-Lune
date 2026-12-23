import React, { useId, useMemo, useState } from 'react';
import { FolderPlus, Pin, Plus, Search, X } from '../ui/icons';
import { type Translations } from '../../i18n';
import type { AlbumRecord } from '../../types/library';
import type { Playlist } from '../../types/playlist';
import type { TrackRecord } from '../../types/player';
import { fmt } from '../../utils/fmt';
import { formatAlbumDuration } from '../../utils/timeFormat';
import { PlaylistMosaicCover } from '../playlists/PlaylistMosaicCover';
import { Button, EmptyState, IconButton, ModalBody, ModalHeader, ModalShell, TextField } from '../ui';

export interface PlaylistSelectModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The songs to add. */
  tracks: readonly TrackRecord[];
  playlists: Playlist[];
  albums?: AlbumRecord[];
  onSelectPlaylist: (playlistId: number, trackIds: number[]) => void;
  onCreateAndAdd?: (name: string, trackIds: number[]) => Promise<void> | void;
  loc: Translations;
}

export const PlaylistSelectModal: React.FC<PlaylistSelectModalProps> = ({
  isOpen,
  onClose,
  tracks,
  playlists,
  albums = [],
  onSelectPlaylist,
  onCreateAndAdd,
  loc,
}) => {
  const id = useId();
  const [search, setSearch] = useState('');
  const [quickName, setQuickName] = useState('');
  const [creating, setCreating] = useState(false);

  const albumsById = useMemo(() => new Map(albums.map((a) => [a.id, a])), [albums]);

  const filteredPlaylists = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return playlists;
    return playlists.filter(
      (pl) =>
        pl.name.toLowerCase().includes(q) ||
        (pl.description ?? '').toLowerCase().includes(q),
    );
  }, [playlists, search]);

  if (!isOpen || tracks.length === 0) return null;
  const trackIds = tracks.map((track) => track.id);

  const handleQuickCreate = async () => {
    const trimmed = quickName.trim();
    if (!trimmed || !onCreateAndAdd || creating) return;
    setCreating(true);
    try {
      await onCreateAndAdd(trimmed, trackIds);
      setQuickName('');
    } finally {
      setCreating(false);
    }
  };

  return (
    <ModalShell onClose={onClose} layer="nested" size="md" labelledBy={`${id}-title`}>
      <ModalHeader
        titleId={`${id}-title`}
        title={loc.playlists.title}
        subtitle={tracks.length === 1 ? fmt(loc.playlists.addToModalSubtitle, tracks[0].title) : fmt(loc.playlists.addManySubtitle, String(tracks.length))}
        icon={<FolderPlus size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-3">
        {onCreateAndAdd && (
          <div className="flex items-center gap-2">
            <TextField
              aria-label={loc.playlists.quickCreatePlaceholder}
              placeholder={loc.playlists.quickCreatePlaceholder}
              value={quickName}
              onChange={(e) => setQuickName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleQuickCreate()}
              className="flex-1"
            />
            <Button
              variant="primary"
              size="sm"
              disabled={!quickName.trim() || creating}
              onClick={() => void handleQuickCreate()}
            >
              <Plus /> {loc.playlists.createAndAdd}
            </Button>
          </div>
        )}

        {playlists.length > 6 && (
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-muted" />
            <TextField
              aria-label={loc.playlists.searchPlaylists}
              placeholder={loc.playlists.searchPlaylists}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-8"
            />
            {search && (
              <IconButton
                size="sm"
                label={loc.common.clear}
                onClick={() => setSearch('')}
                className="absolute top-1/2 right-1.5 -translate-y-1/2"
              >
                <X />
              </IconButton>
            )}
          </div>
        )}

        {playlists.length === 0 ? (
          <EmptyState title={loc.playlists.empty} description={loc.playlists.emptyHint} />
        ) : filteredPlaylists.length === 0 ? (
          <EmptyState title={fmt(loc.playlists.noMatchingPlaylists, search.trim())} />
        ) : (
          <div className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-0.5">
            {filteredPlaylists.map((pl) => {
              const dur = formatAlbumDuration(pl.total_duration_ms);
              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => onSelectPlaylist(pl.id, trackIds)}
                  className="flex w-full items-center gap-3 rounded-xl border border-line bg-card/60 px-3 py-2 text-left transition-colors hover:border-accent-pink/50 hover:bg-card-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-pink/60"
                >
                  <PlaylistMosaicCover
                    size="sm"
                    coverUrls={pl.cover_urls}
                    coverAlbumIds={pl.cover_album_ids}
                    customCoverUrl={pl.custom_cover_url}
                    albumsById={albumsById}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {pl.pinned && <Pin size={12} className="shrink-0 text-accent-amber" />}
                      <span className="truncate text-sm font-semibold text-fg">{pl.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-fg-muted tabular-nums">
                      <span>
                        {pl.track_count} {loc.library.tracks}
                      </span>
                      {dur && (
                        <>
                          <span>·</span>
                          <span className="font-mono">{dur}</span>
                        </>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </ModalBody>
    </ModalShell>
  );
};
