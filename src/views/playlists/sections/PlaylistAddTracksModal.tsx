import React, { useEffect, useId, useMemo, useState } from 'react';
import { Disc, ListPlus, Plus, Search, X } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { errorMessage, invoke } from '../../../api/ipc';
import { useLibraryTrackSearch } from '../../../hooks/useLibraryTrackSearch';
import type { AlbumRecord, AlbumWithStatsRecord, TrackRecord } from '../../../types/library';
import type { Playlist } from '../../../types/playlist';
import { fmt } from '../../../utils/fmt';
import { trackCoverUrl } from '../../../utils/trackCover';
import { formatAlbumDuration } from '../../../utils/timeFormat';
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  EmptyState,
  IconButton,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  SegmentedControl,
  Spinner,
  TextField,
} from '../../../components/ui';
import { TrackCover } from '../../library/sections/trackRowParts';

type PickerTab = 'tracks' | 'albums';

/** Fewer rows than this may not fill the list, so nothing could be scrolled to load more. */
const MIN_VISIBLE_ROWS = 20;
/** How far from the end of the list the next page starts to load. */
const LOAD_AHEAD_PX = 400;

/** Tracks on the album, or `null` when the album was loaded without its figures. */
const trackCountOf = (album: AlbumRecord & Partial<AlbumWithStatsRecord>): number | null => album.track_count ?? null;

export interface PlaylistAddTracksModalProps {
  isOpen: boolean;
  playlist: Playlist | null;
  /** What the playlist holds already. */
  existingTracks: readonly TrackRecord[];
  albums: readonly AlbumRecord[];
  albumsById: ReadonlyMap<number, AlbumRecord>;
  loc: Translations;
  formatTime: (ms: number) => string;
  onClose: () => void;
  /** Resolves to `false` when nothing was added; the listener has been told why. */
  onAddTracks: (playlistId: number, trackIds: number[]) => Promise<boolean>;
}

