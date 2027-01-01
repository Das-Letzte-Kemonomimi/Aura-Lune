import React, { useState } from 'react';
import { Disc, MoreVertical, Play, Plus, Search, Sparkles } from '../../../components/ui/icons';
import type { AlbumRecord, AlbumWithStatsRecord } from '../../../types/library';
import type { Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import { cn } from '../../../utils/cn';
import { Badge, Button, Card, CardOpenButton, CoverImage, IconButton, MenuItem, Popover, ProgressBar } from '../../../components/ui';
import { formatAlbumDuration } from '../../../utils/timeFormat';
import { albumYearSortValue } from './albumModel';

/** Actions of an album tile. The identity never changes, so tiles are not re-rendered by it. */
export interface AlbumActions {
  open: (album: AlbumRecord) => void;
  play: (album: AlbumRecord) => void;
  queue: (album: AlbumRecord) => void;
  coverPicker: (album: AlbumRecord) => void;
  musicBrainz: (album: AlbumRecord) => void;
}

/** What a tile needs to draw itself; `isCurrent` marks the album of the current track. */
interface AlbumTileProps {
  album: AlbumWithStatsRecord;
  isCurrent: boolean;
  /** Smaller tiles with tighter text; a list row has one size. */
  compact?: boolean;
  loc: Translations;
  actions: AlbumActions;
}

/**
 * Hundreds of tiles: the browser skips layout and paint of the ones outside the viewport and keeps
 * the size it measured last (`auto`) so the scrollbar stays steady.
 */
const OFFSCREEN_SKIP = '[content-visibility:auto] [contain-intrinsic-size:auto_18rem]';
const ROW_OFFSCREEN_SKIP = '[content-visibility:auto] [contain-intrinsic-size:auto_4.5rem]';

/** Pink wash of the album that is playing or paused. */
const PLAYING_CARD = 'aria-[current=true]:border-accent-pink/45 aria-[current=true]:bg-accent-pink/12';

/** Marker of the backend for an album whose tracks are in more than one file format. */
const MIXED_FORMAT = 'MIXED';

interface AlbumPartProps {
  album: AlbumWithStatsRecord;
  loc: Translations;
  className?: string;
}

/** Format of an album as a corner badge: cyan for hi-res, grey otherwise, "Mixed" for several formats. */
function AlbumFormatBadge({ album, loc, className }: AlbumPartProps) {
  if (album.track_count === 0) return null;
  return (
    <Badge tone={album.hi_res ? 'cyan' : 'neutral'} size="xs" mono className={className}>
      {album.format === MIXED_FORMAT ? loc.library.albumFormatMixed : album.format}
    </Badge>
  );
}

const progressLabelOf = ({ album, loc }: AlbumPartProps) =>
  fmt(loc.library.albumProgressTooltip, String(album.heard_count), String(album.track_count), String(album.play_count));

/** Thin bar of the share of tracks heard at least once; nothing for an album that was never played. */
function AlbumProgress({ album, loc, className }: AlbumPartProps) {
  if (album.heard_count === 0) return null;
  const heard = (album.heard_count / album.track_count) * 100;
  return <ProgressBar size="sm" tone="pink" value={heard} label={progressLabelOf({ album, loc })} className={className} />;
}

/** Number of songs, length and year of an album. The year is left out when no tag carries one. */
function AlbumFacts({ album, loc, className }: AlbumPartProps) {
  const facts = [`${album.track_count} ${loc.library.tracks}`, formatAlbumDuration(album.duration_ms), albumYearSortValue(album)].filter(Boolean);
  return (
    <p className={cn('flex flex-wrap gap-x-1 text-xs text-fg-muted tabular-nums', className)}>
      {facts.map((fact, index) => (
        <React.Fragment key={index}>
          {index > 0 && <span aria-hidden="true">·</span>}
          <span>{fact}</span>
        </React.Fragment>
      ))}
    </p>
  );
}

/** Opens the album from anywhere on its card; the tooltip also tells how much of it was heard. */
function AlbumOpenButton({ album, loc, onOpen }: AlbumPartProps & { onOpen: (album: AlbumRecord) => void }) {
  return <CardOpenButton label={album.title} title={`${album.title}\n${progressLabelOf({ album, loc })}`} onClick={() => onOpen(album)} />;
}

/** Album cover, or a disc when there is none. */
function AlbumCover({
  album,
  iconSize,
  className,
  children,
}: {
  album: AlbumRecord;
  iconSize: number;
  className: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'relative flex items-center justify-center overflow-hidden rounded-lg border border-line bg-cover-placeholder',
        className,
      )}
    >
      <CoverImage
        src={album.cover_path}
        loading="lazy"
        draggable={false}
        className="absolute inset-0 size-full object-cover"
        fallback={<Disc size={iconSize} className="text-fg-muted/50" />}
      />
      {children}
    </div>
  );
}

