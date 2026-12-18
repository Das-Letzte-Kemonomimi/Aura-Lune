import React, { useState } from 'react';
import {
  Copy,
  Disc,
  Download,
  Edit2,
  Image,
  ListMusic,
  ListPlus,
  MoreVertical,
  Pin,
  PinOff,
  Play,
  Plus,
  RotateCcw,
  Shuffle,
  Trash2,
  Users,
} from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { AlbumRecord } from '../../../types/library';
import type { Playlist } from '../../../types/playlist';
import { fmt } from '../../../utils/fmt';
import { formatAlbumDuration, formatDuration } from '../../../utils/timeFormat';
import {
  Badge,
  Button,
  DetailHero,
  EqBars,
  IconButton,
  MenuDivider,
  MenuItem,
  Popover,
} from '../../../components/ui';
import {
  PlaylistBackdropMosaic,
  PlaylistMosaicCover,
} from '../../../components/playlists/PlaylistMosaicCover';
import { resolveMosaicCovers } from '../../../components/playlists/playlistCovers';
import type { PlaylistDetailStats } from '../playlistModel';

export interface PlaylistDetailHeroProps {
  playlist: Playlist;
  stats: PlaylistDetailStats;
  coverUrls: readonly string[];
  coverAlbumIds: readonly number[];
  albumsById: ReadonlyMap<number, AlbumRecord>;
  isPlaying: boolean;
  loc: Translations;
  onBack: () => void;
  onPlay: () => void;
  onShuffle: () => void;
  onAddToQueue: () => void;
  onOpenAddTracks: () => void;
  onTogglePin: () => void;
  onOpenEdit: () => void;
  onOpenDuplicate: () => void;
  onPickCover: () => void;
  onClearCover: () => void;
  onExportM3u8: () => void;
  onRemoveDuplicates: () => void;
  onRequestDelete: () => void;
}

const formatShortDate = (unixSeconds: number) =>
  unixSeconds > 0 ? new Date(unixSeconds * 1000).toLocaleDateString() : '';

