import React, { useEffect, useMemo, useState } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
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
  Users,
  Radio,
} from '../../../components/ui/icons';
import type { LibraryViewProps } from '../LibraryView';
import { fmt } from '../../../utils/fmt';
import { Badge, Button, DetailHero, IconButton, MenuItem, Popover } from '../../../components/ui';
import { DetailTrackRow, DetailTrackTable, type DetailTrackRowActions } from './DetailTrackTable';
import { TrackRowMenu, type TrackMenuEntry } from './trackRowParts';
import { isHiRes } from './trackModel';
import { requestSongCredits, requestSongRadio } from '../../../state/songActions';
import { albumYears, formatAlbumYears } from './albumModel';
import { formatTime } from '../../../utils/timeFormat';

export type LibraryAlbumDetailProps = DetailTrackRowActions &
  Pick<
    LibraryViewProps,
    | 'handleAddAlbumToQueue'
    | 'handleBackFromAlbumDetail'
    | 'handleOpenContainingFolder'
    | 'handleOpenCoverPicker'
    | 'handlePlayAlbum'
    | 'handleShuffleAll'
    | 'libraryVersion'
    | 'openCreateStemProject'
    | 'setTagEditorTrack'
  > & {
    selectedAlbumDetail: AlbumRecord;
  };

const discOf = (track: TrackRecord) => track.disc_no || 1;

