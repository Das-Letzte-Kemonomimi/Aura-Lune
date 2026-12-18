import React, { useEffect, useId, useMemo, useState } from 'react';
import { Disc, ListPlus, Plus, Search, X } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import type { Playlist } from '../../../types/playlist';
import { fmt } from '../../../utils/fmt';
import { formatAlbumDuration } from '../../../utils/timeFormat';
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  IconButton,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  SegmentedControl,
  TextField,
} from '../../../components/ui';
import { TrackCover } from '../../library/sections/trackRowParts';

type PickerTab = 'tracks' | 'albums';

export interface PlaylistAddTracksModalProps {
  isOpen: boolean;
  playlist: Playlist | null;
  existingTrackIds: ReadonlySet<number>;
  allTracks: readonly TrackRecord[];
  albums: readonly AlbumRecord[];
  albumsById: ReadonlyMap<number, AlbumRecord>;
  loc: Translations;
  formatTime: (ms: number) => string;
  onClose: () => void;
  onAddTracks: (playlistId: number, trackIds: number[]) => Promise<void>;
}

/** Multi-select Library picker modal (by track or by album) to populate a playlist quickly. */
export const PlaylistAddTracksModal: React.FC<PlaylistAddTracksModalProps> = ({
  isOpen,
  playlist,
  existingTrackIds,
  allTracks,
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
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setSelectedIds(new Set());
    setTab('tracks');
  }, [isOpen, playlist?.id]);

  const filteredTracks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allTracks.filter((tr) => {
      if (hideExisting && existingTrackIds.has(tr.id)) return false;
      if (!q) return true;
      const albTitle = (tr.album_id != null ? albumsById.get(tr.album_id)?.title : '') ?? '';
      return (
        tr.title.toLowerCase().includes(q) ||
        tr.artist.toLowerCase().includes(q) ||
        albTitle.toLowerCase().includes(q)
      );
    });
  }, [allTracks, albumsById, existingTrackIds, hideExisting, query]);

  const tracksByAlbumId = useMemo(() => {
    const map = new Map<number, TrackRecord[]>();
    for (const tr of allTracks) {
      if (tr.album_id == null) continue;
      const bucket = map.get(tr.album_id) ?? [];
      bucket.push(tr);
      map.set(tr.album_id, bucket);
    }
    for (const bucket of map.values()) {
      bucket.sort((a, b) => (a.disc_no || 1) - (b.disc_no || 1) || (a.track_no || 0) - (b.track_no || 0));
    }
    return map;
  }, [allTracks]);

  const filteredAlbums = useMemo(() => {
    const q = query.trim().toLowerCase();
    return albums.filter((alb) => {
      const bucket = tracksByAlbumId.get(alb.id);
      if (!bucket || bucket.length === 0) return false;
      if (hideExisting && bucket.every((tr) => existingTrackIds.has(tr.id))) return false;
      if (!q) return true;
      return alb.title.toLowerCase().includes(q) || alb.album_artist.toLowerCase().includes(q);
    });
  }, [albums, existingTrackIds, hideExisting, query, tracksByAlbumId]);

  const selectedDurationMs = useMemo(() => {
    let total = 0;
    for (const tr of allTracks) {
      if (selectedIds.has(tr.id)) total += tr.duration_ms || 0;
    }
    return total;
  }, [allTracks, selectedIds]);

  if (!isOpen || !playlist) return null;

  const toggleTrack = (trackId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(trackId)) next.delete(trackId);
      else next.add(trackId);
      return next;
    });
  };

  const handleConfirm = async () => {
    if (selectedIds.size === 0 || busy) return;
    setBusy(true);
    try {
      const ordered = allTracks.filter((tr) => selectedIds.has(tr.id)).map((tr) => tr.id);
      await onAddTracks(playlist.id, ordered);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleAddAlbumDirect = async (albumId: number) => {
    const bucket = tracksByAlbumId.get(albumId);
    if (!bucket || bucket.length === 0 || busy) return;
    setBusy(true);
    try {
      await onAddTracks(
        playlist.id,
        bucket.map((tr) => tr.id),
      );
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose} size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.playlists.addFromLibraryTitle}
        subtitle={fmt(loc.playlists.addFromLibrarySubtitle, playlist.name)}
        icon={<ListPlus size={18} />}
        tone="purple"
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

        {tab === 'tracks' ? (
          filteredTracks.length === 0 ? (
            <EmptyState title={loc.playlists.noMatchingTracks} />
          ) : (
            <div className="flex max-h-88 flex-col gap-1 overflow-y-auto pr-1">
              {filteredTracks.slice(0, 300).map((tr) => {
                const alb = tr.album_id != null ? albumsById.get(tr.album_id) : undefined;
                const checked = selectedIds.has(tr.id);
                const alreadyIn = existingTrackIds.has(tr.id);
                return (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() => toggleTrack(tr.id)}
                    className="flex w-full items-center gap-3 rounded-xl border border-transparent bg-card/50 px-3 py-2 text-left transition-colors hover:border-line hover:bg-card-hover aria-pressed:border-accent-purple/45 aria-pressed:bg-accent-purple/12"
                    aria-pressed={checked}
                  >
                    <Checkbox
                      checked={checked}
                      onChange={() => toggleTrack(tr.id)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={tr.title}
                    />
                    <TrackCover src={alb?.cover_path} compact />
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
              const bucket = tracksByAlbumId.get(alb.id) ?? [];
              return (
                <div
                  key={alb.id}
                  className="flex items-center gap-3 rounded-xl border border-line bg-card/50 px-3 py-2"
                >
                  <TrackCover src={alb.cover_path} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <Disc size={13} className="shrink-0 text-accent-purple" />
                      <span className="truncate text-sm font-semibold text-fg">{alb.title}</span>
                    </div>
                    <div className="truncate text-xs text-fg-muted">
                      {alb.album_artist} · {bucket.length} {loc.library.tracks}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="tinted"
                    tone="cyan"
                    disabled={busy}
                    onClick={() => void handleAddAlbumDirect(alb.id)}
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
          {selectedIds.size > 0
            ? `${fmt(loc.playlists.selectedCount, String(selectedIds.size))}${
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
            disabled={selectedIds.size === 0 || busy}
            onClick={() => void handleConfirm()}
          >
            <Plus /> {fmt(loc.playlists.addSelectedCount, String(selectedIds.size))}
          </Button>
        </div>
      </ModalFooter>
    </ModalShell>
  );
};
