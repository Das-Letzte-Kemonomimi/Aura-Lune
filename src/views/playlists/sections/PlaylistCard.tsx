import React, { useState } from 'react';
import {
  Clock,
  Copy,
  Download,
  Edit2,
  MoreVertical,
  Pin,
  PinOff,
  Play,
  Plus,
  Shuffle,
  Trash2,
} from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { AlbumRecord } from '../../../types/library';
import type { Playlist } from '../../../types/playlist';
import { cn } from '../../../utils/cn';
import { formatAlbumDuration } from '../../../utils/timeFormat';
import {
  Badge,
  Card,
  CardOpenButton,
  EqBars,
  IconButton,
  MenuDivider,
  MenuItem,
  Popover,
} from '../../../components/ui';
import { PlaylistMosaicCover } from '../../../components/playlists/PlaylistMosaicCover';
import type { PlaylistLayoutMode } from '../playlistModel';

export interface PlaylistCardProps {
  playlist: Playlist;
  layout: PlaylistLayoutMode;
  albumsById: ReadonlyMap<number, AlbumRecord>;
  isPlaying: boolean;
  loc: Translations;
  onOpen: (pl: Playlist) => void;
  onPlay: (pl: Playlist) => void;
  onShuffle: (pl: Playlist) => void;
  onAddToQueue: (pl: Playlist) => void;
  onTogglePin: (pl: Playlist) => void;
  onEdit: (pl: Playlist) => void;
  onDuplicate: (pl: Playlist) => void;
  onExportM3u8: (pl: Playlist) => void;
  onRequestDelete: (pl: Playlist) => void;
}

const formatShortDate = (unixSeconds: number) =>
  unixSeconds > 0 ? new Date(unixSeconds * 1000).toLocaleDateString() : '';