/** Multi-select Library picker modal (by track or by album) to populate a playlist quickly. */
export const PlaylistAddTracksModal: React.FC<PlaylistAddTracksModalProps> = ({
  isOpen,
  playlist,
  existingTracks,
  albums,
  albumsById,
  loc,
  formatTime,
  onClose,
  onAddTracks,
}) => {
  const titleId = useId();
  const [tab, setTab] = useState<PickerTab>('tracks');
  const [query, setQuery] = useState('');
  const [hideExisting, setHideExisting] = useState(false);
  // Whole tracks, so that a new search keeps what was picked before it.
  const [selected, setSelected] = useState<ReadonlyMap<number, TrackRecord>>(new Map());
  const [busy, setBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const existingTrackIds = useMemo(() => new Set(existingTracks.map((tr) => tr.id)), [existingTracks]);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setSelected(new Map());
    setAddError(null);
    setTab('tracks');
  }, [isOpen, playlist?.id]);

  const { tracks, loading, error, hasMore, loadMore } = useLibraryTrackSearch(query, isOpen);
  const visibleTracks = useMemo(
    () => (tracks ?? []).filter((tr) => !hideExisting || !existingTrackIds.has(tr.id)),
    [existingTrackIds, hideExisting, tracks],
  );
  // Hiding what the playlist holds can empty a whole page: go on until there is something to scroll.
  useEffect(() => {
    if (hasMore && !loading && visibleTracks.length < MIN_VISIBLE_ROWS) loadMore();
  }, [hasMore, loadMore, loading, visibleTracks.length]);

  const filteredAlbums = useMemo(() => {
    const q = query.trim().toLowerCase();
    const heldByAlbum = new Map<number, number>();
    for (const tr of existingTracks) {
      if (tr.album_id != null) heldByAlbum.set(tr.album_id, (heldByAlbum.get(tr.album_id) ?? 0) + 1);
    }
    return albums.filter((alb) => {
      const count = trackCountOf(alb);
      if (count === 0) return false;
      if (hideExisting && count !== null && (heldByAlbum.get(alb.id) ?? 0) >= count) return false;
      if (!q) return true;
      return alb.title.toLowerCase().includes(q) || alb.album_artist.toLowerCase().includes(q);
    });
  }, [albums, existingTracks, hideExisting, query]);

  const selectedDurationMs = useMemo(() => {
    let total = 0;
    for (const tr of selected.values()) total += tr.duration_ms || 0;
    return total;
  }, [selected]);

  if (!isOpen || !playlist) return null;

  const toggleTrack = (track: TrackRecord) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (!next.delete(track.id)) next.set(track.id, track);
      return next;
    });
  };

  /** Adds the tracks and closes. A failure keeps the dialog open, with the selection. */
  const addAndClose = async (loadIds: () => Promise<number[]> | number[]) => {
    if (busy) return;
    setBusy(true);
    setAddError(null);
    try {
      const ids = await loadIds();
      if (ids.length === 0) return;
      if (await onAddTracks(playlist.id, ids)) onClose();
    } catch (e: unknown) {
      setAddError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = () => {
    if (selected.size > 0) void addAndClose(() => [...selected.keys()]);
  };

  const handleAddAlbumDirect = (albumId: number) =>
    void addAndClose(async () => {
      const albumTracks = await invoke<TrackRecord[] | null>('get_album_tracks', { albumId });
      return (albumTracks ?? []).map((tr) => tr.id);
    });

  const handleScroll = ({ currentTarget: list }: React.UIEvent<HTMLElement>) => {
    if (list.scrollHeight - list.scrollTop - list.clientHeight < LOAD_AHEAD_PX) loadMore();
  };

  return (
    <ModalShell onClose={onClose} size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.playlists.addFromLibraryTitle}
        subtitle={fmt(loc.playlists.addFromLibrarySubtitle, playlist.name)}
        icon={<ListPlus size={18} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-52 flex-1">
            <TextField
              size="sm"
              autoFocus
              aria-label={loc.playlists.searchTracks}
              placeholder={loc.playlists.searchTracks}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              icon={<Search size={14} />}
              endAction={
                query ? (
                  <IconButton size="xs" label={loc.common.clear} onClick={() => setQuery('')}>
                    <X />
                  </IconButton>
                ) : undefined
              }
            />
          </div>

          <SegmentedControl<PickerTab>
            label={loc.playlists.tabTracks}
            value={tab}
            onChange={setTab}
            size="sm"
            items={[
              { value: 'tracks', label: loc.playlists.tabTracks },
              { value: 'albums', label: loc.playlists.tabAlbums },
            ]}
          />
        </div>

        <div className="flex items-center justify-between">
          <Checkbox
            label={loc.playlists.hideExisting}
            checked={hideExisting}
            onChange={(e) => setHideExisting(e.target.checked)}
          />
        </div>

        {(error ?? addError) !== null && <Callout tone="danger">{error ?? addError}</Callout>}

        {tab === 'tracks' ? (
          visibleTracks.length === 0 ? (
            loading || tracks === null || hasMore ? (
              <div className="flex justify-center py-10" role="status" aria-label={loc.common.loading}>
                <Spinner />
              </div>
            ) : (
              <EmptyState title={loc.playlists.noMatchingTracks} />
            )
          ) : (
            <div className="flex max-h-88 flex-col gap-1 overflow-y-auto pr-1" onScroll={handleScroll}>
              {visibleTracks.map((tr) => {
                const alb = tr.album_id != null ? albumsById.get(tr.album_id) : undefined;
                const checked = selected.has(tr.id);
                const alreadyIn = existingTrackIds.has(tr.id);
                return (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() => toggleTrack(tr)}
                    className="flex w-full items-center gap-3 rounded-xl border border-transparent bg-card/50 px-3 py-2 text-left transition-colors hover:border-line hover:bg-card-hover aria-pressed:border-accent-purple/45 aria-pressed:bg-accent-purple/12"
                    aria-pressed={checked}
                  >
                    <Checkbox
                      checked={checked}
                      onChange={() => toggleTrack(tr)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={tr.title}
                    />
                    <TrackCover src={trackCoverUrl(tr, alb)} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-fg">{tr.title}</span>
                        {alreadyIn && (
                          <Badge tone="neutral" size="xs">
                            {loc.playlists.inPlaylistBadge}
                          </Badge>
                        )}
                      </div>
                      <div className="truncate text-xs text-fg-muted">
                        {alb ? `${tr.artist} · ${alb.title}` : tr.artist}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-fg-muted tabular-nums">
                      {formatTime(tr.duration_ms)}
                    </span>
                  </button>
                );
              })}
            </div>
          )
        ) : filteredAlbums.length === 0 ? (
          <EmptyState title={loc.playlists.noMatchingTracks} />
        ) : (
          <div className="flex max-h-88 flex-col gap-1.5 overflow-y-auto pr-1">
            {filteredAlbums.slice(0, 150).map((alb) => {
              const trackCount = trackCountOf(alb);
              return (
                <div
                  key={alb.id}
                  className="flex items-center gap-3 rounded-xl border border-line bg-card/50 px-3 py-2"
                >
                  <TrackCover src={alb.cover_path} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <Disc size={13} className="shrink-0" />
                      <span className="truncate text-sm font-semibold text-fg">{alb.title}</span>
                    </div>
                    <div className="truncate text-xs text-fg-muted">
                      {trackCount === null ? alb.album_artist : `${alb.album_artist} · ${trackCount} ${loc.library.tracks}`}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => handleAddAlbumDirect(alb.id)}
                  >
                    <Plus /> {loc.playlists.addAlbum}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </ModalBody>

      <ModalFooter className="justify-between">
        <span className="font-mono text-xs text-fg-muted tabular-nums">
          {selected.size > 0
            ? `${fmt(loc.playlists.selectedCount, String(selected.size))}${
                selectedDurationMs > 0 ? ` · ${formatAlbumDuration(selectedDurationMs)}` : ''
              }`
            : ''}
        </span>
        <div className="flex items-center gap-2">
          <Button onClick={onClose} disabled={busy}>
            {loc.common.cancel}
          </Button>
          <Button
            variant="primary"
            disabled={selected.size === 0 || busy}
            onClick={handleConfirm}
          >
            <Plus /> {fmt(loc.playlists.addSelectedCount, String(selected.size))}
          </Button>
        </div>
      </ModalFooter>
    </ModalShell>
  );
};
