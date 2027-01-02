import React, { useEffect, useMemo, useState } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import { useLoad } from '../../../hooks/useLoad';
import { subscribeTrackUpdates } from '../../../state/trackUpdates';
import {
  Disc,
  FolderOpen,
  Heart,
  MoreVertical,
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
import { Badge, Button, Callout, Card, DetailHero, EmptyState, IconButton, LoadingBlock, MenuItem, Popover } from '../../../components/ui';
import { DetailTrackRow, DetailTrackTable, type DetailTrackRowActions } from './DetailTrackTable';
import { TrackRowMenu, type TrackMenuEntry } from './trackRowParts';
import { isHiRes } from './trackModel';
import { requestSongCredits, requestSongRadio } from '../../../state/songActions';
import { albumYears, formatAlbumYears } from './albumModel';
import { formatAlbumDuration } from '../../../utils/timeFormat';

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
  const [loaded, setLoaded] = useState<{ albumId: number; tracks: TrackRecord[]; error?: string } | null>(null);
  const albumId = selectedAlbumDetail.id;

  useLoad(
    `${albumId}:${libraryVersion}`,
    () => invoke<TrackRecord[]>('get_album_tracks', { albumId }),
    (tracks) => setLoaded({ albumId, tracks }),
    (e) => setLoaded({ albumId, tracks: [], error: errorMessage(e) }),
  );

  useEffect(
    () =>
      subscribeTrackUpdates((updater) => {
        setLoaded((prev) => (prev ? { ...prev, tracks: updater(prev.tracks) } : prev));
      }),
    [],
  );

  const current = loaded?.albumId === albumId ? loaded : null;
  const albumTracks = useMemo(
    () => [...(current?.tracks ?? [])].sort((a, b) => discOf(a) - discOf(b) || (a.track_no || 0) - (b.track_no || 0)),
    [current?.tracks],
  );
  const totalDurationMs = albumTracks.reduce((sum, track) => sum + (track.duration_ms || 0), 0);
  const formats = [...new Set(albumTracks.map((track) => track.format).filter(Boolean))];
  const hasMultiDisc = new Set(albumTracks.map(discOf)).size > 1;
  const years = albumYears(selectedAlbumDetail, albumTracks);
  const yearText = formatAlbumYears(years);
  const yearTooltip = years.length > 1 ? `${loc.library.sortYear}: ${years.join(', ')}` : undefined;
  const empty = albumTracks.length === 0;

  const menuEntries = (track: TrackRecord): TrackMenuEntry[] => [
    { label: loc.library.tagEditorTooltip, icon: <TagIcon />, onSelect: () => props.setTagEditorTrack(track) },
    {
      label: loc.library.createStemProjectTooltip,
      icon: <Sliders />,
      onSelect: () => props.openCreateStemProject(track),
    },
    { label: loc.discovery.startRadio, icon: <Radio />, onSelect: () => requestSongRadio(track.id) },
    { label: loc.credits.menuItem, icon: <Users />, onSelect: () => requestSongCredits(track.id) },
    { label: loc.library.openContainingFolder, icon: <FolderOpen />, onSelect: (e) => handleOpenContainingFolder(track.path, e) },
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
        title={selectedAlbumDetail.title}
        subtitle={selectedAlbumDetail.album_artist}
        meta={[
          yearText && <span title={yearTooltip}>{yearText}</span>,
          !empty && `${albumTracks.length} ${loc.library.tracks}`,
          formatAlbumDuration(totalDurationMs),
          formats.join(' / '),
          albumTracks.some(isHiRes) && <Badge tone="cyan">{loc.library.hiResAudioBadge}</Badge>,
          selectedAlbumDetail.release_mbid && (
            <span className="font-mono text-xs" title={selectedAlbumDetail.release_mbid}>
              MBID {selectedAlbumDetail.release_mbid.slice(0, 8)}…
            </span>
          ),
        ]}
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
                  icon={<Sparkles />}
                  onClick={() => handleOpenCoverPicker(selectedAlbumDetail)}
                >
                  {loc.covers.matchCover}
                </MenuItem>
              )}
              {!empty && (
                <MenuItem
                  icon={<FolderOpen />}
                  onClick={(e) => handleOpenContainingFolder(albumTracks[0].path, e)}
                >
                  {loc.library.openContainingFolder}
                </MenuItem>
              )}
            </Popover>
          </>
        }
      />

      {empty ? (
        <Card variant="panel">
          {!current ? (
            <LoadingBlock label={loc.common.loading} />
          ) : current.error ? (
            <Callout tone="danger" title={loc.library.loadError}>{current.error}</Callout>
          ) : (
            <EmptyState icon={<Disc />} title={loc.library.noAlbumTracks} />
          )}
        </Card>
      ) : (
        <DetailTrackTable loc={loc} withArtist>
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
                        {track.is_favorite && <Heart size={16} fill="currentColor" className="shrink-0 text-accent-pink" />}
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
      )}
    </div>
  );
};