/** Tile of the album grid: artwork-first stage with hover actions, details, progress and overflow menu. */
export const AlbumTile = React.memo(function AlbumTile({
  album,
  isCurrent,
  loc,
  actions,
  compact = false,
}: AlbumTileProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <Card
      interactive={!isCurrent}
      padding="none"
      aria-current={isCurrent ? 'true' : undefined}
      // `content-visibility` would cut the open menu off at the edge of the card.
      className={cn('group relative flex flex-col', compact ? 'gap-2 p-2.5' : 'gap-2.5 p-3', menuOpen ? 'z-50' : OFFSCREEN_SKIP, PLAYING_CARD)}
    >
      <AlbumOpenButton album={album} loc={loc} onOpen={actions.open} />
      <AlbumCover album={album} iconSize={compact ? 36 : 46} className="aspect-square w-full">
        <AlbumFormatBadge album={album} loc={loc} className="absolute top-2 left-2 bg-black/75" />
        {/* The dimmed cover still opens the album: only the buttons on it take clicks. */}
        <div className="pointer-events-none absolute inset-0 z-2 flex items-end justify-between gap-1.5 bg-black/50 p-2.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [&_button]:pointer-events-auto">
          <div className="flex items-center gap-1.5">
            <IconButton variant="primary" size="toolbar" label={`${loc.player.play} ${album.title}`} onClick={() => actions.play(album)}>
              <Play fill="currentColor" />
            </IconButton>
            <IconButton variant="overlay" size="toolbar" label={loc.library.addToQueue} onClick={() => actions.queue(album)}>
              <Plus />
            </IconButton>
          </div>
          {!album.is_placeholder && (
            <IconButton variant="overlay" size="toolbar" label={loc.covers.matchCoverTitle} onClick={() => actions.coverPicker(album)}>
              <Sparkles />
            </IconButton>
          )}
        </div>
      </AlbumCover>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-1.5">
          <div className="min-w-0 flex-1">
            <h4 className={cn('line-clamp-2 leading-tight font-bold text-fg', compact ? 'text-ui' : 'text-sm')}>{album.title}</h4>
            <p className="mt-1 truncate text-xs text-fg-secondary">{album.album_artist}</p>
          </div>
          <div className="relative z-2">
            <Popover
              open={menuOpen}
              onClose={() => setMenuOpen(false)}
              closeOnSelect
              fixed
              side="top"
              align="end"
              label={loc.library.moreActions}
              trigger={
                <IconButton
                  variant="ghost"
                  size="sm"
                  label={loc.library.moreActions}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen((prev) => !prev)}
                >
                  <MoreVertical />
                </IconButton>
              }
            >
              <MenuItem icon={<Play />} onClick={() => actions.play(album)}>
                {loc.player.play}
              </MenuItem>
              <MenuItem icon={<Plus />} onClick={() => actions.queue(album)}>
                {loc.library.addToQueue}
              </MenuItem>
              {!album.is_placeholder && (
                <>
                  <MenuItem icon={<Sparkles />} onClick={() => actions.coverPicker(album)}>
                    {loc.covers.matchCover}
                  </MenuItem>
                  <MenuItem icon={<Search />} onClick={() => actions.musicBrainz(album)}>
                    MusicBrainz
                  </MenuItem>
                </>
              )}
            </Popover>
          </div>
        </div>

        <AlbumFacts album={album} loc={loc} className="mt-1.5" />
        <AlbumProgress album={album} loc={loc} className="mt-2" />
      </div>
    </Card>
  );
});

/** Row of the album list: small cover, title and format, progress, counts and actions. */
export const AlbumRow = React.memo(function AlbumRow({ album, isCurrent, loc, actions }: AlbumTileProps) {
  return (
    <Card
      interactive={!isCurrent}
      padding="none"
      aria-current={isCurrent ? 'true' : undefined}
      className={cn('relative flex items-center gap-4 px-4 py-2.5', ROW_OFFSCREEN_SKIP, PLAYING_CARD)}
    >
      <AlbumOpenButton album={album} loc={loc} onOpen={actions.open} />
      <AlbumCover album={album} iconSize={24} className="size-13 shrink-0" />

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className={cn('truncate text-md font-bold', isCurrent ? 'text-accent-pink' : 'text-fg')}>{album.title}</h4>
          <AlbumFormatBadge album={album} loc={loc} />
        </div>
        <p className="mt-1 truncate text-ui text-fg-secondary">{album.album_artist}</p>
        <AlbumProgress album={album} loc={loc} className="mt-1.5 max-w-60" />
      </div>

      <AlbumFacts album={album} loc={loc} className="shrink-0" />

      <div className="relative z-2 flex shrink-0 items-center gap-1.5">
        <Button variant="secondary" size="sm" onClick={() => actions.play(album)}>
          <Play fill="currentColor" /> {loc.player.play}
        </Button>
        <IconButton variant="secondary" size="sm" label={loc.library.addToQueue} onClick={() => actions.queue(album)}>
          <Plus />
        </IconButton>
        {!album.is_placeholder && (
          <>
            <IconButton
              variant="secondary"
              size="sm"
              label={loc.covers.matchCover}
              title={loc.covers.matchCoverTitle}
              onClick={() => actions.coverPicker(album)}
            >
              <Sparkles />
            </IconButton>
            <IconButton variant="secondary" size="sm" label="MusicBrainz" onClick={() => actions.musicBrainz(album)}>
              <Search />
            </IconButton>
          </>
        )}
      </div>
    </Card>
  );
});