/** Playlist showcase card (grid) or detailed horizontal card (list) with 4-cover mosaic artwork. */
export const PlaylistCard: React.FC<PlaylistCardProps> = ({
  playlist,
  layout,
  albumsById,
  isPlaying,
  loc,
  onOpen,
  onPlay,
  onShuffle,
  onAddToQueue,
  onTogglePin,
  onEdit,
  onDuplicate,
  onExportM3u8,
  onRequestDelete,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const empty = playlist.track_count === 0;
  const durationText = formatAlbumDuration(playlist.total_duration_ms);
  const subtitle =
    playlist.description?.trim() ||
    (playlist.preview_artists && playlist.preview_artists.length > 0
      ? playlist.preview_artists.join(', ')
      : null);
  const dateText = formatShortDate(playlist.updated_at || playlist.created_at);

  const menuContent = (
    <>
      <MenuItem
        icon={<Play size={14} className="text-accent-pink" />}
        disabled={empty}
        onClick={() => {
          setMenuOpen(false);
          onPlay(playlist);
        }}
      >
        {loc.player.play}
      </MenuItem>
      <MenuItem
        icon={<Shuffle size={14} className="text-accent-purple" />}
        disabled={empty}
        onClick={() => {
          setMenuOpen(false);
          onShuffle(playlist);
        }}
      >
        {loc.library.shuffleAll}
      </MenuItem>
      <MenuItem
        icon={<Plus size={14} className="text-accent-cyan" />}
        disabled={empty}
        onClick={() => {
          setMenuOpen(false);
          onAddToQueue(playlist);
        }}
      >
        {loc.playlists.addToQueue}
      </MenuItem>
      <MenuDivider />
      <MenuItem
        icon={playlist.pinned ? <PinOff size={14} className="text-accent-amber" /> : <Pin size={14} className="text-accent-amber" />}
        onClick={() => {
          setMenuOpen(false);
          onTogglePin(playlist);
        }}
      >
        {playlist.pinned ? loc.playlists.unpin : loc.playlists.pin}
      </MenuItem>
      <MenuItem
        icon={<Edit2 size={14} className="text-accent-cyan" />}
        onClick={() => {
          setMenuOpen(false);
          onEdit(playlist);
        }}
      >
        {loc.playlists.editDetails}
      </MenuItem>
      <MenuItem
        icon={<Copy size={14} className="text-accent-purple" />}
        onClick={() => {
          setMenuOpen(false);
          onDuplicate(playlist);
        }}
      >
        {loc.playlists.duplicate}
      </MenuItem>
      <MenuItem
        icon={<Download size={14} className="text-accent-pink" />}
        onClick={() => {
          setMenuOpen(false);
          onExportM3u8(playlist);
        }}
      >
        {loc.playlists.exportM3u8}
      </MenuItem>
      <MenuDivider />
      <MenuItem
        danger
        icon={<Trash2 size={14} />}
        onClick={() => {
          setMenuOpen(false);
          onRequestDelete(playlist);
        }}
      >
        {loc.playlists.delete}
      </MenuItem>
    </>
  );

  if (layout === 'list') {
    return (
      <Card
        interactive
        padding="none"
        className={cn(
          'group relative flex items-center gap-4 p-3 transition-shadow',
          isPlaying && 'border-accent-pink/60 shadow-halo shadow-accent-pink/20',
        )}
      >
        <PlaylistMosaicCover
          size="md"
          coverUrls={playlist.cover_urls}
          coverAlbumIds={playlist.cover_album_ids}
          customCoverUrl={playlist.custom_cover_url}
          albumsById={albumsById}
          imgClassName="transition-transform duration-300 group-hover:scale-[1.03]"
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {playlist.pinned && <Pin size={13} className="shrink-0 text-accent-amber" />}
            <h4 className="min-w-0 truncate text-base font-bold text-fg">{playlist.name}</h4>
            {isPlaying && (
              <Badge tone="pink" className="gap-1">
                <EqBars /> {loc.playlists.playingBadge}
              </Badge>
            )}
            {playlist.has_hi_res && (
              <Badge tone="cyan" size="xs" mono>
                Hi-Res
              </Badge>
            )}
          </div>
          {subtitle && (
            <p className="mt-0.5 truncate text-xs text-fg-secondary">{subtitle}</p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-xxs text-fg-muted tabular-nums">
            <span>
              {playlist.track_count} {loc.library.tracks}
            </span>
            {durationText && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <Clock size={11} /> {durationText}
                </span>
              </>
            )}
            {dateText && (
              <>
                <span>·</span>
                <span>{dateText}</span>
              </>
            )}
          </div>
        </div>

        <div className="relative z-2 flex shrink-0 items-center gap-1.5">
          <IconButton
            variant="primary"
            size="toolbar"
            label={loc.player.play}
            disabled={empty}
            onClick={() => onPlay(playlist)}
          >
            <Play fill="currentColor" />
          </IconButton>
          <IconButton
            size="sm"
            label={loc.library.shuffleAll}
            disabled={empty}
            onClick={() => onShuffle(playlist)}
            className="hidden text-accent-purple sm:inline-flex"
          >
            <Shuffle />
          </IconButton>
          <IconButton
            size="sm"
            label={loc.playlists.addToQueue}
            disabled={empty}
            onClick={() => onAddToQueue(playlist)}
            className="hidden text-accent-cyan sm:inline-flex"
          >
            <Plus />
          </IconButton>
          <Popover
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            align="end"
            fixed
            label={loc.library.moreActions}
            trigger={
              <IconButton
                size="sm"
                label={loc.library.moreActions}
                onClick={() => setMenuOpen((prev) => !prev)}
              >
                <MoreVertical />
              </IconButton>
            }
          >
            {menuContent}
          </Popover>
        </div>

        <CardOpenButton label={playlist.name} onClick={() => onOpen(playlist)} />
      </Card>
    );
  }

  const isCompact = layout === 'compact';

  return (
    <Card
      interactive
      padding="none"
      className={cn(
        'group relative flex flex-col gap-3 transition-shadow',
        isCompact ? 'p-2.5' : 'p-3.5',
        isPlaying && 'border-accent-pink/60 shadow-halo-lg shadow-accent-pink/20',
      )}
    >
      <div className="relative">
        <PlaylistMosaicCover
          size="fill"
          stacked
          coverUrls={playlist.cover_urls}
          coverAlbumIds={playlist.cover_album_ids}
          customCoverUrl={playlist.custom_cover_url}
          albumsById={albumsById}
          imgClassName="transition-transform duration-300 group-hover:scale-[1.03]"
        />

        {/* Top overlays: Pin / Playing / Hi-Res left, Track count right */}
        <div className="pointer-events-none absolute top-4 left-2 z-2 flex flex-wrap items-center gap-1">
          {playlist.pinned && (
            <span className="inline-flex size-6 items-center justify-center rounded-full bg-black/70 text-accent-amber backdrop-blur-sm">
              <Pin size={12} />
            </span>
          )}
          {isPlaying && (
            <span className="inline-flex items-center gap-1 rounded-full bg-accent-pink/90 px-2 py-0.5 text-xxs font-bold text-white shadow-sm">
              <EqBars />
            </span>
          )}
          {playlist.has_hi_res && !isCompact && (
            <span className="rounded-full bg-black/70 px-2 py-0.5 font-mono text-xxs font-semibold text-accent-cyan backdrop-blur-sm">
              Hi-Res
            </span>
          )}
        </div>

        <span className="pointer-events-none absolute top-4 right-2 z-2 rounded-full bg-black/70 px-2 py-0.5 font-mono text-xxs font-semibold text-white tabular-nums backdrop-blur-sm">
          {playlist.track_count} {loc.library.tracks}
        </span>

        {/* Hover / focus bottom gradient action scrim */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-2 flex items-end justify-between rounded-b-xl bg-linear-to-t from-black/85 via-black/45 to-transparent p-2.5 pt-8 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
          <div className="pointer-events-auto flex items-center gap-1.5">
            <IconButton
              variant="overlay"
              size="toolbar"
              label={loc.library.shuffleAll}
              disabled={empty}
              onClick={() => onShuffle(playlist)}
              className="text-white"
            >
              <Shuffle />
            </IconButton>
            <IconButton
              variant="overlay"
              size="toolbar"
              label={loc.playlists.addToQueue}
              disabled={empty}
              onClick={() => onAddToQueue(playlist)}
              className="text-white"
            >
              <Plus />
            </IconButton>
          </div>
          <div className="pointer-events-auto">
            <IconButton
              variant="primary"
              size={isCompact ? 'toolbar' : 'lg'}
              label={loc.player.play}
              disabled={empty}
              onClick={() => onPlay(playlist)}
              className="shadow-lg"
            >
              <Play fill="currentColor" />
            </IconButton>
          </div>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start justify-between gap-1.5">
          <h4 className={cn('min-w-0 flex-1 line-clamp-1 font-bold text-fg', isCompact ? 'text-sm' : 'text-base')}>
            {playlist.name}
          </h4>
          <div className="relative z-2 shrink-0">
            <Popover
              open={menuOpen}
              onClose={() => setMenuOpen(false)}
              align="end"
              fixed
              label={loc.library.moreActions}
              trigger={
                <IconButton
                  size="sm"
                  label={loc.library.moreActions}
                  onClick={() => setMenuOpen((prev) => !prev)}
                  className="-mr-1 -mt-0.5"
                >
                  <MoreVertical />
                </IconButton>
              }
            >
              {menuContent}
            </Popover>
          </div>
        </div>

        <p className="line-clamp-1 min-h-4 text-xs text-fg-secondary">
          {subtitle ?? (playlist.track_count === 0 ? loc.playlists.empty : '')}
        </p>

        <div className="mt-auto flex items-center gap-1.5 pt-1 font-mono text-xxs text-fg-muted tabular-nums">
          <Clock size={11} className="shrink-0" />
          <span>{durationText || '0m 0s'}</span>
          {dateText && (
            <>
              <span>·</span>
              <span className="truncate">{dateText}</span>
            </>
          )}
        </div>
      </div>

      <CardOpenButton label={playlist.name} onClick={() => onOpen(playlist)} />
    </Card>
  );
};
