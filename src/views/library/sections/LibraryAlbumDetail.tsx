import React, { useEffect, useMemo, useState } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import type { TrackRecord } from '../../../types/library';
import { subscribeTrackUpdates } from '../../../state/trackUpdates';
import {
  Clock,
  Disc,
  FolderOpen,
  Heart,
  MoreVertical,
  Music,
  Play,
  Plus,
  Shuffle,
  Sliders,
  Sparkles,
  Tag as TagIcon,
  Users, Radio,
} from '../../../components/ui/icons';
import type { LibraryViewProps } from '../LibraryView';
import { fmt } from '../../../utils/fmt';
import { cn } from '../../../utils/cn';
import { Badge, Button, Card, DetailHero, IconButton, MenuItem, Popover, trackTableRow } from '../../../components/ui';
import { TrackAction, TrackFormatBadge, TrackRowMenu, type TrackMenuEntry } from './trackRowParts';
import { isHiRes } from './trackModel';
import { requestSongCredits, requestSongRadio } from '../../../state/songActions';
import { buildAlbumStats, formatAlbumYears, resolveAlbumYears } from './albumModel';

export type LibraryAlbumDetailProps = Pick<LibraryViewProps, 'handleBackFromAlbumDetail' | 'loc' | 'tracks' | 'libraryVersion' | 'handleOpenCoverPicker' | 'formatTime' | 'handlePlayAlbum' | 'handleAddAlbumToQueue' | 'handleShuffleAll' | 'handleOpenContainingFolder' | 'activeTrackId' | 'currentPlayingTrack' | 'handlePlayLibraryTrack' | 'status' | 'handleToggleFavorite' | 'handleAddTrackToQueue' | 'setTagEditorTrack' | 'setCreateStemProjectTrack' | 'setIsCreateStemProjectOpen'> & {
  selectedAlbumDetail: NonNullable<LibraryViewProps['selectedAlbumDetail']>;
  t: LibraryViewProps['loc'];
};