/** One album: hero header with cover, badges and album actions, then its track table. */
export const LibraryAlbumDetail: React.FC<LibraryAlbumDetailProps> = (props) => {
  const { handleOpenContainingFolder, handleOpenCoverPicker, libraryVersion, loc, selectedAlbumDetail } = props;
  const [moreOpen, setMoreOpen] = useState(false);
  const [fetchedState, setFetchedState] = useState<{ albumId: number; tracks: TrackRecord[] } | null>(null);

  useEffect(() => {
    let cancelled = false;
    invoke<TrackRecord[]>('get_album_tracks', { albumId: selectedAlbumDetail.id })
      .then((list) => {
        if (!cancelled) {
          setFetchedState({ albumId: selectedAlbumDetail.id, tracks: list });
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
  }, [selectedAlbumDetail.id, libraryVersion]);

  useEffect(
    () =>
      subscribeTrackUpdates((updater) => {
        setFetchedState((prev) => (prev ? { ...prev, tracks: updater(prev.tracks) } : prev));
      }),
    [],
  );

  const loadedTracks = fetchedState?.albumId === selectedAlbumDetail.id ? fetchedState.tracks : null;
  const isLoading = loadedTracks === null;
  const albumTracks = useMemo(
    () => [...(loadedTracks ?? [])].sort((a, b) => discOf(a) - discOf(b) || (a.track_no || 0) - (b.track_no || 0)),
    [loadedTracks],
  );
  const totalDurationMs = albumTracks.reduce((sum, track) => sum + (track.duration_ms || 0), 0);
  const formats = [...new Set(albumTracks.map((track) => track.format).filter(Boolean))];
  const hasMultiDisc = new Set(albumTracks.map(discOf)).size > 1;
  const years = albumYears(selectedAlbumDetail, albumTracks);
  const yearText = formatAlbumYears(years);
  const yearTooltip = years.length > 1 ? `${loc.library.sortYear}: ${years.join(', ')}` : undefined;
  const empty = albumTracks.length === 0;

  const menuEntries = (track: TrackRecord): TrackMenuEntry[] => [
    { label: loc.library.tagEditorTooltip, icon: <TagIcon size={15} />, onSelect: () => props.setTagEditorTrack(track) },
    {
      label: loc.library.createStemProjectTooltip,
      icon: <Sliders size={15} />,
      onSelect: () => props.openCreateStemProject(track),
    },
    { label: loc.discovery.startRadio, icon: <Radio size={15} />, onSelect: () => requestSongRadio(track.id) },
    { label: loc.credits.menuItem, icon: <Users size={15} />, onSelect: () => requestSongCredits(track.id) },
    { label: loc.library.openContainingFolder, icon: <FolderOpen size={15} />, onSelect: (e) => handleOpenContainingFolder(track.path, e) },
  ];

  return (
    <div className="flex flex-col gap-5">
      <DetailHero
        onBack={props.handleBackFromAlbumDetail}
        backLabel={loc.library.backToAlbums}
        backdrop
        coverUrl={selectedAlbumDetail.cover_path}
        fallbackIcon={<Disc />}
        coverOverlay={
          !selectedAlbumDetail.is_placeholder && (
            <IconButton
              variant="overlay"
              size="sm"
              label={loc.covers.matchCover}
              onClick={() => handleOpenCoverPicker(selectedAlbumDetail)}
              className="absolute right-1.5 bottom-1.5"
            >
              <Sparkles />
            </IconButton>
          )
        }
        eyebrow={
          <>
            <Badge className="tracking-wider uppercase">{loc.library.albumBadge}</Badge>
            {albumTracks.some(isHiRes) && <Badge tone="cyan" className="font-bold uppercase">{loc.library.hiResAudioBadge}</Badge>}
            {formats.map((format) => (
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
            <Button variant="primary" onClick={() => props.handlePlayAlbum(albumTracks)} disabled={empty}>
              <Play fill="currentColor" /> {loc.library.playFromStart}
            </Button>
            <Button variant="secondary" onClick={() => props.handleShuffleAll(albumTracks)} disabled={empty} title={loc.library.shuffleAlbumTooltip}>
              <Shuffle /> {loc.library.shuffleAlbum}
            </Button>
            <Button
              variant="secondary"
              disabled={empty}
              title={loc.library.addToQueue}
              onClick={() => void props.handleAddAlbumToQueue(albumTracks)}
            >
              <Plus /> {loc.library.addAlbumToQueue}
            </Button>
            <Popover
              open={moreOpen}
              onClose={() => setMoreOpen(false)}
              closeOnSelect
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
              {!selectedAlbumDetail.is_placeholder && (
                <MenuItem
                  icon={<Sparkles size={15} />}
                  onClick={() => handleOpenCoverPicker(selectedAlbumDetail)}
                >
                  {loc.covers.matchCover}
                </MenuItem>
              )}
              {!empty && (
                <MenuItem
                  icon={<FolderOpen size={15} />}
                  onClick={(e) => handleOpenContainingFolder(albumTracks[0].path, e)}
                >
                  {loc.library.openContainingFolder}
                </MenuItem>
              )}
            </Popover>
          </>
        }
      />

      <DetailTrackTable loc={loc} withArtist>
        {empty && (
          <tr>
            <td colSpan={6} className="p-9 text-center text-fg-muted">
              {isLoading ? loc.common.loading : loc.library.noAlbumTracks}
            </td>
          </tr>
        )}
        {albumTracks.map((track, idx) => {
          const disc = discOf(track);
          const startsDisc = hasMultiDisc && (idx === 0 || discOf(albumTracks[idx - 1]) !== disc);
          return (
            <React.Fragment key={track.id}>
              {startsDisc && (
                <tr>
                  <td colSpan={6} className="border-b border-line bg-black/20 px-3 py-1.5 label-caps">
                    {fmt(loc.library.discHeader, String(disc))}
                  </td>
                </tr>
              )}
              <DetailTrackRow
                {...props}
                track={track}
                tracks={albumTracks}
                number={track.track_no || idx + 1}
                withArtist
                formatSuffix={track.bit_depth && track.bit_depth >= 24 ? ` ${track.bit_depth}b` : undefined}
                menu={<TrackRowMenu label={loc.library.moreActions} entries={menuEntries(track)} />}
                title={
                  <>
                    <div className="flex items-center gap-1.5 truncate">
                      {track.is_favorite && <Heart size={13} fill="currentColor" className="shrink-0 text-accent-pink" />}
                      <span className="truncate" title={track.title}>{track.title}</span>
                    </div>
                    <div className="truncate text-xs font-normal text-fg-secondary md:hidden">{track.artist}</div>
                  </>
                }
              />
            </React.Fragment>
          );
        })}
      </DetailTrackTable>
    </div>
  );
};