/** Large editorial DetailHero with 4-cover square mosaic, multi-cover ambient glow, stats, and actions. */
export const PlaylistDetailHero: React.FC<PlaylistDetailHeroProps> = ({
  playlist,
  stats,
  coverUrls,
  coverAlbumIds,
  albumsById,
  isPlaying,
  loc,
  onBack,
  onPlay,
  onShuffle,
  onAddToQueue,
  onOpenAddTracks,
  onTogglePin,
  onOpenEdit,
  onOpenDuplicate,
  onPickCover,
  onClearCover,
  onExportM3u8,
  onRemoveDuplicates,
  onRequestDelete,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);
  const empty = stats.trackCount === 0;
  const resolvedBackdropCovers = resolveMosaicCovers({
    coverUrls,
    coverAlbumIds,
    customCoverUrl: playlist.custom_cover_url,
    albumsById,
  });

  const compactDuration = formatAlbumDuration(stats.totalDurationMs);
  const exactDuration = formatDuration(stats.totalDurationMs);
  const createdText = formatShortDate(playlist.created_at);
  const updatedText = formatShortDate(playlist.updated_at || playlist.created_at);

  return (
    <DetailHero
      size="lg"
      backdrop
      onBack={onBack}
      backLabel={loc.playlists.backToList}
      fallbackIcon={<ListMusic />}
      coverClassName="size-40 @lg:size-52"
      coverSlot={
        <PlaylistMosaicCover
          size="fill"
          highRes
          coverUrls={coverUrls}
          coverAlbumIds={coverAlbumIds}
          customCoverUrl={playlist.custom_cover_url}
          albumsById={albumsById}
          className="size-full rounded-none border-0"
        />
      }
      backdropSlot={<PlaylistBackdropMosaic covers={resolvedBackdropCovers} />}
      coverOverlay={
        <div className="absolute right-2 bottom-2 flex items-center gap-1.5">
          {playlist.custom_cover_url && (
            <IconButton
              variant="overlay"
              size="sm"
              label={loc.playlists.resetMosaic}
              onClick={onClearCover}
              className="text-accent-cyan"
            >
              <RotateCcw />
            </IconButton>
          )}
          <IconButton
            variant="overlay"
            size="sm"
            label={loc.playlists.changeCover}
            onClick={onPickCover}
            className="text-accent-pink"
          >
            <Image />
          </IconButton>
        </div>
      }
      eyebrow={
        <>
          <Badge tone="pink" className="tracking-wider uppercase">
            {loc.playlists.playlistBadge}
          </Badge>
          {playlist.pinned && (
            <Badge tone="amber" className="gap-1">
              <Pin size={11} /> {loc.playlists.pinnedBadge}
            </Badge>
          )}
          {isPlaying && (
            <Badge tone="pink" className="gap-1">
              <EqBars /> {loc.playlists.playingBadge}
            </Badge>
          )}
          {stats.hasHiRes && (
            <Badge tone="cyan" className="font-bold uppercase">
              {loc.library.hiResAudioBadge}
            </Badge>
          )}
          {stats.uniqueFormats.slice(0, 4).map((format) => (
            <Badge key={format} mono>
              {format}
            </Badge>
          ))}
        </>
      }
      title={
        <span className="inline-flex items-center gap-2">
          <span>{playlist.name}</span>
          <IconButton
            size="sm"
            label={loc.playlists.editDetails}
            onClick={onOpenEdit}
            className="text-fg-muted hover:text-accent-cyan"
          >
            <Edit2 />
          </IconButton>
        </span>
      }
      subtitle={
        playlist.description?.trim() ? (
          playlist.description.trim()
        ) : (
          <button
            type="button"
            onClick={onOpenEdit}
            className="border-0 bg-transparent p-0 text-left text-sm font-normal text-fg-muted italic underline-offset-4 hover:text-fg-secondary hover:underline"
          >
            {loc.playlists.addDescription}
          </button>
        )
      }
      meta={
        <>
          <Badge tone="purple">
            {stats.trackCount} {loc.library.tracks}
          </Badge>
          {compactDuration && (
            <span className="font-mono tabular-nums" title={exactDuration}>
              {compactDuration}
            </span>
          )}
          {stats.uniqueArtistCount > 0 && (
            <span className="inline-flex items-center gap-1">
              <Users size={13} className="text-accent-cyan" />
              {fmt(loc.playlists.artistsCount, String(stats.uniqueArtistCount))}
            </span>
          )}
          {stats.uniqueAlbumCount > 0 && (
            <span className="inline-flex items-center gap-1">
              <Disc size={13} className="text-accent-purple" />
              {fmt(loc.playlists.albumsCount, String(stats.uniqueAlbumCount))}
            </span>
          )}
          {stats.bpmRange && (
            <Badge tone="neutral" mono>
              {fmt(loc.playlists.bpmRange, String(stats.bpmRange[0]), String(stats.bpmRange[1]))}
            </Badge>
          )}
          {updatedText && <span>{fmt(loc.playlists.updatedLabel, updatedText)}</span>}
          {createdText && createdText !== updatedText && (
            <span>{fmt(loc.playlists.createdLabel, createdText)}</span>
          )}
        </>
      }
      actions={
        <>
          <Button variant="primary" disabled={empty} onClick={onPlay}>
            <Play fill="currentColor" /> {loc.player.play}
          </Button>
          <Button variant="tinted" tone="pink" disabled={empty} onClick={onShuffle}>
            <Shuffle /> {loc.library.shuffleAll}
          </Button>
          <Button variant="tinted" tone="cyan" disabled={empty} onClick={onAddToQueue}>
            <Plus /> {loc.library.addToQueue}
          </Button>
          <Button onClick={onOpenAddTracks}>
            <ListPlus className="text-accent-purple" /> {loc.playlists.addTracks}
          </Button>
          <IconButton
            variant="secondary"
            label={playlist.pinned ? loc.playlists.unpin : loc.playlists.pin}
            onClick={onTogglePin}
            className={playlist.pinned ? 'border-accent-amber/40 bg-accent-amber/15 text-accent-amber' : undefined}
          >
            {playlist.pinned ? <PinOff /> : <Pin />}
          </IconButton>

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
              icon={<Edit2 size={15} className="text-accent-cyan" />}
              onClick={() => {
                setMoreOpen(false);
                onOpenEdit();
              }}
            >
              {loc.playlists.editDetails}
            </MenuItem>
            <MenuItem
              icon={<Image size={15} className="text-accent-pink" />}
              onClick={() => {
                setMoreOpen(false);
                onPickCover();
              }}
            >
              {loc.playlists.changeCover}
            </MenuItem>
            {playlist.custom_cover_url && (
              <MenuItem
                icon={<RotateCcw size={15} className="text-accent-cyan" />}
                onClick={() => {
                  setMoreOpen(false);
                  onClearCover();
                }}
              >
                {loc.playlists.resetMosaic}
              </MenuItem>
            )}
            <MenuItem
              icon={<Copy size={15} className="text-accent-purple" />}
              onClick={() => {
                setMoreOpen(false);
                onOpenDuplicate();
              }}
            >
              {loc.playlists.duplicate}
            </MenuItem>
            <MenuItem
              icon={<Download size={15} className="text-accent-pink" />}
              onClick={() => {
                setMoreOpen(false);
                onExportM3u8();
              }}
            >
              {loc.playlists.exportM3u8}
            </MenuItem>
            {stats.duplicateCount > 0 && (
              <MenuItem
                icon={<Trash2 size={15} className="text-accent-amber" />}
                onClick={() => {
                  setMoreOpen(false);
                  onRemoveDuplicates();
                }}
              >
                {fmt(loc.playlists.removeDuplicates, String(stats.duplicateCount))}
              </MenuItem>
            )}
            <MenuDivider />
            <MenuItem
              danger
              icon={<Trash2 size={15} />}
              onClick={() => {
                setMoreOpen(false);
                onRequestDelete();
              }}
            >
              {loc.playlists.delete}
            </MenuItem>
          </Popover>
        </>
      }
    />
  );
};