/** One album: hero header with cover, badges and album actions, then its track table. */
export const LibraryAlbumDetail: React.FC<LibraryAlbumDetailProps> = ({
  activeTrackId,
  currentPlayingTrack,
  formatTime,
  handleAddAlbumToQueue,
  handleAddTrackToQueue,
  handleBackFromAlbumDetail,
  handleOpenContainingFolder,
  handleOpenCoverPicker,
  handlePlayAlbum,
  handlePlayLibraryTrack,
  handleShuffleAll,
  handleToggleFavorite,
  libraryVersion = 0,
  loc,
  selectedAlbumDetail,
  setCreateStemProjectTrack,
  setIsCreateStemProjectOpen,
  setTagEditorTrack,
  tracks,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);
  const [fetchedState, setFetchedState] = useState<{ albumId: number; tracks: TrackRecord[] } | null>(null);

  useEffect(() => {
    if (tracks.length > 0) return;
    let cancelled = false;
    invoke<TrackRecord[]>('get_album_tracks', { albumId: selectedAlbumDetail.id })
      .then((list) => {
        if (!cancelled) {
          setFetchedState({ albumId: selectedAlbumDetail.id, tracks: list ?? [] });
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          console.warn('Failed to load album tracks:', errorMessage(err));
          setFetchedState({ albumId: selectedAlbumDetail.id, tracks: [] });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [tracks.length, selectedAlbumDetail.id, libraryVersion]);

  useEffect(
    () =>
      subscribeTrackUpdates((updater) => {
        setFetchedState((prev) => (prev ? { ...prev, tracks: updater(prev.tracks) } : prev));
      }),
    [],
  );

  const isLoading = tracks.length === 0 && fetchedState?.albumId !== selectedAlbumDetail.id;
  const albumTracks = useMemo(() => {
    const raw =
      tracks.length > 0
        ? tracks.filter((track) => track.album_id === selectedAlbumDetail.id)
        : fetchedState?.albumId === selectedAlbumDetail.id
          ? fetchedState.tracks
          : [];
    return [...raw].sort((a, b) => (a.disc_no || 1) - (b.disc_no || 1) || (a.track_no || 0) - (b.track_no || 0));
  }, [fetchedState, selectedAlbumDetail.id, tracks]);
  const { totalDurationMs, uniqueFormats, hasHiRes, hasMultiDisc, years } = useMemo(() => {
    const duration = albumTracks.reduce((acc, track) => acc + (track.duration_ms || 0), 0);
    const formats = Array.from(new Set(albumTracks.map((track) => track.format).filter(Boolean)));
    const hiRes = albumTracks.some(isHiRes);
    const multiDisc = new Set(albumTracks.map((t) => t.disc_no || 1)).size > 1;
    const stats = buildAlbumStats(albumTracks).get(selectedAlbumDetail.id);
    return {
      totalDurationMs: duration,
      uniqueFormats: formats,
      hasHiRes: hiRes,
      hasMultiDisc: multiDisc,
      years: resolveAlbumYears(selectedAlbumDetail, stats),
    };
  }, [albumTracks, selectedAlbumDetail]);
  const yearText = formatAlbumYears(years);
  const yearTooltip = years.length > 1 ? `${loc.library.sortYear}: ${years.join(', ')}` : undefined;
  const empty = albumTracks.length === 0;

  const menuEntries = (track: (typeof albumTracks)[number]): TrackMenuEntry[] => [
    { label: loc.library.tagEditorTooltip, icon: <TagIcon size={15} />, onSelect: () => setTagEditorTrack(track) },
    {
      label: loc.library.createStemProjectTooltip,
      icon: <Sliders size={15} />,
      onSelect: () => {
        setCreateStemProjectTrack(track);
        setIsCreateStemProjectOpen(true);
      },
    },
    { label: loc.discovery.startRadio, icon: <Radio size={15} />, onSelect: () => requestSongRadio(track.id) },
    { label: loc.credits.menuItem, icon: <Users size={15} />, onSelect: () => requestSongCredits(track.id) },
    { label: loc.library.openContainingFolder, icon: <FolderOpen size={15} />, onSelect: (e) => handleOpenContainingFolder(track.path, e) },
  ];

  return (
    <div className="flex flex-col gap-5">
      <DetailHero
        onBack={handleBackFromAlbumDetail}
        backLabel={loc.library.backToAlbums}
        backdrop
        coverUrl={selectedAlbumDetail.cover_path}
        fallbackIcon={<Disc />}
        coverOverlay={
          <IconButton
            variant="overlay"
            size="sm"
            label={loc.covers.matchCover}
            onClick={() => handleOpenCoverPicker(selectedAlbumDetail)}
            className="absolute right-1.5 bottom-1.5"
          >
            <Sparkles />
          </IconButton>
        }
        eyebrow={
          <>
            <Badge className="tracking-wider uppercase">{loc.library.albumBadge}</Badge>
            {hasHiRes && <Badge tone="cyan" className="font-bold uppercase">{loc.library.hiResAudioBadge}</Badge>}
            {uniqueFormats.map((format) => (
              <Badge key={format} mono>{format}</Badge>
            ))}
            {selectedAlbumDetail.release_mbid && (
              <Badge mono>MBID: {selectedAlbumDetail.release_mbid.slice(0, 8)}...</Badge>
            )}
          </>
        }
        title={selectedAlbumDetail.title}
        subtitle={
          <>
            {selectedAlbumDetail.album_artist}
            {yearText ? <span title={yearTooltip}>{` • ${yearText}`}</span> : ''}
          </>
        }
        meta={
          <>
            <span className="flex items-center gap-1.5">
              <Music size={14} /> {albumTracks.length} {loc.library.tracks}
            </span>
            <span aria-hidden="true">•</span>
            <span className="flex items-center gap-1.5 font-mono tabular-nums">
              <Clock size={14} /> {formatTime(totalDurationMs)}
            </span>
          </>
        }
        actions={
          <>
            <Button variant="primary" onClick={() => handlePlayAlbum(albumTracks, 0)} disabled={empty}>
              <Play fill="currentColor" /> {loc.library.playFromStart}
            </Button>
            <Button variant="secondary" onClick={() => handleShuffleAll(albumTracks)} disabled={empty} title={loc.library.shuffleAlbumTooltip}>
              <Shuffle /> {loc.library.shuffleAlbum}
            </Button>
            <Button
              variant="secondary"
              disabled={empty}
              title={loc.library.addToQueue}
              onClick={() => void handleAddAlbumToQueue(albumTracks)}
            >
              <Plus /> {loc.library.addAlbumToQueue}
            </Button>
            <Popover
              open={moreOpen}
              onClose={() => setMoreOpen(false)}
              align="end"
              fixed
              label={loc.library.moreActions}
              trigger={
                <IconButton
                  variant="secondary"
                  label={loc.library.moreActions}
                  onClick={() => setMoreOpen((prev) => !prev)}
                >
                  <MoreVertical />
                </IconButton>
              }
            >
              <MenuItem
                icon={<Sparkles size={15} />}
                onClick={() => {
                  setMoreOpen(false);
                  handleOpenCoverPicker(selectedAlbumDetail);
                }}
              >
                {loc.covers.matchCover}
              </MenuItem>
              {!empty && (
                <MenuItem
                  icon={<FolderOpen size={15} />}
                  onClick={(e) => {
                    setMoreOpen(false);
                    handleOpenContainingFolder(albumTracks[0].path, e);
                  }}
                >
                  {loc.library.openContainingFolder}
                </MenuItem>
              )}
            </Popover>
          </>
        }
      />

      {/* Track table */}
      <Card variant="panel" padding="md" className="overflow-x-auto">
        <div className="overflow-hidden rounded-lg border border-line">
          <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line text-fg-muted">
              <th className="w-11 px-3 py-2.5 text-center">#</th>
              <th className="px-3 py-2.5">{loc.library.sortTitle}</th>
              <th className="hidden px-3 py-2.5 md:table-cell">{loc.library.sortArtist}</th>
              <th className="hidden px-3 py-2.5 sm:table-cell">{loc.library.sortFormat}</th>
              <th className="px-3 py-2.5 text-right">{loc.queue.duration}</th>
              <th className="w-36 px-3 py-2.5 text-center">{loc.library.actions}</th>
            </tr>
          </thead>
          <tbody>
            {empty ? (
              <tr>
                <td colSpan={6} className="p-9 text-center text-fg-muted">
                  {isLoading ? loc.common.loading : loc.library.noAlbumTracks}
                </td>
              </tr>
            ) : (
              albumTracks.map((track, idx) => {
                const isCurrent = (activeTrackId != null && activeTrackId === track.id) || (currentPlayingTrack != null && currentPlayingTrack.id === track.id);
                const disc = track.disc_no || 1;
                const prevDisc = idx > 0 ? albumTracks[idx - 1].disc_no || 1 : null;
                const showDiscHeader = hasMultiDisc && disc !== prevDisc;
                return (
                  <React.Fragment key={track.id}>
                    {showDiscHeader && (
                      <tr>
                        <td colSpan={6} className="border-b border-line bg-black/20 px-3 py-1.5 label-caps">
                          {fmt(loc.library.discHeader, String(disc))}
                        </td>
                      </tr>
                    )}
                    <tr
                      onClick={() => handlePlayLibraryTrack(track, albumTracks)}
                      className={trackTableRow(isCurrent)}
                    >
                      <td className={cn('px-3 py-2 text-center font-mono whitespace-nowrap', isCurrent ? 'font-bold text-accent-pink' : 'text-fg-muted')}>
                        {track.track_no || idx + 1}
                      </td>
                      <td className={cn('min-w-0 px-3 py-2 font-semibold', isCurrent ? 'text-accent-pink' : 'text-fg')}>
                        <div className="flex items-center gap-1.5 truncate">
                          {track.is_favorite && <Heart size={13} fill="currentColor" className="shrink-0 text-accent-pink" />}
                          <span className="truncate" title={track.title}>{track.title}</span>
                        </div>
                        <div className="truncate text-xs font-normal text-fg-secondary md:hidden">{track.artist}</div>
                      </td>
                      <td className="hidden max-w-52 truncate px-3 py-2 text-fg-secondary md:table-cell" title={track.artist}>
                        {track.artist}
                      </td>
                      <td className="hidden px-3 py-2 sm:table-cell">
                        <TrackFormatBadge track={track} suffix={track.bit_depth && track.bit_depth >= 24 ? ` ${track.bit_depth}b` : undefined} />
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-fg-muted">{formatTime(track.duration_ms)}</td>
                      <td className="px-2 py-2 text-center">
                        <div className="inline-flex items-center justify-center gap-1">
                          <TrackAction
                            label={track.is_favorite ? loc.library.removeFromFavorites : loc.library.addToFavorites}
                            tone={track.is_favorite ? 'pink' : 'neutral'}
                            onClick={(e) => handleToggleFavorite(track.id, e)}
                          >
                            <Heart fill={track.is_favorite ? 'currentColor' : 'none'} />
                          </TrackAction>
                          <TrackAction label={loc.player.play} tone="neutral" onClick={() => handlePlayLibraryTrack(track, albumTracks)}>
                            <Play />
                          </TrackAction>
                          <TrackAction label={loc.library.addToQueue} tone="neutral" onClick={(e) => handleAddTrackToQueue(track, e)}>
                            <Plus />
                          </TrackAction>
                          <TrackRowMenu label={loc.library.moreActions} entries={menuEntries(track)} />
                        </div>
                      </td>
                    </tr>
                  </React.Fragment>
                );
              })
            )}
          </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};
